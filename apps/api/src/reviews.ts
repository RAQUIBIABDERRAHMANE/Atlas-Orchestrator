import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { type ApiError, type ChangedFile, changesQuerySchema, diffQuerySchema, type FileDiff, plural, type Project, type Review, type ReviewResult, reviewSchema, type ReviewState, type Task, tr, type Verdict } from '@atlas/shared';
import type { z } from 'zod';
import { Audit } from './audit.js';
import { Checks } from './checks.js';
import { Combined } from './combined.js';
import { Conflicts } from './conflicts.js';
import { Database } from './database.js';
import { Executions } from './executions.js';
import { changedLines, contains, diffOf, git, GitProblem, type Place } from './git.js';
import { ZodPipe } from './http.js';
import { Live } from './live.js';
import { definitionChecksum, Planning } from './planning.js';
import { Projects } from './projects.js';
import { Workspaces } from './workspaces.js';

type Row = Record<string, string | number | null>;
type Decision = z.output<typeof reviewSchema>;
const RESULT: Record<ReviewResult, string> = { get Approved() { return tr('travail accepté'); }, get 'Changes Requested'() { return tr('corrections demandées'); }, get Rejected() { return tr('travail refusé'); } };
const NOT_PASSED: Record<string, string> = { get Failed() { return tr('a échoué'); }, get 'Timed Out'() { return tr('a dépassé son délai'); }, get Cancelled() { return tr('a été arrêtée'); }, get Interrupted() { return tr('a été interrompue'); }, get 'Not Run'() { return tr('n’a pas pu être lancée'); }, Queued: 'attend', get Running() { return tr('est en cours'); } };

/** The owner's decision on an agent's work, tied to the commit that was on screen. Atlas never takes it. */
@Injectable()
export class Reviews {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Planning) private readonly planning: Planning,
    @Inject(Executions) private readonly executions: Executions,
    @Inject(Workspaces) private readonly workspaces: Workspaces,
    @Inject(Checks) private readonly checks: Checks,
    @Inject(Combined) private readonly combined: Combined,
    @Inject(Conflicts) private readonly conflicts: Conflicts,
    @Inject(Live) private readonly pages: Live,
  ) {}

  private find(taskId: string): { task: Task; project: Project } {
    const { task } = this.planning.task(taskId);
    return { task, project: this.projects.get(this.db.sql.prepare('SELECT project_id FROM tasks WHERE id = ?').get(taskId)!.project_id as string) };
  }

  list(taskId: string): Review[] {
    const names = this.db.sql.prepare('SELECT name, status FROM check_runs WHERE id = ?');
    return (this.db.sql.prepare('SELECT r.*, e.attempt FROM reviews r JOIN executions e ON e.id = r.execution_id WHERE r.task_id = ? ORDER BY r.number DESC').all(taskId) as Row[]).map((r) => ({
      id: r.id as string, number: r.number as number, attempt: r.attempt as number, result: r.result as ReviewResult, commit: r.commit_hash as string | null, criteria: JSON.parse(r.criteria as string), feedback: r.feedback as string,
      exceptions: JSON.parse(r.exceptions as string), overrideReason: r.override_reason as string | null, checks: (JSON.parse(r.check_ids as string) as string[]).map((id) => ({ ...names.get(id) }) as Review['checks'][number]), createdAt: r.created_at as string,
    }));
  }

  private blocker(task: Task, project: Project): string | null {
    if (!task.attempts) return tr('Aucun agent n’a travaillé sur cette tâche.');
    if (project.status === 'Archived') return tr('Ce projet est archivé.');
    if (this.db.sql.prepare('SELECT 1 FROM executions WHERE task_id = ? AND ended_at IS NULL').get(task.id)) return tr('Un agent travaille sur cette tâche, ou va commencer.');
    if (this.checks.active(task.id)) return tr('Les vérifications sont en cours. Attends leur fin ou arrête-les.');
    if (task.status !== 'In Review' && task.status !== 'Testing') return tr('Une décision se prend quand la tâche est « En revue » ou « En test ».');
    return null;
  }

  async state(taskId: string): Promise<ReviewState> {
    const { task, project } = this.find(taskId);
    const attempts = this.executions.list({ taskId, limit: 100 }).executions;
    const w = this.workspaces.latest(taskId);
    const s: ReviewState = {
      task, blocker: this.blocker(task, project), attempts, summary: attempts[0] ? this.executions.get(attempts[0].id).summary : null,
      branch: w?.branch ?? null, baseBranch: w?.baseBranch ?? null, base: w?.baseCommit ?? null, commit: null, files: [], uncommitted: [], workspace: null, merged: false, carries: [], conflict: null, solution: null,
      checks: [], checking: this.checks.active(taskId), checkBlocker: this.checks.blocker(task, project), exceptions: [], reviews: this.list(taskId), problem: null,
    };
    if (w) {
      const place = { repo: w.repositoryPath };
      try {
        const copy = await this.workspaces.copyState(w);
        const tip = copy?.commit ?? ((await git(place, ['rev-parse', '--verify', '--quiet', `refs/heads/${w.branch}`], { accept: [1] })).trim() || null);
        if (copy) {
          s.workspace = { id: w.id, path: w.path };
          s.uncommitted = copy.files;
          if (copy.branch !== w.branch) s.problem = tr`La copie de travail n’est plus sur la branche ${w.branch}.`;
        }
        if (!tip) s.problem = tr`La branche ${w.branch} n’existe plus dans le dépôt.`;
        else if (tip !== w.baseCommit) {
          s.commit = tip;
          [s.files, s.merged] = await Promise.all([changedLines(place, w.baseCommit, tip), contains(place, 'HEAD', tip)]);
          s.solution = await this.conflicts.solution(taskId, place, tip);
          if (!s.merged) s.conflict = await this.conflicts.state(project.id, task, place, tip);
          if (!s.merged) s.carries = await this.combined.carried(project.id, w.repositoryPath, tip, taskId);
        }
      } catch (error) {
        if (!(error instanceof GitProblem)) throw error;
        s.problem = error.message;
      }
    }
    const runs = s.commit ? this.checks.latest(taskId, s.commit, project) : project.checks.map(() => null);
    s.checks = project.checks.map((c, i) => ({ ...c, run: runs[i]! }));
    s.exceptions = this.missing(s);
    return s;
  }

  /** What an approval should rest on and does not. */
  private missing(s: ReviewState): string[] {
    const last = s.attempts[0];
    return [
      ...(s.problem ? [s.problem] : []),
      ...(last && last.status !== 'Completed' ? [last.status === 'Unknown' ? tr('Le résultat de la dernière tentative est incertain.') : tr('La dernière tentative ne s’est pas terminée normalement.')] : []),
      ...(!s.commit && !s.problem ? [tr('L’agent n’a laissé aucun changement enregistré.')] : []),
      ...(s.uncommitted.length ? [tr`${plural(s.uncommitted.length, tr('modification de la copie n’est'), tr('modifications de la copie ne sont'))} dans aucun commit, donc pas dans ce que tu relis.`] : []),
      ...s.checks.filter((c) => c.run?.status !== 'Passed').map((c) => (c.run ? tr`La vérification « ${c.name} » ${NOT_PASSED[c.run.status]}.` : tr`La vérification « ${c.name} » n’a pas été lancée sur ce travail.`)),
    ];
  }

  private async compare<T>(taskId: string, work: (place: Place) => Promise<T>): Promise<T> {
    this.planning.task(taskId);
    const w = this.workspaces.latest(taskId);
    if (!w) throw new NotFoundException(tr('Aucun travail à comparer.'));
    try {
      return await work({ repo: w.repositoryPath });
    } catch (error) {
      throw error instanceof GitProblem ? new ConflictException(error.message) : error;
    }
  }
  changes(taskId: string, { from, to }: z.output<typeof changesQuerySchema>): Promise<ChangedFile[]> {
    return this.compare(taskId, (place) => changedLines(place, from, to));
  }
  diff(taskId: string, { path, from, to }: z.output<typeof diffQuerySchema>): Promise<FileDiff> {
    return this.compare(taskId, async (place) => {
      if (!(await changedLines(place, from, to)).some((f) => f.path === path)) throw new NotFoundException(tr('Ce fichier n’a pas changé entre ces deux points.'));
      return diffOf(place, from, to, path);
    });
  }

  async decide(taskId: string, input: Decision): Promise<ReviewState> {
    const s = await this.state(taskId);
    const refuse = (reason: string | null | false) => {
      if (reason) throw new ConflictException(reason);
    };
    refuse(s.blocker);
    refuse(input.version !== s.task.version && tr('Cette tâche a été modifiée entre-temps. Recharge la page pour voir la dernière version.'));
    refuse(input.commit !== s.commit && tr('Le travail a changé depuis l’affichage. Recharge la page et relis-le.'));
    refuse(input.criteria.length !== s.task.acceptanceCriteria.length && tr('Les critères ont changé depuis l’affichage. Recharge la page.'));
    refuse(input.result === 'Rejected' && s.uncommitted.length > 0 && tr('La copie contient des modifications non enregistrées. Annule-les ou enregistre-les dans un commit avant de refuser ce travail.'));
    const criteria = input.criteria.map((c, i) => ({ text: s.task.acceptanceCriteria[i]!, verdict: c.verdict as Verdict, note: c.note }));
    const exceptions = [...s.exceptions, ...criteria.filter((c) => c.verdict !== 'met').map((c) => tr`Critère ${c.verdict === 'unmet' ? tr('non rempli') : tr('non vérifié')} : ${c.text}`)];
    const approved = input.result === 'Approved';
    if (approved && exceptions.length && !input.overrideReason) {
      const message = tr('Explique pourquoi tu acceptes malgré ce qui manque.');
      throw new BadRequestException({ message: `${message} ${exceptions.join(' ')}`, fields: { overrideReason: message } } satisfies ApiError);
    }
    const feedback = input.feedback || criteria.filter((c) => c.verdict === 'unmet' && c.note).map((c) => `${c.text} : ${c.note}`).join('\n');
    const runs = s.checks.flatMap((c) => (c.run ? [c.run] : []));
    const w = this.workspaces.ofTask(taskId);
    this.db.transaction(() => {
      const { task, project } = this.find(taskId);
      refuse(this.blocker(task, project));
      refuse(task.version !== input.version && tr('Cette tâche a été modifiée entre-temps. Recharge la page pour voir la dernière version.'));
      const [id, now] = [randomUUID(), new Date().toISOString()];
      const number = (this.db.sql.prepare('SELECT coalesce(max(number), 0) + 1 AS n FROM reviews WHERE task_id = ?').get(taskId)!.n as number);
      const override = approved && exceptions.length > 0;
      this.db.sql
        .prepare('INSERT INTO reviews (id, project_id, task_id, execution_id, number, result, branch, base_commit, commit_hash, definition_checksum, criteria, feedback, exceptions, override_reason, check_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, project.id, taskId, s.attempts[0]!.id, number, input.result, s.branch, s.base, s.commit, definitionChecksum(task), JSON.stringify(criteria), feedback, JSON.stringify(exceptions), override ? input.overrideReason : null, JSON.stringify(runs.map((r) => r.id)), now);
      this.audit.record(
        { action: 'review.recorded', objectType: 'review', objectId: id, objectLabel: tr`T-${task.number} ${task.title} · revue ${number}`, projectId: project.id, before: null, after: { reviewResult: input.result, ...(s.commit && { commit: s.commit }), ...(feedback && !approved && { feedback }), ...(override && { exceptions, reason: input.overrideReason }) } },
        now,
      );
      const title = tr`Revue ${number} : ${RESULT[input.result]}`;
      if (approved) {
        const met = criteria.filter((c) => c.verdict === 'met').length;
        const passed = runs.filter((r) => r.status === 'Passed').map((r) => r.name);
        const evidence = [tr`Revue ${number}`, s.commit && tr`commit ${s.commit.slice(0, 8)}`, tr`${met} {0|critère|critères} sur ${criteria.length} {0|rempli|remplis}`, passed.length && tr`vérifications réussies : ${passed.join(', ')}`].filter(Boolean).join(', ');
        return this.planning.advance(taskId, 'Done', { evidence: `${evidence}.`, override, reason: override ? input.overrideReason : null }, 'owner');
      }
      this.planning.advance(taskId, 'In Progress', { reason: `${title}. ${feedback}`.slice(0, 1000) }, 'owner');
      if (input.result === 'Rejected') this.planning.advance(taskId, 'Todo', { reason: tr('La prochaine tentative repart de zéro.') }, 'owner');
    });
    this.pages.changed();
    // The branch and its commits stay. If the folder cannot go, the next launch says so.
    if (input.result === 'Rejected' && w) await this.workspaces.remove(w.id).catch(() => {});
    this.pages.changed();
    return this.state(taskId);
  }
}

const Id = () => Param('id', ParseUUIDPipe);

@Controller('api/tasks/:id')
export class ReviewsController {
  constructor(@Inject(Reviews) private readonly reviews: Reviews) {}
  @Get('review')
  state(@Id() id: string) {
    return this.reviews.state(id);
  }
  @Get('reviews')
  list(@Id() id: string) {
    return this.reviews.list(id);
  }
  @Get('changes')
  changes(@Id() id: string, @Query(new ZodPipe(changesQuerySchema)) q: z.output<typeof changesQuerySchema>) {
    return this.reviews.changes(id, q);
  }
  @Get('diff')
  diff(@Id() id: string, @Query(new ZodPipe(diffQuerySchema)) q: z.output<typeof diffQuerySchema>) {
    return this.reviews.diff(id, q);
  }
  @Post('review')
  @HttpCode(200)
  decide(@Id() id: string, @Body(new ZodPipe(reviewSchema)) b: Decision) {
    return this.reviews.decide(id, b);
  }
}
