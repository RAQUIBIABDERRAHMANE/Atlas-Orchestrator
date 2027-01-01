import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { type Commit, type FileChange, type Project, type Task, type TaskStatus, tr, type Workspace } from '@atlas/shared';
import { z } from 'zod';
import { Audit } from './audit.js';
import { Combined } from './combined.js';
import { Database } from './database.js';
import { changedBetween, checkout, commitsBetween, contains, expected, folderLinks, git, GitProblem, head, merging, type RepositorySnapshot, SETTINGS_CHANGED, snapshot, unexpected } from './git.js';
import { ZodPipe } from './http.js';
import { sleep } from './processes.js';
import { SettingsService } from './settings.js';

export const WORKTREES_DIR = Symbol('WORKTREES_DIR');
/** Short, and outside every repository, so nothing from a parent folder leaks into a working copy. */
export const defaultWorktrees = () => path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), '.local/share'), 'Atlas', 'worktrees');

type Row = Record<string, string | number | null>;
export interface WorkspaceRow {
  id: string;
  taskId: string;
  repositoryPath: string;
  path: string;
  gitDir: string;
  branch: string;
  baseBranch: string | null;
  baseCommit: string;
  files: FileChange[];
  preparedAt: string | null;
}
const toRow = (r: Row): WorkspaceRow => ({
  id: r.id as string, taskId: r.task_id as string, repositoryPath: r.repository_path as string, path: r.path as string, gitDir: r.git_dir as string, branch: r.branch as string,
  baseBranch: r.base_branch as string | null, baseCommit: r.base_commit as string, files: JSON.parse(r.files as string), preparedAt: r.prepared_at as string | null,
});
export const placeOf = (w: Pick<WorkspaceRow, 'gitDir' | 'path'>) => ({ gitDir: w.gitDir, workTree: w.path });

const MANY_FILES = 2000;
export const slug = (title: string) => title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const inside = (parent: string, child: string) => {
  const r = path.relative(parent, child);
  return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
};

export interface Inspection {
  headAfter: string | null;
  files: FileChange[];
  commits: Commit[];
  notices: string[];
}

/** One Git worktree and one branch per task. Atlas makes the commits; nothing here touches the owner's branch, pushes or deletes a branch. */
@Injectable()
export class Workspaces {
  /** Git locks the repository while it adds a worktree. */
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(WORKTREES_DIR) private readonly fallback: string,
    @Inject(Combined) private readonly combined: Combined,
  ) {}

  ofTask(taskId: string): WorkspaceRow | null {
    const row = this.db.sql.prepare('SELECT * FROM workspaces WHERE task_id = ? AND removed_at IS NULL').get(taskId) as Row | undefined;
    return row ? toRow(row) : null;
  }

  /** The last copy, even once its folder is removed: its branch still holds the work. */
  latest(taskId: string): WorkspaceRow | null {
    const row = this.db.sql.prepare('SELECT * FROM workspaces WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(taskId) as Row | undefined;
    return row ? toRow(row) : null;
  }
  /** Null when the folder is gone. */
  async copyState(w: WorkspaceRow) {
    const kept = this.db.sql.prepare('SELECT 1 FROM workspaces WHERE id = ? AND removed_at IS NULL').get(w.id);
    return kept && existsSync(w.path) ? checkout(placeOf(w)) : null;
  }

  /** Where a new working copy would start: the combined work when there is some, or what is checked out in the project's folder. */
  async base(project: Project): Promise<{ branch: string | null; commit: string; dirty: boolean }> {
    const { branch, commit, files } = await checkout({ repo: project.repositoryPath! }, 'normal');
    if (!commit) throw new GitProblem(tr('Ce dépôt n’a encore aucun commit. Fais-en un premier, puis relance.'));
    return { ...((await this.combined.start(project)) ?? { branch, commit }), dirty: files.length > 0 };
  }

  /** Finished prerequisites whose work is not in the starting point. */
  async unmerged(project: Project, task: Task, all: Task[]): Promise<string[]> {
    const own = this.ofTask(task.id);
    const place = { repo: project.repositoryPath! };
    const from = own ? `refs/heads/${own.branch}` : ((await this.combined.start(project))?.commit ?? 'HEAD');
    const missing: string[] = [];
    for (const id of task.dependsOn) {
      const done = all.find((t) => t.id === id);
      const w = this.db.sql.prepare('SELECT * FROM workspaces WHERE task_id = ? ORDER BY rowid DESC LIMIT 1').get(id) as Row | undefined;
      if (!done || !w) continue; // done by hand
      const tip = (await git(place, ['rev-parse', '--verify', '--quiet', `refs/heads/${w.branch}`], { accept: [1] })).trim() || (this.db.sql.prepare('SELECT head_after FROM executions WHERE task_id = ? AND head_after IS NOT NULL ORDER BY attempt DESC LIMIT 1').get(id)?.head_after as string | undefined);
      if (!tip || tip === w.base_commit || (await contains(place, from, tip))) continue;
      missing.push(`T-${done.number} (branche ${w.branch})`);
    }
    return missing;
  }

  /** The task's working copy, created on first use. */
  async ensure(project: Project, task: Task): Promise<WorkspaceRow> {
    const known = this.ofTask(task.id);
    if (known) {
      if (!existsSync(known.path)) throw new GitProblem(tr`La copie de travail a disparu : ${known.path}. Retire-la dans la page Git, puis relance : une nouvelle copie sera créée.`);
      return known;
    }
    const repo = path.resolve(project.repositoryPath!);
    const turn = (this.turns.get(repo) ?? Promise.resolve()).catch(() => {}).then(() => this.create(project, task, repo));
    this.turns.set(repo, turn);
    return turn;
  }

  /** The copy of finished work, made again from its branch if the owner removed the folder. */
  async reopen(project: Project, task: Task): Promise<WorkspaceRow> {
    const old = this.latest(task.id);
    if (this.ofTask(task.id) || !old) return this.ensure(project, task);
    const repo = path.resolve(project.repositoryPath!);
    const turn = (this.turns.get(repo) ?? Promise.resolve()).catch(() => {}).then(() => this.create(project, task, repo, old));
    this.turns.set(repo, turn);
    return turn;
  }

  private async create(project: Project, task: Task, repo: string, old?: WorkspaceRow): Promise<WorkspaceRow> {
    const root = path.resolve(this.settings.get().values.worktreesPath ?? this.fallback);
    for (let dir = root; ; dir = path.dirname(dir)) {
      if (existsSync(path.join(dir, '.git'))) throw new GitProblem(tr`Le dossier des copies de travail (${root}) est dans un dépôt Git. Choisis-en un autre dans les réglages.`);
      if (dir === path.dirname(dir)) break;
    }
    if (inside(repo, root)) throw new GitProblem(tr('Le dossier des copies de travail est dans le dépôt du projet. Choisis-en un autre dans les réglages.'));
    const place = { repo };
    const { branch: baseBranch, commit } = old ? { branch: old.baseBranch, commit: old.baseCommit } : await this.base(project);
    const branches = new Set((await git(place, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/atlas/'])).split('\n'));
    const parent = path.join(root, `${slug(project.name).slice(0, 20) || 'projet'}-${project.id.slice(0, 8)}`);
    const name = `t-${task.number}${slug(task.title) && `-${slug(task.title)}`}`;
    let n = 1;
    const suffix = () => (n > 1 ? `-${n}` : '');
    while ((!old && branches.has(`atlas/${name}${suffix()}`)) || existsSync(path.join(parent, `T-${task.number}${suffix()}`))) n++;
    const branch = old?.branch ?? `atlas/${name}${suffix()}`;
    const target = path.join(parent, `T-${task.number}${suffix()}`);
    mkdirSync(parent, { recursive: true });
    await git(place, ['worktree', 'add', '-q', ...(old ? [target, branch] : ['-b', branch, target, commit])], { timeoutMs: 300_000 });
    const gitDir = (await git({ repo: target }, ['rev-parse', '--absolute-git-dir'])).trim();
    const id = randomUUID();
    this.db.sql
      .prepare('INSERT INTO workspaces (id, project_id, task_id, repository_path, path, git_dir, branch, base_branch, base_commit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, project.id, task.id, repo, target, gitDir, branch, baseBranch, commit, new Date().toISOString());
    return this.ofTask(task.id)!;
  }

  prepared(id: string) {
    this.db.sql.prepare('UPDATE workspaces SET prepared_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  }

  /** What changed outside the copies, except what the owner asked Atlas to do there. */
  unexpected(repo: string, before: RepositorySnapshot, after: RepositorySnapshot): string[] {
    const rows = this.db.sql.prepare("SELECT kind, branch, remote, from_commit, to_commit FROM integrations WHERE repository_path = ? AND status <> 'Failed' ORDER BY rowid").all(path.resolve(repo)) as Row[];
    const moves = rows.map((r) => ({ ref: r.kind === 'pull' ? `refs/remotes/${r.remote}/${r.branch}` : `refs/heads/${r.branch}`, from: r.from_commit as string | null, to: r.to_commit as string }));
    return unexpected(expected(before, after, moves), after);
  }

  async before(w: WorkspaceRow) {
    const [at, repository] = await Promise.all([head(placeOf(w)), snapshot(w.repositoryPath)]);
    return { head: at, repository };
  }

  /** Removes folder links from a copy, never what they lead to. Before anything that Git would do through them. */
  private async unlink(w: WorkspaceRow): Promise<string[]> {
    const links = await folderLinks(placeOf(w));
    for (const l of links) unlinkSync(path.join(w.path, l));
    return links.length ? [tr`La copie contenait ${links.length > 1 ? tr('des liens') : tr('un lien')} vers un autre dossier : ${links.slice(0, 5).join(', ')}. Atlas ${links.length > 1 ? tr('les a retirés, sans toucher aux dossiers visés') : tr('l’a retiré, sans toucher au dossier visé')}.`] : [];
  }

  /** After an attempt, once its program is gone: records the work in a commit and says what changed. */
  async inspect(w: WorkspaceRow, before: { head: string; repository: RepositorySnapshot }, message: string): Promise<Inspection> {
    const place = placeOf(w);
    const notices = await this.unlink(w);
    const [after, { branch, commit: tip, files: changes }] = await Promise.all([snapshot(w.repositoryPath), checkout(place)]);
    notices.push(...this.unexpected(w.repositoryPath, before.repository, after));
    if (branch !== w.branch) return { headAfter: null, files: [], commits: [], notices: [...notices, tr`La copie de travail n’est plus sur la branche ${w.branch}. Atlas n’a rien enregistré : vérifie-la.`] };
    // After a crash, the commit can be Atlas's own: its message names the attempt.
    const recorded = tip !== before.head && (await git(place, ['log', '-1', '--format=%P%n%B', tip!])).trim() === `${before.head}\n${message}`.trim();
    if (tip !== before.head && !recorded) notices.push(tr('L’agent a fait lui-même des commits, alors que c’est le rôle d’Atlas.'));
    if (changes.length && before.repository.config !== after.config) notices.push(tr('Atlas n’a pas enregistré les modifications, car les réglages Git du dépôt ont changé pendant l’exécution.'));
    else if (changes.length > MANY_FILES) notices.push(tr`${changes.length} fichiers ont changé : sans doute un dossier à ignorer (node_modules, dist…). Atlas ne les a pas enregistrés dans un commit.`);
    else if (changes.length) {
      await git(place, ['add', '-A'], { timeoutMs: 120_000 });
      await git(place, ['commit', '-q', '--no-verify', '-F', '-'], { input: message, config: ['user.name=Atlas', 'user.email=atlas@localhost'], timeoutMs: 120_000 });
    }
    const headAfter = await head(place);
    const [files, sinceStart, commits] = await Promise.all([changedBetween(place, w.baseCommit, headAfter), before.head === w.baseCommit ? null : changedBetween(place, before.head, headAfter), commitsBetween(place, before.head, headAfter)]);
    const own = sinceStart ?? files;
    this.db.sql.prepare('UPDATE workspaces SET files = ? WHERE id = ?').run(JSON.stringify(files.slice(0, MANY_FILES)), w.id);
    return { headAfter, files: own.slice(0, MANY_FILES), commits, notices };
  }

  /** A Git command cut by a crash leaves its locks, and Git then refuses to touch the copy. Only after a restart, once the agent is gone. */
  async unlock(w: WorkspaceRow) {
    const locks = [path.join(w.gitDir, 'index.lock'), path.join(w.gitDir, 'HEAD.lock'), path.join(w.gitDir, '../../refs/heads', `${w.branch}.lock`)];
    // A Git command that outlived Atlas ends by itself.
    for (let i = 0; i < 100 && locks.some((l) => existsSync(l)); i++) await sleep(100);
    for (const lock of locks) rmSync(lock, { force: true });
  }

  /** The owner went back to older data: the branch can hold later work that Atlas no longer knows. It gets a name before the branch moves. */
  private async keepNewer(w: WorkspaceRow, commit: string) {
    if (!this.db.sql.prepare("SELECT 1 FROM audit_events e JOIN workspaces w ON w.created_at < e.at WHERE e.action = 'data.restored' AND w.id = ? LIMIT 1").get(w.id)) return;
    const place = placeOf(w);
    const tip = (await git(place, ['rev-parse', '--verify', '--quiet', `refs/heads/${w.branch}`], { accept: [1] })).trim();
    if (tip && !(await contains(place, commit, tip))) await git(place, ['update-ref', `refs/heads/${w.branch}-recent-${tip.slice(0, 8)}`, tip]);
  }

  /** Back to a commit of the task's own branch, whatever an unfinished merge left. Files that Git ignores stay. */
  async restore(w: WorkspaceRow, commit: string) {
    const place = placeOf(w);
    await git(place, ['symbolic-ref', 'HEAD', `refs/heads/${w.branch}`]);
    await this.unlink(w);
    await this.keepNewer(w, commit);
    await git(place, ['reset', '-q', '--hard', commit], { timeoutMs: 120_000 });
    await git(place, ['clean', '-fdq'], { timeoutMs: 120_000 });
  }

  /** Records two joined pieces of work, or says why it cannot. The caller puts the copy back then. */
  async joined(w: WorkspaceRow, o: { ours: string; theirs: string; before: RepositorySnapshot | null; known: number; message: string }): Promise<Inspection> {
    const place = placeOf(w);
    const links = await this.unlink(w);
    const [after, { branch, commit: tip, files: changes }] = await Promise.all([snapshot(w.repositoryPath), checkout(place)]);
    const notices = [...links, ...(o.before ? this.unexpected(w.repositoryPath, o.before, after) : [])];
    if (branch !== w.branch) throw new GitProblem(tr`La copie de travail n’est plus sur la branche ${w.branch}.`);
    if (o.before && o.before.config !== after.config) throw new GitProblem(tr`${tr(SETTINGS_CHANGED)} Atlas n’a pas enregistré cette solution.`);
    if (changes.length > o.known + MANY_FILES) throw new GitProblem(tr`${changes.length - o.known} fichiers de trop ont changé : sans doute un dossier à ignorer (node_modules, dist…).`);
    if (tip !== o.ours && o.before) notices.push(tr('L’agent a fait lui-même des commits, alors que c’est le rôle d’Atlas.'));
    // Also when no file differs: keeping one side everywhere is a solution to record.
    if (merging(w.gitDir) || changes.length) {
      await git(place, ['add', '-A'], { timeoutMs: 120_000 });
      await git(place, ['commit', '-q', '--no-verify', '--allow-empty', '-F', '-'], { input: o.message, config: ['user.name=Atlas', 'user.email=atlas@localhost'], timeoutMs: 120_000 });
    }
    const headAfter = await head(place);
    if (!(await contains(place, headAfter, o.ours)) || !(await contains(place, headAfter, o.theirs))) throw new GitProblem(tr('Le résultat ne contient pas les deux travaux : la réunion a été annulée en route.'));
    const [files, commits] = await Promise.all([changedBetween(place, o.theirs, headAfter), commitsBetween(place, o.theirs, headAfter)]);
    return { headAfter, files: files.slice(0, MANY_FILES), commits: commits.filter((c) => c.hash === headAfter), notices };
  }

  /** Inside a transaction. From now on, the task's own changes are read against what it was joined with. */
  rebased(w: WorkspaceRow, theirs: string, branch: string | null, files: FileChange[]) {
    this.db.sql.prepare('UPDATE workspaces SET base_commit = ?, base_branch = coalesce(?, base_branch), files = ? WHERE id = ?').run(theirs, branch, JSON.stringify(files), w.id);
  }

  async list(projectId?: string): Promise<Workspace[]> {
    const rows = this.db.sql
      .prepare(
        `SELECT w.*, t.number, t.title, t.status, p.name AS project_name, EXISTS (SELECT 1 FROM executions e WHERE e.task_id = w.task_id AND e.ended_at IS NULL) AS busy
         FROM workspaces w JOIN tasks t ON t.id = w.task_id JOIN projects p ON p.id = w.project_id WHERE w.removed_at IS NULL AND (?1 IS NULL OR w.project_id = ?1) ORDER BY w.rowid DESC LIMIT 100`,
      )
      .all(projectId ?? null) as Row[];
    const found: Workspace[] = [];
    // A few at a time: each one starts several Git processes.
    for (let i = 0; i < rows.length; i += 3) found.push(...(await Promise.all(rows.slice(i, i + 3).map((r) => this.describe(r)))));
    const active = found.filter((w) => !w.merged && w.taskStatus !== 'Cancelled');
    const paths = (w: Workspace) => new Set([...w.files, ...w.uncommitted].map((f) => f.path));
    for (const w of active) {
      const mine = paths(w);
      const repo = rows.find((r) => r.id === w.id)!.repository_path;
      w.overlaps = active
        .filter((o) => o.id !== w.id && rows.find((r) => r.id === o.id)!.repository_path === repo)
        .map((o) => ({ taskNumber: o.taskNumber, files: [...paths(o)].filter((f) => mine.has(f)) }))
        .filter((o) => o.files.length);
    }
    return found;
  }

  private async describe(r: Row): Promise<Workspace> {
    const w = toRow(r);
    const base: Workspace = {
      id: w.id, projectId: r.project_id as string, projectName: r.project_name as string, taskId: w.taskId, taskNumber: r.number as number, taskTitle: r.title as string, taskStatus: r.status as TaskStatus,
      path: w.path, exists: existsSync(w.path), branch: w.branch, baseBranch: w.baseBranch, baseCommit: w.baseCommit, files: w.files, commits: [], uncommitted: [], merged: false, carries: [], overlaps: [], problem: null, busy: r.busy === 1, createdAt: r.created_at as string,
    };
    if (!base.exists) return { ...base, problem: tr('Le dossier a disparu du disque.') };
    try {
      const place = placeOf(w);
      const { commit, files: uncommitted } = await checkout(place);
      const tip = commit ?? w.baseCommit;
      const [commits, files] = await Promise.all([commitsBetween(place, w.baseCommit, tip), changedBetween(place, w.baseCommit, tip)]);
      const merged = tip !== w.baseCommit && (await contains({ repo: w.repositoryPath }, 'HEAD', tip));
      const carries = merged || !commits.length ? [] : await this.combined.carried(base.projectId, w.repositoryPath, tip, w.taskId);
      return { ...base, commits, uncommitted, files, merged, carries };
    } catch (error) {
      return { ...base, problem: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Puts the copy back to its last commit. Files that Git ignores stay. Only on request, for the files the owner was shown. */
  async clean(id: string, seen: string[]): Promise<void> {
    const row = this.kept(id);
    const w = toRow(row);
    this.refuseIfBusy(w.taskId);
    try {
      const { files, branch } = await checkout(placeOf(w));
      if (branch !== w.branch) throw new ConflictException(tr`La copie de travail n’est plus sur la branche ${w.branch}.`);
      const known = new Set(seen);
      if (!files.length || files.some((f) => !known.has(f.path))) throw new ConflictException(tr('Les modifications ont changé depuis l’affichage. Recharge la page.'));
      this.refuseIfBusy(w.taskId);
      await this.unlink(w);
      await git(placeOf(w), ['reset', '-q', '--hard']);
      await git(placeOf(w), ['clean', '-fdq']);
      this.audit.record({ action: 'workspace.cleaned', objectType: 'workspace', objectId: id, objectLabel: w.branch, projectId: row.project_id as string, before: { files: files.map((f) => f.path).slice(0, 100) }, after: null }, new Date().toISOString());
    } catch (error) {
      throw error instanceof GitProblem ? new ConflictException(error.message) : error;
    }
  }

  private kept(id: string): Row {
    const row = this.db.sql.prepare('SELECT * FROM workspaces WHERE id = ? AND removed_at IS NULL').get(id) as Row | undefined;
    if (!row) throw new NotFoundException(tr("Cette copie de travail n'existe pas."));
    return row;
  }
  private refuseIfBusy(taskId: string) {
    if (this.db.sql.prepare('SELECT 1 FROM executions WHERE task_id = ? AND ended_at IS NULL').get(taskId)) throw new ConflictException(tr('Un agent utilise cette copie de travail. Arrête-le d’abord.'));
    if (this.db.sql.prepare('SELECT 1 FROM check_runs WHERE task_id = ? AND ended_at IS NULL').get(taskId)) throw new ConflictException(tr('Des vérifications utilisent cette copie de travail. Arrête-les d’abord.'));
  }

  /** Removes the folder. The branch and its commits stay in the repository. */
  async remove(id: string): Promise<void> {
    const row = this.kept(id);
    const w = toRow(row);
    this.refuseIfBusy(w.taskId);
    if (existsSync(w.path)) {
      try {
        // Without --force, Git itself refuses when something is not committed.
        if ((await checkout(placeOf(w))).files.length) throw new ConflictException(tr('Cette copie contient des modifications non enregistrées. Enregistre-les dans un commit ou annule-les d’abord.'));
        await git({ repo: w.repositoryPath }, ['worktree', 'remove', w.path], { timeoutMs: 120_000 });
      } catch (error) {
        throw error instanceof GitProblem ? new ConflictException(error.message) : error;
      }
    } else await git({ repo: w.repositoryPath }, ['worktree', 'remove', w.path]).catch(() => {});
    this.db.transaction(() => {
      const now = new Date().toISOString();
      this.db.sql.prepare('UPDATE workspaces SET removed_at = ? WHERE id = ?').run(now, id);
      this.audit.record({ action: 'workspace.removed', objectType: 'workspace', objectId: id, objectLabel: w.branch, projectId: row.project_id as string, before: { path: w.path }, after: null }, now);
    });
  }
}

const cleanSchema = z.strictObject({ files: z.array(z.string()).min(1).max(100_000) });

@Controller('api/workspaces')
export class WorkspacesController {
  constructor(@Inject(Workspaces) private readonly workspaces: Workspaces) {}
  @Get()
  list(@Query('projectId', new ParseUUIDPipe({ optional: true })) projectId?: string) {
    return this.workspaces.list(projectId);
  }
  @Post(':id/clean')
  @HttpCode(200)
  async clean(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cleanSchema)) b: z.output<typeof cleanSchema>) {
    await this.workspaces.clean(id, b.files);
    return { cleaned: true };
  }
  @Post(':id/remove')
  @HttpCode(200)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    await this.workspaces.remove(id);
    return { removed: true };
  }
}
