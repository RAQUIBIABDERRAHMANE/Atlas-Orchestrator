import { Inject, Injectable } from '@nestjs/common';
import { type CombinedWork, type Conflict, type Project, type Task, tr } from '@atlas/shared';
import { Audit } from './audit.js';
import { Database } from './database.js';
import { checkout, contains, contradiction, git, GitProblem, join, type Place } from './git.js';

type Row = Record<string, string | number | null>;
interface Branch {
  repo: string;
  branch: string;
  baseBranch: string | null;
  head: string;
}
export type Piece = CombinedWork & { createdAt: string };

const NOTHING = '0'.repeat(40);
const few = (files: string[]) => `${files.slice(0, 5).join(', ')}${files.length > 5 ? tr` et ${files.length - 5} autres` : ''}`;

/** Who a piece of work disagrees with, in plain words. */
export const sidesOf = (c: Pick<Conflict, 'others' | 'owner'>) => [...c.others.map((n) => `T-${n}`), ...(c.owner ? [tr('tes propres commits')] : [])].join(', ') || tr('un autre travail déjà réuni');
const refusedFor = (tasks: string[]) => tr`Ce travail est construit sur ${tasks.join(', ')}, que tu as refusé.`;

/**
 * One branch per project where Atlas gathers finished work, so that the next tasks continue from it.
 * It is made of the owner's branch and the rows of `combined_work`, and can always be rebuilt from them. The owner's own branch is never touched.
 */
@Injectable()
export class Combined {
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
  ) {}

  of(projectId: string): (Branch & { updatedAt: string }) | null {
    const r = this.db.sql.prepare('SELECT * FROM combined_branches WHERE project_id = ?').get(projectId) as Row | undefined;
    return r ? { repo: r.repository_path as string, branch: r.branch as string, baseBranch: r.base_branch as string | null, head: r.head as string, updatedAt: r.updated_at as string } : null;
  }

  pieces(projectId: string): Piece[] {
    return (this.db.sql.prepare('SELECT c.*, t.number FROM combined_work c JOIN tasks t ON t.id = c.task_id WHERE c.project_id = ? AND c.removed_at IS NULL ORDER BY c.seq').all(projectId) as Row[]).map((r) => ({
      taskId: r.task_id as string, taskNumber: r.number as number, commit: r.commit_hash as string, problem: r.problem as string | null, conflict: r.conflict ? (JSON.parse(r.conflict as string) as Conflict) : null, createdAt: r.created_at as string,
    }));
  }

  /** Tasks the owner has not accepted whose work is part of `commit`, and not yet in their own branch. */
  async carried(projectId: string, repo: string, commit: string, except: string): Promise<number[]> {
    const rows = this.db.sql.prepare("SELECT DISTINCT c.commit_hash, t.number FROM combined_work c JOIN tasks t ON t.id = c.task_id WHERE c.project_id = ? AND c.task_id <> ? AND t.status <> 'Done' ORDER BY t.number").all(projectId, except) as Row[];
    const found = new Set<number>();
    for (const r of rows) {
      const hash = r.commit_hash as string;
      if (!found.has(r.number as number) && (await contains({ repo }, commit, hash)) && !(await contains({ repo }, 'HEAD', hash))) found.add(r.number as number);
    }
    return [...found];
  }

  /** Where the next task starts, with the owner's latest commits. Null when nothing was combined yet. */
  start(project: Project): Promise<{ branch: string; commit: string } | null> {
    return this.inTurn(project, async () => {
      const b = await this.follow(project);
      return b && { branch: b.branch, commit: b.head };
    });
  }

  /** Adds the work of a task, or says why it cannot go with the rest. */
  add(project: Project, task: Task, commit: string): Promise<string | null> {
    return this.inTurn(project, async () => {
      const b = (await this.follow(project)) ?? (await this.create(project));
      const place = { repo: b.repo };
      const refused = await this.refusedIn(project.id, b, commit);
      let problem: string | null = null;
      let conflict: Conflict | null = null;
      if (refused.length) problem = refusedFor(refused);
      else {
        const joined = await join(place, b.head, commit, tr`T-${task.number} : ${task.title}\n\nRéuni par Atlas.\n`);
        if ('conflicts' in joined) [problem, conflict] = await this.explain(project.id, task.id, commit, joined.conflicts, place);
        else await this.point(project.id, b, joined.commit);
      }
      const now = new Date().toISOString();
      this.db.transaction(() => {
        this.db.sql.prepare('UPDATE combined_work SET removed_at = ? WHERE task_id = ? AND removed_at IS NULL').run(now, task.id);
        this.db.sql.prepare('INSERT INTO combined_work (project_id, task_id, commit_hash, problem, conflict, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(project.id, task.id, commit, problem, conflict && JSON.stringify(conflict), now);
        if (!problem) this.record('work.combined', project, task, { commit, branch: b.branch });
      });
      return problem;
    });
  }

  /** Finished tasks that changed the same files, and whether the owner's own branch disagrees too. */
  async against(projectId: string, taskId: string, commit: string, files: string[], place: Place): Promise<Conflict> {
    const b = this.of(projectId);
    const copy = this.db.sql.prepare('SELECT files FROM workspaces WHERE task_id = ? ORDER BY rowid DESC LIMIT 1');
    const others: number[] = [];
    for (const p of this.pieces(projectId)) {
      if (p.taskId === taskId || p.problem || (await contains(place, commit, p.commit))) continue;
      const changed = new Set((JSON.parse((copy.get(p.taskId)?.files as string | undefined) ?? '[]') as { path: string }[]).map((f) => f.path));
      if (files.some((f) => changed.has(f))) others.push(p.taskNumber);
    }
    const owner = (await contradiction(place, b ? await this.base(b) : 'HEAD', commit)).length > 0;
    return { files, others: others.toSorted((x, y) => x - y), owner };
  }
  private async explain(projectId: string, taskId: string, commit: string, files: string[], place: Place): Promise<[string, Conflict]> {
    const conflict = await this.against(projectId, taskId, commit, files, place);
    return [tr`Il contredit ${sidesOf(conflict)}, dans : ${few(files)}.`, conflict];
  }

  /** Takes out refused work and what was built on it. Returns the numbers of the tasks built on it. */
  drop(project: Project, task: Task): Promise<string[]> {
    return this.inTurn(project, async () => {
      const now = new Date().toISOString();
      this.db.transaction(() => {
        this.db.sql.prepare('UPDATE combined_work SET refused = 1, removed_at = coalesce(removed_at, ?) WHERE task_id = ?').run(now, task.id);
        this.record('work.removed', project, task, null);
      });
      const b = this.of(project.id);
      if (!b) return [];
      await this.rebuild(project, b, b.branch);
      const built: string[] = [];
      const copies = this.db.sql.prepare("SELECT w.branch, t.number FROM workspaces w JOIN tasks t ON t.id = w.task_id WHERE w.project_id = ? AND w.task_id <> ? AND w.removed_at IS NULL AND t.status <> 'Cancelled' ORDER BY t.number").all(project.id, task.id) as Row[];
      for (const w of copies) if ((await this.refusedIn(project.id, b, `refs/heads/${w.branch}`)).length) built.push(`T-${w.number}`);
      return built;
    });
  }

  /** One change at a time to what a project gathers. */
  inTurn<T>(project: Project, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(project.id) ?? Promise.resolve()).catch(() => {}).then(work);
    this.turns.set(project.id, turn);
    return turn;
  }

  private record(action: 'work.combined' | 'work.removed', project: Project, task: Task, after: Record<string, unknown> | null) {
    this.audit.record({ actor: 'atlas', action, objectType: 'task', objectId: task.id, objectLabel: `T-${task.number} ${task.title}`, projectId: project.id, before: null, after }, new Date().toISOString());
  }

  private resolve = async (repo: string, ref: string) => (await git({ repo }, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { accept: [1] })).trim() || null;

  private async base(b: Pick<Branch, 'repo' | 'baseBranch'>): Promise<string> {
    const tip = await this.resolve(b.repo, b.baseBranch ? `refs/heads/${b.baseBranch}` : 'HEAD');
    if (!tip) throw new GitProblem(tr`La branche ${b.baseBranch ?? 'HEAD'} n’existe plus dans le dépôt.`);
    return tip;
  }

  private async create(project: Project): Promise<Branch> {
    const repo = project.repositoryPath!;
    const { branch: baseBranch, commit } = await checkout({ repo }, 'normal');
    if (!commit) throw new GitProblem(tr('Ce dépôt n’a encore aucun commit. Fais-en un premier, puis relance.'));
    const b = { repo, branch: await this.free(repo), baseBranch, head: commit };
    this.db.sql.prepare('INSERT INTO combined_branches (project_id, repository_path, branch, base_branch, head, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(project.id, repo, b.branch, baseBranch, commit, new Date().toISOString());
    await git({ repo }, ['update-ref', `refs/heads/${b.branch}`, commit, NOTHING]);
    return b;
  }

  private async free(repo: string): Promise<string> {
    for (let n = 1; ; n++) {
      const name = `atlas/ensemble${n > 1 ? `-${n}` : ''}`;
      const taken = this.db.sql.prepare('SELECT 1 FROM combined_branches WHERE repository_path = ? AND branch = ?').get(repo, name);
      if (!taken && !(await this.resolve(repo, `refs/heads/${name}`))) return name;
    }
  }

  /** The branch as Atlas left it, with the owner's latest commits. */
  private async follow(project: Project): Promise<Branch | null> {
    let b: Branch | null = this.of(project.id);
    if (!b) return null;
    if (b.repo !== project.repositoryPath) {
      // Another repository: nothing of the old one applies.
      this.db.transaction(() => {
        this.db.sql.prepare('UPDATE combined_work SET removed_at = ? WHERE project_id = ? AND removed_at IS NULL').run(new Date().toISOString(), project.id);
        this.db.sql.prepare('DELETE FROM combined_branches WHERE project_id = ?').run(project.id);
      });
      return null;
    }
    const place = { repo: b.repo };
    const ref = `refs/heads/${b.branch}`;
    const tip = await this.resolve(b.repo, ref);
    if (tip !== b.head) {
      // Atlas stopped between its own record and Git, or someone else moved the branch. Their commits stay where they are.
      if ((!tip || (await contains(place, b.head, tip))) && (await this.resolve(b.repo, b.head))) await git(place, ['update-ref', ref, b.head, tip ?? NOTHING]);
      else b = await this.rebuild(project, b, await this.free(b.repo));
    }
    const base = await this.base(b);
    if (await contains(place, b.head, base)) return b;
    const joined = await join(place, b.head, base, tr`Dernier état de ${b.baseBranch ?? tr('la version de départ')}\n\nRéuni par Atlas.\n`);
    // The owner's commits come first: only the tasks that disagree with them are set apart.
    if ('conflicts' in joined) return this.rebuild(project, b, b.branch);
    return this.point(project.id, b, joined.commit);
  }

  private async rebuild(project: Project, b: Branch, name: string): Promise<Branch> {
    const place = { repo: b.repo };
    const now = new Date().toISOString();
    let head = await this.base(b);
    for (const piece of this.pieces(project.id)) {
      if (piece.problem) continue;
      const refused = await this.refusedIn(project.id, b, piece.commit);
      const joined = refused.length ? null : await join(place, head, piece.commit, tr`T-${piece.taskNumber}\n\nRéuni par Atlas.\n`);
      if (joined && 'commit' in joined) head = joined.commit;
      else {
        const [problem, conflict] = joined ? await this.explain(project.id, piece.taskId, piece.commit, joined.conflicts, place) : [refusedFor(refused), null];
        this.db.sql.prepare('UPDATE combined_work SET problem = ?, conflict = ?, created_at = ? WHERE task_id = ? AND removed_at IS NULL').run(problem, conflict && JSON.stringify(conflict), now, piece.taskId);
      }
    }
    return this.point(project.id, { ...b, branch: name }, head);
  }

  /** Written in the database first: after a crash, `follow` brings Git to the same place. */
  private async point(projectId: string, b: Branch, head: string): Promise<Branch> {
    const place = { repo: b.repo };
    const ref = `refs/heads/${b.branch}`;
    const [tip = '', open = ''] = (await git(place, ['for-each-ref', '--format=%(objectname)%00%(worktreepath)', ref])).trim().split('\0');
    if (tip === head && this.of(projectId)?.branch === b.branch && this.of(projectId)?.head === head) return { ...b, head };
    if (open) throw new GitProblem(tr`La branche ${b.branch} est ouverte dans ${open}. Reviens sur ta branche habituelle pour qu’Atlas puisse la mettre à jour.`);
    this.db.sql.prepare('UPDATE combined_branches SET branch = ?, head = ?, updated_at = ? WHERE project_id = ?').run(b.branch, head, new Date().toISOString(), projectId);
    await git(place, ['update-ref', ref, head, tip || NOTHING]);
    return { ...b, head };
  }

  /** Refused tasks whose work is part of `commit`, unless the owner took it into their own branch. */
  private async refusedIn(projectId: string, b: Branch, commit: string): Promise<string[]> {
    const rows = this.db.sql.prepare('SELECT DISTINCT c.commit_hash, t.number FROM combined_work c JOIN tasks t ON t.id = c.task_id WHERE c.project_id = ? AND c.refused = 1 ORDER BY t.number').all(projectId) as Row[];
    if (!rows.length) return [];
    const base = await this.base(b);
    const found = new Set<string>();
    for (const r of rows) {
      const hash = r.commit_hash as string;
      if ((await contains({ repo: b.repo }, commit, hash)) && !(await contains({ repo: b.repo }, base, hash))) found.add(`T-${r.number}`);
    }
    return [...found];
  }
}
