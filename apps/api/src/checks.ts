import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Body, ConflictException, Controller, HttpCode, HttpException, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { type CheckRun, type CheckStatus, type Diagnostic, type Project, type ProjectCheck, runChecksSchema, type Task, tr } from '@atlas/shared';
import type { z } from 'zod';
import { Audit } from './audit.js';
import { Database } from './database.js';
import { checkout, GitProblem, type RepositorySnapshot } from './git.js';
import { ZodPipe } from './http.js';
import { Live } from './live.js';
import { Planning } from './planning.js';
import { capture, childEnv, type Command, prepareStop, stopLeftovers } from './processes.js';
import { Projects } from './projects.js';
import { redactLog } from './redact.js';
import { SettingsService } from './settings.js';
import { Slots } from './slots.js';
import { placeOf, Workspaces, type WorkspaceRow } from './workspaces.js';

/** Runs a command that can only reach one folder. */
export interface Sandbox {
  /** Tries to get out, and says whether it was stopped. */
  prove(): Promise<Diagnostic>;
  wrap(folder: string, command: Command): Command;
}
export const SANDBOX = Symbol('SANDBOX');

type Row = Record<string, string | number | null>;
type Result = { status: Exclude<CheckStatus, 'Queued' | 'Running'>; exitCode?: number | null; output?: string; error?: string | null; notices?: string[] };

const OUTPUT_LIMIT = 60_000;
/** In a variable, quotes reach the shell as the owner wrote them. As an argument they are escaped, and a check can "succeed" without doing anything. */
const VARIABLE = 'ATLAS_CHECK';
const SHELL: Command = process.platform === 'win32' ? { command: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `%${VARIABLE}%`] } : { command: '/bin/sh', args: ['-c', `eval "$${VARIABLE}"`] };
const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r\n/g, '\n');
const label = (task: Task) => `T-${task.number} ${task.title}`;

export const toCheckRun = (r: Row): CheckRun => ({
  id: r.id as string, name: r.name as string, command: r.command as string, isolated: r.isolated === 1, commit: r.commit_hash as string, status: r.status as CheckStatus, exitCode: r.exit_code as number | null,
  error: r.error as string | null, output: r.output as string, notices: JSON.parse(r.notices as string), createdAt: r.created_at as string, startedAt: r.started_at as string | null, endedAt: r.ended_at as string | null,
});

/** Runs the project's own checks on the work of an agent. That code was written by an agent, so it is isolated unless the owner said otherwise. */
@Injectable()
export class Checks implements OnModuleDestroy {
  private readonly logger = new Logger('Checks');
  private readonly live = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private open = false;
  private pumping = false;
  private readonly onPreviewEnd: ((taskId: string, run: CheckRun) => void)[] = [];
  /** Shorter in tests. */
  minuteMs = 60_000;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Planning) private readonly planning: Planning,
    @Inject(Workspaces) private readonly workspaces: Workspaces,
    @Inject(Slots) private readonly slots: Slots,
    @Inject(Live) private readonly pages: Live,
    @Inject(SANDBOX) private readonly sandbox: Sandbox,
  ) {
    slots.serve(2, () => this.pump());
  }

  /** What a previous Atlas left unfinished proves nothing. */
  async start() {
    for (const r of this.db.sql.prepare('SELECT * FROM check_runs WHERE ended_at IS NULL ORDER BY rowid').all() as Row[]) {
      const pid = r.pid as number | null;
      const gone = !pid || (await stopLeftovers(pid, r.process_started as number));
      this.end(r.id as string, { status: 'Interrupted', error: tr`Atlas s’est arrêté avant la fin.${gone ? '' : tr` Le programme (numéro ${pid}) tourne peut-être encore : ferme-le dans le Gestionnaire des tâches.`}` });
    }
    this.open = true;
  }

  async onModuleDestroy() {
    this.open = false;
    for (const { abort } of this.live.values()) abort.abort('shutdown');
    await Promise.all([...this.live.values()].map((l) => l.done));
  }

  private find(taskId: string): { task: Task; project: Project } {
    const { task } = this.planning.task(taskId);
    return { task, project: this.projects.get(this.db.sql.prepare('SELECT project_id FROM tasks WHERE id = ?').get(taskId)!.project_id as string) };
  }
  active = (taskId: string) => !!this.db.sql.prepare('SELECT 1 FROM check_runs WHERE task_id = ? AND ended_at IS NULL').get(taskId);
  private paused = (projectId: string) => !!this.db.sql.prepare("SELECT 1 FROM pauses WHERE scope IN ('global', ?)").get(projectId);

  private proof: { at: number; ok: Promise<boolean> } | null = null;
  /** The command that runs a check in the same isolation, for an agent that starts it itself. Null when this PC cannot isolate. */
  async contained(folder: string, command: string): Promise<string | null> {
    if (!this.proof || Date.now() - this.proof.at > 10 * 60_000) this.proof = { at: Date.now(), ok: this.sandbox.prove().then((d) => d.ok, () => false) };
    if (!(await this.proof.ok)) return null;
    const what = Buffer.from(JSON.stringify({ ...this.sandbox.wrap(folder, SHELL), env: { [VARIABLE]: command } })).toString('base64url');
    const built = path.join(import.meta.dirname, 'adapters/isolated.js');
    const quoted = [process.execPath, existsSync(built) ? built : path.join(import.meta.dirname, 'adapters/isolated.ts')].map((p) => `"${p.replaceAll('\\', '/')}"`);
    return [...quoted, what].join(' ');
  }

  /** Latest run of each check on this commit. A run of another command under the same name does not count. */
  latest(taskId: string, commit: string, project: Project): (CheckRun | null)[] {
    const get = this.db.sql.prepare('SELECT * FROM check_runs WHERE preview = 0 AND task_id = ? AND commit_hash = ? AND name = ? AND command = ? AND isolated = ? ORDER BY rowid DESC LIMIT 1');
    return project.checks.map((c) => {
      const row = get.get(taskId, commit, c.name, c.command, c.isolated ? 1 : 0) as Row | undefined;
      return row ? toCheckRun(row) : null;
    });
  }

  /** Why checks cannot start now; null when they can. */
  blocker(task: Task, project: Project): string | null {
    if (project.status !== 'Archived' && !project.checks.length) return tr('Aucune vérification n’est écrite dans les réglages du projet.');
    return this.unavailable(task, project);
  }
  /** Why no command can run on this work now, a check or the build of a preview. */
  unavailable(task: Task, project: Project): string | null {
    const w = this.workspaces.ofTask(task.id);
    if (project.status === 'Archived') return tr('Ce projet est archivé.');
    if (!w || !existsSync(w.path)) return tr('Cette tâche n’a pas de copie de travail où lancer les vérifications.');
    if (task.status === 'Done' || task.status === 'Cancelled') return tr('Cette tâche est fermée.');
    if (this.db.sql.prepare('SELECT 1 FROM executions WHERE task_id = ? AND ended_at IS NULL').get(task.id)) return tr('Un agent travaille sur cette tâche, ou va commencer.');
    if (this.active(task.id)) return tr('Les vérifications sont déjà en cours.');
    if (this.paused(project.id)) return tr('Atlas ou ce projet est en pause.');
    return null;
  }

  run(taskId: string, { commit, name }: z.output<typeof runChecksSchema>, actor: 'owner' | 'atlas' = 'owner'): Promise<CheckRun[]> {
    return this.begin(taskId, commit, actor, false, (task, project) => this.blocker(task, project), (project) => project.checks.filter((c) => !name || c.name === name));
  }

  /** The website of the project, built to be looked at. It uses the same isolation, the same places and the same limits. */
  buildPreview(taskId: string, commit: string, command: string, isolated: boolean) {
    return this.begin(taskId, commit, 'owner', true, (task, project) => this.unavailable(task, project), () => [{ name: tr('Aperçu du site'), command, isolated }]);
  }
  latestPreview(taskId: string, commit: string, command: string, isolated: boolean): CheckRun | null {
    const row = this.db.sql.prepare('SELECT * FROM check_runs WHERE preview = 1 AND task_id = ? AND commit_hash = ? AND command = ? AND isolated = ? ORDER BY rowid DESC LIMIT 1').get(taskId, commit, command, isolated ? 1 : 0) as Row | undefined;
    return row ? toCheckRun(row) : null;
  }
  onPreview(tell: (taskId: string, run: CheckRun) => void) {
    this.onPreviewEnd.push(tell);
  }
  stopPreview(taskId: string) {
    if (this.db.sql.prepare('SELECT 1 FROM check_runs WHERE task_id = ? AND preview = 1 AND ended_at IS NULL').get(taskId)) this.stop(taskId);
  }

  private async begin(taskId: string, commit: string, actor: 'owner' | 'atlas', preview: boolean, blocker: (task: Task, project: Project) => string | null, choose: (project: Project) => ProjectCheck[]): Promise<CheckRun[]> {
    const refuse = (reason: string | null) => {
      if (reason) throw new ConflictException(reason);
    };
    const seen = this.find(taskId);
    refuse(blocker(seen.task, seen.project));
    const w = this.workspaces.ofTask(taskId)!;
    refuse(await this.unclean(w, commit));
    const batch = randomUUID();
    this.db.transaction(() => {
      const { task, project } = this.find(taskId);
      refuse(blocker(task, project));
      const chosen = choose(project);
      if (!chosen.length) throw new NotFoundException(tr('Cette vérification n’existe plus dans les réglages du projet.'));
      const now = new Date().toISOString();
      const insert = this.db.sql.prepare('INSERT INTO check_runs (id, batch, project_id, task_id, workspace_id, commit_hash, name, command, isolated, preview, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const c of chosen) insert.run(randomUUID(), batch, project.id, task.id, w.id, commit, c.name, c.command, c.isolated ? 1 : 0, preview ? 1 : 0, now);
      const names = chosen.map((c) => `${c.name}${c.isolated ? '' : tr(' (sans isolation)')}`);
      this.audit.record({ actor, action: 'check.started', objectType: 'check', objectId: batch, objectLabel: label(task), projectId: project.id, before: null, after: { checks: names, commit } }, now);
    });
    this.pump();
    this.pages.changed();
    return this.ofBatch(batch);
  }

  /** A result is only worth something for the exact files of the commit. */
  async unclean(w: WorkspaceRow, commit: string): Promise<string | null> {
    try {
      const now = await checkout(placeOf(w));
      if (now.branch !== w.branch) return tr`La copie de travail n’est plus sur la branche ${w.branch}.`;
      if (now.commit !== commit) return tr('Le travail a changé depuis l’affichage. Recharge la page.');
      if (now.files.length) return tr`La copie contient ${now.files.length > 1 ? tr`${now.files.length} modifications non enregistrées` : tr('une modification non enregistrée')} (${now.files.slice(0, 3).map((f) => f.path).join(', ')}). Annule-les ou enregistre-les dans un commit d’abord.`;
      return null;
    } catch (error) {
      if (error instanceof GitProblem) return error.message;
      throw error;
    }
  }

  private ofBatch = (batch: string) => (this.db.sql.prepare('SELECT * FROM check_runs WHERE batch = ? ORDER BY rowid').all(batch) as Row[]).map(toCheckRun);

  private pump() {
    if (this.pumping || !this.open) return;
    this.pumping = true;
    try {
      for (const r of this.db.sql.prepare("SELECT batch, project_id FROM check_runs WHERE status = 'Queued' GROUP BY batch ORDER BY min(rowid)").all() as Row[]) {
        const batch = r.batch as string;
        if (this.live.has(batch) || this.paused(r.project_id as string)) continue;
        if (!this.slots.take(batch)) return;
        const abort = new AbortController();
        const done = this.work(batch, abort.signal)
          .catch((error: unknown) => {
            if (!(error instanceof HttpException) && !(error instanceof GitProblem)) this.logger.error(error);
            for (const c of this.ofBatch(batch)) this.end(c.id, { status: 'Not Run', error: error instanceof GitProblem ? error.message : tr('Erreur interne d’Atlas. Le détail est dans le journal du serveur.') });
          })
          .finally(() => {
            this.live.delete(batch);
            this.slots.release(batch);
            this.pages.changed();
          });
        this.live.set(batch, { abort, done });
      }
    } finally {
      this.pumping = false;
    }
  }

  private async work(batch: string, signal: AbortSignal) {
    const rows = this.db.sql.prepare("SELECT * FROM check_runs WHERE batch = ? AND status = 'Queued' ORDER BY rowid").all(batch) as Row[];
    const w = this.workspaces.ofTask(rows[0]!.task_id as string);
    const proof = rows.some((r) => r.isolated === 1) ? await this.sandbox.prove() : null;
    let stop: string | null = w ? null : tr('La copie de travail a été retirée.');
    for (const r of rows) {
      const id = r.id as string;
      if (signal.aborted) this.end(id, this.stopped(signal));
      else if (stop) this.end(id, { status: 'Not Run', error: stop });
      else if (r.isolated === 1 && !proof!.ok) this.end(id, { status: 'Not Run', error: tr`Pas lancée, car l’isolation ne fonctionne pas sur ce PC. ${proof!.detail}` });
      else {
        stop = await this.unclean(w!, r.commit_hash as string);
        this.end(id, stop ? { status: 'Not Run', error: stop } : await this.one(r, w!, signal));
      }
    }
  }

  private stopped = (signal: AbortSignal): Result => (signal.reason === 'shutdown' ? { status: 'Interrupted', error: tr('Atlas s’est arrêté avant la fin.') } : { status: 'Cancelled', error: String(signal.reason) });

  private async one(r: Row, w: WorkspaceRow, signal: AbortSignal): Promise<Result> {
    const minutes = this.settings.get().values.checkTimeoutMinutes;
    const before: RepositorySnapshot = (await this.workspaces.before(w)).repository;
    let [output, pid] = ['', 0];
    const { code, problem, stderr, gone } = await capture(r.isolated === 1 ? this.sandbox.wrap(w.path, SHELL) : SHELL, {
      cwd: w.path, env: { ...childEnv(), [VARIABLE]: r.command as string }, timeoutMs: minutes * this.minuteMs, signal, limit: 2000,
      onSpawn: (n) => {
        pid = n;
        prepareStop();
        this.db.sql.prepare("UPDATE check_runs SET status = 'Running', started_at = ?, pid = ?, process_started = ? WHERE id = ?").run(new Date().toISOString(), n, Date.now(), r.id as string);
        this.pages.changed();
      },
      onData: (text) => (output = (output + text).slice(-OUTPUT_LIMIT * 2)),
    });
    const text = redactLog(plain(output)).trim();
    const notices = gone ? [] : [tr`Le programme (numéro ${pid}) n’a pas pu être arrêté. Ferme-le dans le Gestionnaire des tâches.`];
    const after = await this.workspaces.before(w);
    notices.push(...this.workspaces.unexpected(w.repositoryPath, before, after.repository));
    const { files } = await checkout(placeOf(w));
    if (files.length) notices.push(tr`Cette vérification a modifié la copie de travail : ${files.slice(0, 5).map((f) => f.path).join(', ')}${files.length > 5 ? tr` et ${files.length - 5} autres` : ''}.`);
    const result = { exitCode: code, output: text.length > OUTPUT_LIMIT ? tr`[… début coupé par Atlas]\n${text.slice(-OUTPUT_LIMIT)}` : text, notices };
    if (signal.aborted) return { ...result, ...this.stopped(signal) };
    if (problem === 'timeout') return { ...result, status: 'Timed Out', error: tr`Pas terminée après ${minutes} {0|minute|minutes}.` };
    if (problem || !pid) return { ...result, status: 'Not Run', error: tr`La commande n’a pas démarré. ${redactLog(stderr).slice(0, 300)}`.trim() };
    if (after.head !== r.commit_hash) return { ...result, status: 'Failed', error: tr('La commande a changé le commit de la copie : son résultat ne prouve rien.') };
    return { ...result, status: code === 0 ? 'Passed' : 'Failed', error: code === 0 ? null : tr`Terminée avec le code ${code}.` };
  }

  private end(id: string, result: Result) {
    this.conclude(id, result);
    const r = this.db.sql.isOpen && (this.db.sql.prepare('SELECT * FROM check_runs WHERE id = ?').get(id) as Row);
    if (r && r.preview === 1) for (const tell of this.onPreviewEnd) tell(r.task_id as string, toCheckRun(r));
  }
  private conclude(id: string, { status, exitCode = null, output = '', error = null, notices = [] }: Result) {
    if (!this.db.sql.isOpen) return;
    this.db.transaction(() => {
      const r = this.db.sql.prepare('SELECT * FROM check_runs WHERE id = ?').get(id) as Row;
      if (r.ended_at) return;
      const now = new Date().toISOString();
      this.db.sql.prepare('UPDATE check_runs SET status = ?, exit_code = ?, output = ?, error = ?, notices = ?, ended_at = ? WHERE id = ?').run(status, exitCode, output, error, JSON.stringify(notices), now, id);
      const { task, project } = this.find(r.task_id as string);
      this.audit.record({ actor: 'atlas', action: 'check.ended', objectType: 'check', objectId: id, objectLabel: `${label(task)} · ${r.name}`, projectId: project.id, before: null, after: { checkStatus: status, commit: r.commit_hash as string, ...(error && { reason: error }) } }, now);
    });
    this.pages.changed();
  }

  stop(taskId: string, reason = tr('Arrêtée à ta demande.')) {
    const rows = this.db.sql.prepare('SELECT id, batch, status FROM check_runs WHERE task_id = ? AND ended_at IS NULL').all(taskId) as Row[];
    for (const r of rows) {
      const running = this.live.get(r.batch as string);
      if (running) running.abort.abort(reason);
      else this.end(r.id as string, { status: 'Cancelled', error: reason });
    }
  }
  /** Only what runs; what waits stays in the queue, as for agents. */
  stopRunning(projectId: string | null, reason: string) {
    for (const r of this.db.sql.prepare('SELECT DISTINCT task_id, batch FROM check_runs WHERE ended_at IS NULL AND (?1 IS NULL OR project_id = ?1)').all(projectId) as Row[]) if (this.live.has(r.batch as string)) this.stop(r.task_id as string, reason);
  }
}

@Controller('api/tasks/:id/checks')
export class ChecksController {
  constructor(@Inject(Checks) private readonly checks: Checks) {}
  @Post()
  run(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(runChecksSchema)) b: z.output<typeof runChecksSchema>) {
    return this.checks.run(id, b);
  }
  @Post('stop')
  @HttpCode(200)
  stop(@Param('id', ParseUUIDPipe) id: string) {
    this.checks.stop(id);
    return { stopped: true };
  }
}
