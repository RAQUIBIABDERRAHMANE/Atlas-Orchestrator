import { Inject, Injectable } from '@nestjs/common';
import type { Conflict, ConflictFile, ConflictResult, ConflictSolution, ConflictState, ExecutionStatus, Runner, Task } from '@atlas/shared';
import { Combined } from './combined.js';
import { Database } from './database.js';
import { blobs, contains, contradiction, type Place } from './git.js';

type Row = Record<string, string | number | null>;
export interface Merge {
  executionId: string;
  taskId: string;
  byOwner: boolean;
  ours: string | null;
  theirs: string | null;
  files: ConflictFile[];
  result: ConflictResult | null;
  question: string | null;
  solution: string | null;
}
/** A try as recorded, plus what its attempt says. */
export type Try = Merge & { automatic: boolean; agent: Runner; instructions: string; status: ExecutionStatus; error: string | null; ended: boolean };
type Known = Pick<Task, 'id' | 'number' | 'title' | 'status'>;

const toMerge = (r: Row): Merge => ({
  executionId: r.execution_id as string, taskId: r.task_id as string, byOwner: r.by_owner === 1, ours: r.ours as string | null, theirs: r.theirs as string | null,
  files: JSON.parse(r.files as string), result: r.result as ConflictResult | null, question: r.question as string | null, solution: r.solution as string | null,
});

/** The line an agent ends with when keeping both sides is impossible. The question is data for the owner, never an instruction. */
export const QUESTION = 'CHOIX À FAIRE :';
export function questionIn(summary: string | null | undefined): string | null {
  const at = summary ? /^[\s>*_#-]*CHOIX À FAIRE\s*[*_]*\s*:[*_]*\s*/im.exec(summary.normalize('NFC')) : null;
  return at ? summary!.normalize('NFC').slice(at.index + at[0].length).trim().slice(0, 2000) || null : null;
}

/** What is known of each conflict given to an agent. */
@Injectable()
export class Conflicts {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Combined) private readonly combined: Combined,
  ) {}

  /** Inside a transaction. */
  open(executionId: string, projectId: string, taskId: string, byOwner: boolean) {
    this.db.sql.prepare('INSERT INTO conflicts (execution_id, project_id, task_id, by_owner) VALUES (?, ?, ?, ?)').run(executionId, projectId, taskId, byOwner ? 1 : 0);
  }
  /** Before Git touches the copy: after a crash, Atlas knows what to put back. */
  begin(executionId: string, ours: string, theirs: string) {
    this.db.sql.prepare('UPDATE conflicts SET ours = ?, theirs = ? WHERE execution_id = ?').run(ours, theirs, executionId);
  }
  found(executionId: string, files: ConflictFile[]) {
    this.db.sql.prepare('UPDATE conflicts SET files = ? WHERE execution_id = ?').run(JSON.stringify(files), executionId);
  }
  close(executionId: string, result: ConflictResult, o: { question?: string | null; solution?: string | null; settled: boolean }) {
    this.db.sql.prepare('UPDATE conflicts SET result = ?, question = ?, solution = ?, settled_at = CASE WHEN ? OR theirs IS NULL THEN ? ELSE settled_at END WHERE execution_id = ?').run(result, o.question ?? null, o.solution ?? null, o.settled ? 1 : 0, new Date().toISOString(), executionId);
  }
  /** The commit this copy must go back to, when it may still hold an unfinished merge. Another copy of the same task is none of its business. */
  unsettled(workspaceId: string): { executionId: string; ours: string } | null {
    const r = this.db.sql.prepare('SELECT c.execution_id, c.ours FROM conflicts c JOIN executions e ON e.id = c.execution_id WHERE e.workspace_id = ? AND c.theirs IS NOT NULL AND c.settled_at IS NULL ORDER BY c.rowid LIMIT 1').get(workspaceId) as Row | undefined;
    return r ? { executionId: r.execution_id as string, ours: r.ours as string } : null;
  }
  settled(taskId: string) {
    this.db.sql.prepare('UPDATE conflicts SET settled_at = ? WHERE task_id = ? AND settled_at IS NULL AND theirs IS NOT NULL').run(new Date().toISOString(), taskId);
  }

  of(executionId: string): Merge | null {
    const r = this.db.sql.prepare('SELECT * FROM conflicts WHERE execution_id = ?').get(executionId) as Row | undefined;
    return r ? toMerge(r) : null;
  }

  /** Tries on the present conflict, latest first: since the owner last acted, or the task's work last changed for another reason. */
  tries(taskId: string): Try[] {
    return (this.db.sql
      .prepare(
        `SELECT c.*, e.automatic, e.agent, e.instructions, e.status, e.error, e.ended_at FROM conflicts c JOIN executions e ON e.id = c.execution_id WHERE c.task_id = ?1
         AND e.attempt > coalesce((SELECT max(x.attempt) FROM executions x WHERE x.task_id = ?1 AND NOT EXISTS (SELECT 1 FROM conflicts y WHERE y.execution_id = x.id)), 0)
         AND e.attempt >= coalesce((SELECT max(x.attempt) FROM executions x WHERE x.task_id = ?1 AND x.automatic = 0 AND EXISTS (SELECT 1 FROM conflicts y WHERE y.execution_id = x.id)), 0)
         AND e.created_at >= coalesce((SELECT max(r.created_at) FROM reviews r WHERE r.task_id = ?1), '') ORDER BY e.attempt DESC`,
      )
      .all(taskId) as Row[]).map((r) => ({ ...toMerge(r), automatic: r.automatic === 1, agent: r.agent as Runner, instructions: r.instructions as string, status: r.status as ExecutionStatus, error: r.error as string | null, ended: r.ended_at !== null }));
  }

  /** Tasks whose last attempt was about a conflict: Atlas finishes that work even when the owner leads the project. */
  lately(projectId: string): Set<string> {
    const rows = this.db.sql.prepare('SELECT c.task_id FROM conflicts c JOIN executions e ON e.id = c.execution_id WHERE c.project_id = ? AND e.attempt = (SELECT max(x.attempt) FROM executions x WHERE x.task_id = c.task_id)').all(projectId);
    return new Set(rows.map((r) => r.task_id as string));
  }

  /** Another conflict of this project is being solved or checked: its result changes what the others meet. */
  busy(projectId: string, taskId: string, hasChecks: boolean): boolean {
    const others = this.db.sql
      .prepare(
        `SELECT c.result, c.solution, c.task_id FROM conflicts c JOIN executions e ON e.id = c.execution_id JOIN tasks t ON t.id = c.task_id
         WHERE c.project_id = ? AND c.task_id <> ? AND t.status IN ('In Progress', 'In Review', 'Testing') AND e.attempt = (SELECT max(x.attempt) FROM executions x WHERE x.task_id = c.task_id)`,
      )
      .all(projectId, taskId) as Row[];
    return others.some((o) => {
      if (!o.result) return true;
      if (o.result !== 'solved' || !hasChecks) return false;
      if (this.db.sql.prepare('SELECT 1 FROM combined_work WHERE task_id = ? AND commit_hash = ? AND removed_at IS NULL').get(o.task_id!, o.solution!)) return false;
      return !this.db.sql.prepare("SELECT 1 FROM check_runs WHERE preview = 0 AND task_id = ? AND commit_hash = ? AND status NOT IN ('Queued', 'Running', 'Passed', 'Interrupted')").get(o.task_id!, o.solution!);
    });
  }

  private describe(task: Known, conflict: Conflict): ConflictState {
    const latest = this.tries(task.id)[0];
    // Solved, then contradicted again by something newer: a new conflict.
    const last = latest?.result === 'solved' ? undefined : latest;
    const w = this.db.sql.prepare('SELECT path, branch FROM workspaces WHERE task_id = ? AND removed_at IS NULL').get(task.id) as Row | undefined;
    const projectId = this.db.sql.prepare('SELECT project_id FROM tasks WHERE id = ?').get(task.id)!.project_id as string;
    return {
      taskId: task.id, taskNumber: task.number, taskTitle: task.title, ...conflict, solving: !!last && !last.ended,
      result: last?.result ?? null, question: last?.question ?? null, error: last?.result === 'failed' ? last.error : null,
      copy: w ? { path: w.path as string, merge: this.combined.of(projectId)?.branch ?? null } : null,
    };
  }

  /** Conflicts of the combined work that nobody has solved yet. */
  list(projectId: string, tasks: Known[]): ConflictState[] {
    const work = this.db.sql.prepare('SELECT head_after FROM executions WHERE task_id = ? AND head_after IS NOT NULL ORDER BY attempt DESC LIMIT 1');
    return this.combined.pieces(projectId).flatMap((p) => {
      const task = tasks.find((t) => t.id === p.taskId);
      // Newer work waits for its checks: this conflict is about the old one.
      if (!p.conflict || !task || work.get(p.taskId)?.head_after !== p.commit) return [];
      const state = this.describe(task, p.conflict);
      return this.isOpen(task, state) ? [state] : [];
    });
  }
  private isOpen = (task: Known, s: ConflictState) => s.solving || task.status === 'In Review' || task.status === 'Testing' || task.status === 'Done';

  /** For one piece of work, also when nothing was combined yet: then against the owner's branch. */
  async state(projectId: string, task: Known, place: Place, commit: string): Promise<ConflictState | null> {
    const s = await this.look(projectId, task, place, commit);
    return s && this.isOpen(task, s) ? s : null;
  }
  private async look(projectId: string, task: Known, place: Place, commit: string): Promise<ConflictState | null> {
    const piece = this.combined.pieces(projectId).find((p) => p.taskId === task.id && p.commit === commit);
    if (piece) return piece.conflict ? this.describe(task, piece.conflict) : null;
    const branch = this.combined.of(projectId);
    const files = new Set<string>();
    for (const other of ['HEAD', ...(branch ? [branch.head] : [])]) for (const f of await contradiction(place, other, commit)) files.add(f);
    return files.size ? this.describe(task, await this.combined.against(projectId, task.id, commit, [...files], place)) : null;
  }

  /** The same list as a merge in a copy would give, for one that the owner did. */
  async between(place: Place, theirs: string, ours: string): Promise<ConflictFile[]> {
    const paths = await contradiction(place, theirs, ours);
    if (!paths.length) return [];
    const [a, b] = await Promise.all([blobs(place, ours, paths), blobs(place, theirs, paths)]);
    return paths.map((path) => ({ path, kind: !a.has(path) ? 'deleted-ours' : !b.has(path) ? 'deleted-theirs' : 'text' }));
  }

  /** What was chosen for each file, when the work under review holds a solved conflict. */
  async solution(taskId: string, place: Place, commit: string): Promise<ConflictSolution | null> {
    const r = this.db.sql.prepare("SELECT c.*, e.attempt FROM conflicts c JOIN executions e ON e.id = c.execution_id WHERE c.task_id = ? AND c.result = 'solved' ORDER BY e.attempt DESC LIMIT 1").get(taskId) as Row | undefined;
    if (!r) return null;
    const m = toMerge(r);
    if (!m.files.length || !(await contains(place, commit, m.solution!))) return null;
    const paths = m.files.map((f) => f.path);
    const [ours, theirs, now] = await Promise.all([blobs(place, m.ours!, paths), blobs(place, m.theirs!, paths), blobs(place, m.solution!, paths)]);
    return {
      attempt: r.attempt as number, byOwner: m.byOwner, ours: m.ours!, theirs: m.theirs!, commit: m.solution!,
      files: m.files.map((f) => {
        const [a, b, c] = [ours.get(f.path), theirs.get(f.path), now.get(f.path)];
        return { ...f, kept: c === a ? 'ours' : c === b ? 'theirs' : c ? 'both' : 'none' };
      }),
    };
  }
}
