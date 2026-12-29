import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, HttpCode, HttpException, Inject, Injectable, Logger, type OnModuleDestroy, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { type DeskExtras, type AutopilotState, autopilotSchema, type CheckRun, type Conflict, type Execution, isRunner, type Project, type Task } from '@atlas/shared';
import { Agents } from './agents.js';
import { Checks } from './checks.js';
import { Chat } from './chat.js';
import { Combined, type Piece, sidesOf } from './combined.js';
import { Commands } from './commands.js';
import { Conflicts } from './conflicts.js';
import { Database } from './database.js';
import { Documents } from './documents.js';
import { Executions } from './executions.js';
import { GitProblem, SETTINGS_CHANGED, tracked } from './git.js';
import { ZodPipe } from './http.js';
import { Live } from './live.js';
import { Planning } from './planning.js';
import { Projects } from './projects.js';
import { Slots } from './slots.js';

type Row = Record<string, string | number | null>;
const RETRY_MS = 60_000;
/** A check cut by a restart runs again, but not for ever. */
const MAX_BATCHES = 3;
const REPORT = 1500;
/** Attempts that Atlas starts by itself on one conflict, however often the work around it moves. */
const MAX_SOLVES = 5;
/** A file named in a task: something with a dot and a short ending, with or without folders. */
const FILE = /(?:[\w@.-]+[\\/])*[\w@-][\w@.-]*\.[a-z][a-z0-9]{0,5}\b/gi;
const name = (t: Pick<Task, 'number' | 'title'>) => `**T-${t.number} ${t.title}**`;
const refs = (tasks: Pick<Task, 'number'>[]) => tasks.map((t) => `T-${t.number}`).join(', ');

/**
 * Carries an approved plan forward without the owner: starts what is ready, checks finished work, combines it, and tells the chat.
 * It decides everything from the database, so doing a step again changes nothing. It never accepts work: only the owner does.
 */
@Injectable()
export class Autopilot implements OnModuleDestroy {
  private readonly logger = new Logger('Autopilot');
  /** By task, or by project for what stops all of it. Rebuilt after a restart. */
  private readonly problems = new Map<string, { projectId: string; taskId: string | null; reason: string; until: number }>();
  private open = false;
  private turning: Promise<void> | null = null;
  private again = false;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Planning) private readonly planning: Planning,
    @Inject(Executions) private readonly executions: Executions,
    @Inject(Checks) private readonly checks: Checks,
    @Inject(Combined) private readonly combined: Combined,
    @Inject(Agents) private readonly agents: Agents,
    @Inject(Conflicts) private readonly conflicts: Conflicts,
    @Inject(Slots) slots: Slots,
    @Inject(Live) private readonly pages: Live,
  ) {
    slots.serve(3, () => this.kick());
    pages.onChange((byOwner) => {
      // The owner may just have settled what was in the way.
      if (byOwner) for (const p of this.problems.values()) p.until = 0;
      this.kick();
    });
  }

  start() {
    this.open = true;
  }
  async onModuleDestroy() {
    this.open = false;
    await this.turning;
  }

  set(projectId: string, on: boolean): AutopilotState {
    this.db.transaction(() => this.projects.setAutopilot(projectId, on));
    this.pages.changed();
    return this.state(projectId);
  }

  state(projectId: string): AutopilotState {
    const { autopilot } = this.projects.get(projectId);
    return {
      on: autopilot, branch: this.combined.of(projectId)?.branch ?? null,
      work: this.combined.pieces(projectId).map(({ createdAt: _, ...p }) => p),
      conflicts: this.conflicts.list(projectId, this.planning.tasks(projectId)),
      problems: autopilot ? [...this.problems.values()].filter((p) => p.projectId === projectId).map(({ taskId, reason }) => ({ taskId, reason })) : [],
    };
  }

  /** Looks at every project again; one look at a time. */
  private kick() {
    if (!this.open) return;
    if (this.turning) {
      this.again = true;
      return;
    }
    this.turning = this.turn().finally(() => {
      this.turning = null;
      if (this.again) this.kick();
    });
  }

  private async turn() {
    this.again = false;
    for (const project of this.projects.list()) {
      if (project.status === 'Archived' || (!project.autopilot && !this.conflicts.lately(project.id).size)) continue;
      if (this.problems.get(project.id) && this.problems.get(project.id)!.until > Date.now()) continue;
      try {
        await this.step(project);
        this.clear(project.id);
      } catch (error) {
        if (!this.open) return;
        if (!(error instanceof GitProblem) && !(error instanceof HttpException)) this.logger.error(error);
        this.trouble(project.id, null, error);
      }
    }
  }

  private trouble(projectId: string, taskId: string | null, error: unknown) {
    const reason = error instanceof GitProblem || error instanceof HttpException ? error.message : 'Erreur interne d’Atlas. Le détail est dans le journal du serveur.';
    const known = this.problems.get(taskId ?? projectId);
    this.problems.set(taskId ?? projectId, { projectId, taskId, reason, until: Date.now() + RETRY_MS });
    if (known?.reason !== reason) this.pages.changed();
  }
  private clear(id: string) {
    if (this.problems.delete(id)) this.pages.changed();
  }

  private async step(project: Project) {
    if (project.repositoryState !== 'git') throw new GitProblem('Le dossier du projet n’est pas un dépôt Git. Indique-le dans les réglages du projet.');
    // The owner leads: Atlas only finishes the conflicts it was asked to solve.
    const only = project.autopilot ? null : this.conflicts.lately(project.id);
    if (!only) await this.takeOut(project);
    for (const task of this.planning.tasks(project.id)) {
      if (!this.open) return;
      if (task.attempts && (!only || only.has(task.id))) await this.follow(project, task);
    }
    if (!only && !this.paused(project.id)) await this.launch(project);
  }

  paused = (projectId: string): DeskExtras['paused'] => {
    const scopes = this.db.sql.prepare("SELECT scope FROM pauses WHERE scope IN ('global', ?)").all(projectId).map((r) => r.scope);
    return scopes.includes('global') ? 'global' : scopes.length ? 'project' : null;
  };
  private last = (taskId: string) => this.db.sql.prepare('SELECT * FROM executions WHERE task_id = ? ORDER BY attempt DESC LIMIT 1').get(taskId) as Row | undefined;
  private decision = (taskId: string) => this.db.sql.prepare('SELECT * FROM reviews WHERE task_id = ? ORDER BY number DESC LIMIT 1').get(taskId) as Row | undefined;

  // What the owner refused

  private async takeOut(project: Project) {
    const tasks = new Map(this.planning.tasks(project.id).map((t) => [t.id, t]));
    for (const piece of this.combined.pieces(project.id)) {
      const task = tasks.get(piece.taskId)!;
      const review = this.decision(task.id);
      if (task.status !== 'Cancelled' && !(review?.result === 'Rejected' && (review.created_at as string) >= piece.createdAt)) continue;
      const built = await this.combined.drop(project, task);
      this.planning.refresh(project.id);
      const because = task.status === 'Cancelled' ? 'annulée' : 'refusée';
      this.say(project.id, `removed:${task.id}:${piece.commit}`, `${name(task)} est ${because} : son travail n’est plus réuni aux autres.${built.length ? `\n\n${built.length > 1 ? 'Ces tâches ont été construites dessus' : 'Cette tâche a été construite dessus'} : ${built.join(', ')}. Relis-${built.length > 1 ? 'les' : 'la'} : refuse ce qui n’a plus de sens, l’agent le refera.` : ''}`);
    }
  }

  // What an agent finished

  private async follow(project: Project, task: Task) {
    const last = this.last(task.id)!;
    if (!last.ended_at) return;
    const piece = this.combined.pieces(project.id).find((p) => p.taskId === task.id);
    const merge = this.conflicts.of(last.id as string);
    // Nothing is gathered in this project: the checks are still worth running.
    const alone = !project.autopilot && !this.combined.of(project.id);
    if (merge && merge.result !== 'solved' && ['In Review', 'Testing', 'Done'].includes(task.status)) return this.unsolved(project, task, piece, merge.ours);
    if (task.status === 'Done') {
      if (alone) return;
      const review = this.decision(task.id);
      const commit = review?.result === 'Approved' ? (review.commit_hash as string | null) : null;
      if (!commit) return;
      const problem = this.toCombine(project.id, piece, commit) ? await this.combine(project, task, commit) : piece!.problem;
      const conflict = problem && this.conflictOf(project.id, task.id);
      if (conflict) return this.solve(project, task, conflict);
      if (problem) this.say(project.id, `apart:${task.id}:${commit}`, `${name(task)} est acceptée, mais son travail n’est pas réuni aux autres. ${problem} Les tâches qui en dépendent attendent.`);
      return;
    }
    const e = this.executions.get(last.id as string);
    if (task.status === 'Blocked' && (task.blockedFrom !== 'In Progress' || e.status === 'Completed')) return;
    if (task.status === 'Blocked') return this.tell(project, task, e, `n’a pas abouti. ${e.error ?? ''} Regarde sa carte ci-dessous : tu peux relancer l’agent, avec une consigne si besoin.`);
    if (task.status !== 'In Review' && task.status !== 'Testing') return;
    // Decided on this very attempt already, or moved by hand.
    if (e.status !== 'Completed') return this.tell(project, task, e, `s’est terminée de façon incertaine. ${e.error ?? ''} Relis-la avant de continuer.`);
    const commit = e.headAfter;
    if (!commit || (!e.files.length && !merge)) return this.tell(project, task, e, `est terminée, mais elle n’apporte aucun changement enregistré. ${e.notices.join(' ')} Relis-la et décide.`);
    if (e.notices.some((n) => n.includes(SETTINGS_CHANGED))) return this.tell(project, task, e, 'est terminée, mais les réglages Git du dépôt ont changé pendant ce temps. Vérifie-les, puis relis ce travail : je ne le réunis pas sans toi.');
    if (piece?.commit === commit && !this.toCombine(project.id, piece, commit)) return this.told(project, task, e, piece.problem);
    if (!project.checks.length && merge) return this.tell(project, task, e, `ne contredit plus les autres travaux : ${this.by(merge.executionId)} les deux. Ce projet n’a aucune vérification automatique : relis ce qui a été gardé, puis accepte-la pour que je la réunisse au reste.`);
    if (!project.checks.length) return this.tell(project, task, e, 'est terminée. Ce projet n’a aucune vérification automatique : les tâches suivantes attendent que tu acceptes ce travail.');
    if (this.checks.active(task.id)) return;

    const runs = this.checks.latest(task.id, commit, project);
    const failed = runs.filter((r): r is CheckRun => r?.status === 'Failed' || r?.status === 'Timed Out');
    const names = failed.map((r) => `« ${r.name} »`).join(', ');
    if (failed.length) {
      const again = this.db.sql.prepare("SELECT 1 FROM executions WHERE task_id = ?1 AND cause = 'checks' AND attempt > (SELECT max(x.attempt) FROM executions x WHERE x.task_id = ?1 AND (x.automatic = 0 OR EXISTS (SELECT 1 FROM conflicts c WHERE c.execution_id = x.id)))").get(task.id);
      if (again) return this.tell(project, task, e, `a encore échoué à la vérification ${names}. Je m’arrête là : relis son travail et décide.`);
      if (this.paused(project.id) || this.waits(task.id)) return;
      return this.attempt(project, task, async () => {
        await this.executions.sendBack(task.id, `Vérification échouée : ${names}`);
        this.tell(project, task, e, `a échoué à la vérification ${names}. Je l’ai renvoyée à l’agent avec le détail de l’erreur.`);
      });
    }
    const stopped = runs.find((r) => r?.status === 'Not Run' || r?.status === 'Cancelled');
    if (stopped) return this.tell(project, task, e, `est terminée, mais la vérification « ${stopped.name} » n’a pas été faite. ${stopped.error ?? ''} Relance-la ou décide toi-même.`);
    if (runs.every((r) => r?.status === 'Passed') && alone) return this.tell(project, task, e, 'ne contredit plus ta branche, et les vérifications passent. Relis ce qui a été gardé, puis décide.');
    if (runs.every((r) => r?.status === 'Passed')) return this.told(project, task, e, await this.combine(project, task, commit));
    const batches = this.db.sql.prepare('SELECT count(DISTINCT batch) AS n FROM check_runs WHERE task_id = ? AND commit_hash = ?').get(task.id, commit)!.n as number;
    if (batches >= MAX_BATCHES) return this.tell(project, task, e, 'est terminée, mais ses vérifications ont été coupées plusieurs fois. Relance-les ou décide toi-même.');
    if (this.paused(project.id) || this.waits(task.id)) return;
    await this.attempt(project, task, async () => void (await this.checks.run(task.id, { commit }, 'atlas')));
  }

  // Two pieces of work that contradict each other

  private conflictOf = (projectId: string, taskId: string) => this.combined.pieces(projectId).find((p) => p.taskId === taskId)?.conflict ?? null;
  private by = (executionId: string) => (this.conflicts.of(executionId)!.byOwner ? 'tu as réuni' : `${this.agents.info(this.executions.get(executionId).agent).name} a réuni`);
  private sides = (_: string) => 'les autres travaux';

  /** The last try left the work as it was. It may fit by now, or it needs one more. */
  private async unsolved(project: Project, task: Task, piece: Piece | undefined, ours: string | null) {
    if (piece) {
      const problem = this.toCombine(project.id, piece, piece.commit) ? await this.combine(project, task, piece.commit) : piece.problem;
      if (!problem) return this.say(project.id, `joined:${task.id}:${piece.commit}`, `${name(task)} ne contredit plus rien : son travail est réuni aux autres.`);
      if (!this.conflictOf(project.id, task.id)) return this.say(project.id, `apart:${task.id}:${piece.commit}`, `${name(task)} n’est pas réunie aux autres. ${problem}`);
    } else if (!ours) return;
    await this.solve(project, task, this.conflictOf(project.id, task.id));
  }

  /** One agent at a time, one more try after a failure, then the owner. */
  private async solve(project: Project, task: Task, conflict: Conflict | null) {
    const tries = this.conflicts.tries(task.id);
    const solved = tries.findIndex((t) => t.result === 'solved');
    const recent = solved < 0 ? tries : tries.slice(0, solved);
    const last = recent[0];
    if (last && !last.ended) return;
    const event = `conflict:${last?.executionId}`;
    if (last?.result === 'stopped') return this.say(project.id, event, `${name(task)} : tu as arrêté la réunion des deux travaux. Rien n’est perdu, son travail d’avant est intact. Choisis la suite sur la carte du conflit.`);
    if (last?.result === 'question') return this.say(project.id, event, `${name(task)} : les deux travaux ne vont pas ensemble, et ${this.agents.info(last.agent).name} te demande quoi garder :\n\n${last.question!.replace(/^/gm, '> ')}\n\nRéponds sur la carte du conflit.`);
    const failed = recent.filter((t) => t.result === 'failed' && t.status !== 'Interrupted');
    if (failed.length >= 2 || tries.filter((t) => t.automatic).length >= MAX_SOLVES) return this.say(project.id, `${event}:stop`, `${name(task)} : je n’ai pas réussi à la réunir aux autres${conflict ? ` (${sidesOf(conflict)}, dans ${conflict.files.join(', ')})` : ''}. ${last?.error ?? ''} Son travail est intact. Sur la carte du conflit, donne une consigne, choisis un autre agent, ou règle-le toi-même.`);
    if (this.paused(project.id) || this.waits(task.id) || this.conflicts.busy(project.id, task.id, project.checks.length > 0)) return;
    // What it was built on must fit first.
    const satisfied = this.planning.satisfied(project.id);
    if (task.dependsOn.some((d) => !satisfied.has(d))) return;
    await this.attempt(project, task, async () => {
      const agent = last?.agent ?? tries[0]?.agent ?? null;
      const e = await this.executions.solve(task.id, { version: task.version, agent, instructions: last?.instructions ?? '', mine: false }, 'atlas');
      const who = this.agents.info(e.agent).name;
      if (last) this.say(project.id, `conflict:${e.id}:start`, `${name(task)} : le conflit n’est pas réglé. ${last.error ?? ''} ${who} fait un nouvel essai, avec cette erreur sous les yeux.`);
      else this.say(project.id, `conflict:${e.id}:start`, `${name(task)} est prête, mais contredit ${conflict ? `${sidesOf(conflict)}, dans : ${conflict.files.join(', ')}` : 'un autre travail'}. ${who} réunit les deux, puis je vérifie le résultat.${task.status === 'Done' ? ' Tu l’avais acceptée : tu reliras la version réunie avant de l’accepter à nouveau.' : ''}`);
    });
  }

  /** New work, or work that did not fit before something else changed. */
  private toCombine(projectId: string, piece: Piece | undefined, commit: string) {
    if (piece?.commit !== commit) return true;
    // Found by an older Atlas, which did not keep the files.
    if (piece.conflict && !piece.conflict.files.length) return true;
    return !!piece.problem && this.combined.of(projectId)!.updatedAt > piece.createdAt;
  }

  private async combine(project: Project, task: Task, commit: string) {
    const problem = await this.combined.add(project, task, commit);
    this.planning.refresh(project.id);
    this.pages.changed();
    return problem;
  }

  private told(project: Project, task: Task, e: Execution, problem: string | null) {
    const conflict = problem && this.conflictOf(project.id, task.id);
    if (conflict) return this.solve(project, task, conflict);
    if (problem) return this.tell(project, task, e, `a réussi les vérifications, mais je n’ai pas pu la réunir aux autres. ${problem} Refuse-la pour que l’agent la refasse à partir du travail réuni.`);
    const next = this.planning.tasks(project.id).filter((t) => t.dependsOn.includes(task.id) && (t.status === 'Ready' || t.status === 'In Progress'));
    const merge = e.conflict ? this.conflicts.of(e.id)! : null;
    if (merge?.files.length) return this.tell(project, task, e, `: le conflit est réglé dans ${merge.files.map((f) => f.path).join(', ')}, et les vérifications passent. Son travail est réuni aux autres.${next.length ? ` La suite peut avancer : ${refs(next)}.` : ''} Relis ce qui a été gardé de chaque côté quand tu veux.`);
    this.tell(project, task, e, `est terminée et vérifiée (${project.checks.map((c) => c.name).join(', ')}). Son travail est réuni aux autres.${next.length ? ` La suite peut avancer : ${refs(next)}.` : ''} Tu peux la relire quand tu veux.`);
  }

  // What can start

  private async launch(project: Project) {
    for (const task of this.planning.tasks(project.id)) {
      if (!this.open) return;
      if (!isRunner(task.agent) || !task.approvedAt || task.issues.length || !this.mayStart(task)) {
        if (this.problems.get(task.id)?.until && task.status !== 'In Review' && task.status !== 'Testing') this.clear(task.id);
        continue;
      }
      if (!this.waits(task.id) && !(await this.wouldCollide(project, task))) await this.attempt(project, task, async () => void (await this.executions.startNext(task.id)));
    }
  }

  /** Another agent is at work, or its work is being checked, on a file that this task names too. Only what the tasks say can tell, before anything is written. */
  private async wouldCollide(project: Project, task: Task): Promise<boolean> {
    const named = (t: Task) => new Set([t.title, t.description, ...t.acceptanceCriteria].join('\n').match(FILE)?.map((f) => f.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase()));
    const mine = named(task);
    if (!mine.size) return false;
    for (const other of this.planning.tasks(project.id)) {
      if (other.id === task.id || !(this.db.sql.prepare('SELECT 1 FROM executions WHERE task_id = ? AND ended_at IS NULL').get(other.id) || this.checks.active(other.id))) continue;
      const same = [...named(other)].filter((f) => mine.has(f));
      // « Next.js » looks like a file and is none: without a folder, the project must have it.
      const both = [...same.filter((f) => f.includes('/')), ...(await tracked({ repo: project.repositoryPath! }, same.filter((f) => !f.includes('/'))))];
      if (!both.length) continue;
      this.say(project.id, `hold:${task.id}:${other.id}`, `${name(task)} attend la fin de T-${other.number} : les deux parlent de ${both.join(', ')}. Je les lance l’une après l’autre pour éviter un conflit.`);
      return true;
    }
    return false;
  }

  /** Never tried, or the owner has just answered. What they stopped, or what failed, waits for them. */
  private mayStart(task: Task): boolean {
    const last = this.last(task.id);
    if (last && !last.ended_at) return false;
    const review = this.decision(task.id);
    const answered = !!last && !!review && (review.created_at as string) > (last.created_at as string);
    if (task.status === 'In Progress') return answered && review!.result === 'Changes Requested';
    if (task.status !== 'Ready') return false;
    return !last || (answered && review!.result === 'Rejected') || (last.status === 'Failed' && !last.started_at && this.db.sql.prepare('SELECT count(*) AS n FROM executions WHERE task_id = ? AND started_at IS NULL').get(task.id)!.n as number < 3);
  }

  private waits = (taskId: string) => (this.problems.get(taskId)?.until ?? 0) > Date.now();
  private async attempt(project: Project, task: Task, work: () => Promise<void>) {
    try {
      await work();
      this.clear(task.id);
    } catch (error) {
      if (!(error instanceof HttpException) && !(error instanceof GitProblem)) throw error;
      this.trouble(project.id, task.id, error);
    }
  }

  // The chat

  /** One message for each attempt. The agent's own words are quoted, never mixed with what Atlas knows. */
  private tell(project: Project, task: Task, e: Execution, what: string) {
    const files = e.files.length ? `${e.files.length} fichier${e.files.length > 1 ? 's' : ''} modifié${e.files.length > 1 ? 's' : ''} par ${this.agents.info(e.agent).name}.` : '';
    const report = e.summary?.trim();
    const cut = report && report.length > REPORT ? `${report.slice(0, REPORT).trimEnd()} […]` : report;
    this.say(project.id, `attempt:${e.id}`, [`${name(task)} ${what.trim()}`, files, cut && `Compte rendu de l’agent, non vérifié :\n\n${cut.replace(/^/gm, '> ')}`].filter(Boolean).join('\n\n'));
  }

  /** Once per event, in the conversation the owner used last. */
  private say(projectId: string, event: string, content: string) {
    if (this.db.sql.prepare('SELECT 1 FROM chat_updates WHERE event = ?').get(event)) return;
    this.db.transaction(() => {
      const now = new Date().toISOString();
      let id = this.db.sql.prepare('SELECT id FROM conversations WHERE project_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(projectId)?.id as string | undefined;
      if (!id) this.db.sql.prepare('INSERT INTO conversations VALUES (?, ?, ?, ?, ?)').run((id = randomUUID()), projectId, 'Suivi du projet', now, now);
      const { lastInsertRowid } = this.db.sql.prepare("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, 'atlas', ?, ?)").run(id, content, now);
      this.db.sql.prepare('INSERT INTO chat_updates VALUES (?, ?, ?)').run(event, lastInsertRowid, now);
      this.db.sql.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, id);
    });
    this.pages.changed();
  }
}

const Id = () => Param('id', ParseUUIDPipe);

@Controller('api/projects/:id')
export class AutopilotController {
  constructor(
    @Inject(Autopilot) private readonly autopilot: Autopilot,
    @Inject(Chat) private readonly chat: Chat,
    @Inject(Documents) private readonly documents: Documents,
    @Inject(Commands) private readonly commands: Commands,
  ) {}
  @Get('desk')
  desk(@Id() id: string): DeskExtras {
    return { autopilot: this.autopilot.state(id), paused: this.autopilot.paused(id), recap: this.chat.recap(id), batch: this.documents.batch(id), commands: this.commands.list(id) };
  }
  @Get('autopilot')
  state(@Id() id: string) {
    return this.autopilot.state(id);
  }
  @Post('autopilot')
  @HttpCode(200)
  set(@Id() id: string, @Body(new ZodPipe(autopilotSchema)) { on }: { on: boolean }) {
    return this.autopilot.set(id, on);
  }
}
