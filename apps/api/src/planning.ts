import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { answerTaskSchema, type ApiError, approveTasksSchema, type AuditAction, type AuditEvent, createEpicSchema, createMilestoneSchema, createTaskSchema, discardPlanSchema, type Epic, isActive, isDefinitionOpen, isOwnerAnswer, later, type Milestone, moveTaskSchema, ownerMoves, type Plan, type ProjectCheck, projectCheckSchema, type ProposedChecks, proposePlanSchema, shiftSchema, type Task, type TaskStatus, type TaskTransition, tr, updateEpicSchema, updateMilestoneSchema, updateTaskSchema } from '@atlas/shared';
import { z } from 'zod';
import { Audit, changes } from './audit.js';
import { sha256 } from './context.js';
import { Database } from './database.js';
import { ZodPipe } from './http.js';
import { Projects } from './projects.js';
import { Runs } from './runs.js';

type Row = Record<string, string | number | null>;
type Actor = AuditEvent['actor'];
type TaskInput = z.output<typeof createTaskSchema>;
type Origin = { runId: string; agentReason?: string } | null;

const STALE = later('Cet élément a été modifié entre-temps. Recharge la page pour voir la dernière version.');
const invalid = (field: string, message: string) => new BadRequestException({ message, fields: { [field]: message } } satisfies ApiError);
const name = (t: Pick<Task, 'number' | 'title'>) => `T-${t.number} ${t.title}`;
const refs = (tasks: Pick<Task, 'number'>[]) => tasks.map((t) => `T-${t.number}`).join(', ');

/** What the owner approves. Anything else (priority, order, milestone, labels…) can change without a new approval. */
type Definition = Pick<Task, 'title' | 'description' | 'acceptanceCriteria' | 'agent' | 'dependsOn'>;
export const definitionChecksum = (t: Definition) => sha256(JSON.stringify([t.title, t.description, t.acceptanceCriteria, t.agent, t.dependsOn.toSorted()]));

/** The form shows one criterion per line, so a line break inside one would change what was approved. */
const oneLine = (criteria: string[]) => criteria.map((c) => c.replace(/\s*[\r\n]+\s*/g, ' '));

/** First cycle found, as the list of nodes to go round; null when there is none. */
export function findCycle(edges: Map<string, readonly string[]>): string[] | null {
  const done = new Set<string>();
  const path: string[] = [];
  const visit = (node: string): string[] | null => {
    if (done.has(node)) return null;
    const at = path.indexOf(node);
    if (at >= 0) return path.slice(at);
    path.push(node);
    for (const next of edges.get(node) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    path.pop();
    done.add(node);
    return null;
  };
  for (const node of edges.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return null;
}

@Injectable()
export class Planning {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Runs) private readonly runs: Runs,
  ) {}

  plan(projectId: string): Plan {
    this.projects.get(projectId);
    return {
      milestones: this.milestones(projectId),
      epics: this.epics(projectId),
      tasks: this.tasks(projectId),
      run: this.runs.latest({ projectId, documentType: 'plan' }),
      proposalBlocker: this.proposalBlocker(projectId),
      proposedChecks: this.proposedChecks(projectId),
    };
  }

  private proposedChecks(projectId: string): ProposedChecks | null {
    const r = this.db.sql.prepare('SELECT * FROM proposed_checks WHERE project_id = ? AND decided_at IS NULL ORDER BY rowid DESC LIMIT 1').get(projectId);
    return r ? { runId: r.run_id as string, setupCommand: r.setup_command as string | null, checks: JSON.parse(r.checks as string) as ProjectCheck[] } : null;
  }
  /** Inside a transaction. Kept only for a project that has none; nothing runs before the owner approves. */
  proposeChecks(projectId: string, runId: string, setupCommand: string, wanted: { name: string; command: string }[]) {
    if (this.projects.get(projectId).checks.length) return;
    const names = new Set<string>();
    const checks = wanted.flatMap((c) => {
      const ok = projectCheckSchema.safeParse(c);
      if (!ok.success || names.has(ok.data.name.toLowerCase())) return [];
      names.add(ok.data.name.toLowerCase());
      return [ok.data];
    });
    const setup = projectCheckSchema.safeParse({ name: 'x', command: setupCommand });
    if (checks.length) this.db.sql.prepare('INSERT INTO proposed_checks (run_id, project_id, setup_command, checks) VALUES (?, ?, ?, ?)').run(runId, projectId, setup.success ? setup.data.command : null, JSON.stringify(checks));
  }

  propose(projectId: string, { instructions, replaceRunId }: z.output<typeof proposePlanSchema>): Plan {
    this.db.transaction(() => {
      this.projects.getOpen(projectId);
      const run = this.runs.latest({ projectId, documentType: 'plan' });
      if (run && isActive(run.status)) throw new ConflictException(tr('Atlas prépare déjà un plan.'));
      const blocker = this.proposalBlocker(projectId);
      if (blocker) throw new ConflictException(blocker);
      if (replaceRunId) {
        const { gone, kept } = this.untouched(projectId, replaceRunId);
        if (!gone.length) throw new ConflictException(tr('Il n’y a plus rien à refaire dans cette proposition.'));
        if (kept.length) throw new ConflictException(tr`${refs(kept)} dépend de tâches à refaire. Change d’abord ces dépendances.`);
      }
      this.runs.enqueue({ kind: 'plan', projectId, instructions, replacesRunId: replaceRunId }, new Date().toISOString());
    });
    this.runs.pump();
    return this.plan(projectId);
  }

  /** What a proposal added and nobody touched since, and the other tasks that depend on it. */
  untouched(projectId: string, runId: string): { gone: Task[]; kept: Task[] } {
    const all = this.tasks(projectId);
    const gone = all.filter((t) => t.runId === runId && t.deletable && t.version === 1);
    const ids = new Set(gone.map((t) => t.id));
    return { gone, kept: all.filter((t) => !ids.has(t.id) && t.dependsOn.some((d) => ids.has(d))) };
  }

  /** Removes what a proposal added and nobody touched since. */
  discard(projectId: string, runId: string): Plan {
    return this.db.transaction(() => this.withdraw(projectId, runId));
  }
  /** Inside a transaction. */
  withdraw(projectId: string, runId: string, actor: Actor = 'owner'): Plan {
    this.projects.getOpen(projectId);
    const { gone, kept } = this.untouched(projectId, runId);
    if (kept.length) throw new ConflictException(tr`${refs(kept)} dépend de tâches à retirer. Change d’abord ces dépendances.`);
    if (!gone.length) throw new ConflictException(tr('Il n’y a plus rien à retirer de cette proposition.'));
    const { sql } = this.db;
    for (const { id } of gone) sql.prepare('DELETE FROM task_dependencies WHERE task_id = ?').run(id);
    for (const { id } of gone) sql.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    sql.prepare('DELETE FROM epics WHERE run_id = ? AND version = 1 AND NOT EXISTS (SELECT 1 FROM tasks WHERE epic_id = epics.id)').run(runId);
    sql.prepare('DELETE FROM milestones WHERE run_id = ? AND version = 1 AND NOT EXISTS (SELECT 1 FROM tasks WHERE milestone_id = milestones.id)').run(runId);
    sql.prepare('UPDATE proposed_checks SET decided_at = ? WHERE run_id = ? AND decided_at IS NULL').run(new Date().toISOString(), runId);
    this.record('plan.discarded', 'plan', projectId, tr('Proposition retirée'), projectId, null, { removedTasks: gone.map(name) }, actor);
    return this.plan(projectId);
  }

  approve(projectId: string, { tasks: wanted, start, checksRunId }: z.output<typeof approveTasksSchema>): Plan {
    return this.db.transaction(() => {
      this.projects.getOpen(projectId);
      const all = new Map(this.tasks(projectId).map((t) => [t.id, t]));
      const run = this.runs.latest({ projectId, documentType: 'plan' });
      if (run?.replacesRunId && isActive(run.status) && wanted.some(({ id }) => all.get(id)?.runId === run.replacesRunId)) throw new ConflictException(tr('Atlas refait cette proposition. Attends la fin ou arrête-le.'));
      const chosen = wanted.map(({ id, version }) => {
        const task = all.get(id);
        if (!task) throw new NotFoundException(tr("Une de ces tâches n'existe plus. Recharge la page."));
        if (task.version !== version) throw new ConflictException(tr`${name(task)} a changé depuis l’affichage. Recharge la page et relis-la.`);
        if (task.status !== 'Backlog') throw new ConflictException(tr`${name(task)} n’attend pas d’approbation.`);
        return task;
      });
      const ids = new Set(chosen.map((t) => t.id));
      const problems = chosen.flatMap((task) => {
        const needed = task.dependsOn.map((d) => all.get(d)!);
        const missing = needed.filter((d) => !ids.has(d.id) && !d.approvedAt && d.status !== 'Cancelled');
        return [
          ...(task.acceptanceCriteria.length ? [] : [tr`T-${task.number} n’a pas de critère d’acceptation.`]),
          ...needed.filter((d) => d.status === 'Cancelled').map((d) => tr`T-${task.number} dépend de T-${d.number}, qui est annulée.`),
          ...(missing.length ? [tr`T-${task.number} dépend de ${refs(missing)}, qui n’est pas approuvée.`] : []),
        ];
      });
      if (problems.length) throw new ConflictException(`${problems.slice(0, 5).join(' ')}${problems.length > 5 ? tr` Et ${problems.length - 5} autres problèmes.` : ''}`);
      const now = new Date().toISOString();
      for (const task of chosen) {
        const checksum = definitionChecksum(task);
        this.db.sql.prepare('UPDATE tasks SET approved_checksum = ?, approved_at = ? WHERE id = ?').run(checksum, now, task.id);
        this.setStatus(task, 'Todo', 'owner', now, { reason: tr('Approuvée') });
        this.record('task.approved', 'task', task.id, name(task), projectId, null, { checksum });
      }
      this.reevaluate(projectId, now);
      const proposed = this.proposedChecks(projectId);
      if (checksRunId && proposed?.runId !== checksRunId) throw new ConflictException(tr('Les vérifications proposées ont changé. Recharge la page.'));
      if (checksRunId) this.projects.setChecks(projectId, proposed!.setupCommand, proposed!.checks);
      if (proposed) this.db.sql.prepare('UPDATE proposed_checks SET decided_at = ? WHERE project_id = ? AND decided_at IS NULL').run(now, projectId);
      if (start) this.projects.setAutopilot(projectId, true);
      return this.plan(projectId);
    });
  }

  // Milestones and epics

  createMilestone(projectId: string, input: z.output<typeof createMilestoneSchema>): Milestone {
    return this.db.transaction(() => this.addMilestone(projectId, input));
  }
  /** Inside a transaction. */
  addMilestone(projectId: string, input: z.output<typeof createMilestoneSchema>, runId: string | null = null): Milestone {
    this.projects.getOpen(projectId);
    const id = randomUUID();
    this.db.sql
      .prepare('INSERT INTO milestones (id, project_id, title, description, target_date, position, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, input.title, input.description, input.targetDate, this.lastPosition('milestones', projectId), runId, new Date().toISOString());
    if (!runId) this.record('milestone.created', 'milestone', id, input.title, projectId, null, { ...input });
    return this.milestones(projectId).find((m) => m.id === id)!;
  }
  updateMilestone(id: string, { version, ...patch }: z.output<typeof updateMilestoneSchema>): Milestone {
    return this.db.transaction(() => {
      const { projectId, item } = this.owned('milestones', id, version, (p) => this.milestones(p));
      const pick = (m: Milestone) => ({ title: m.title, description: m.description, targetDate: m.targetDate });
      const next = { ...pick(item), ...patch };
      const diff = changes(pick(item), next);
      if (!diff) return item;
      this.db.sql.prepare('UPDATE milestones SET title = ?, description = ?, target_date = ?, version = version + 1 WHERE id = ?').run(next.title, next.description, next.targetDate, id);
      this.record('milestone.updated', 'milestone', id, next.title, projectId, diff.before, diff.after);
      return this.milestones(projectId).find((m) => m.id === id)!;
    });
  }
  /** Its tasks stay in the plan, without a milestone. */
  deleteMilestone(id: string, version: number) {
    this.db.transaction(() => {
      const { projectId, item } = this.owned('milestones', id, version, (p) => this.milestones(p));
      this.db.sql.prepare('UPDATE tasks SET milestone_id = NULL, version = version + 1 WHERE milestone_id = ?').run(id);
      this.db.sql.prepare('DELETE FROM milestones WHERE id = ?').run(id);
      this.record('milestone.deleted', 'milestone', id, item.title, projectId, null, null);
    });
  }

  createEpic(projectId: string, input: z.output<typeof createEpicSchema>): Epic {
    return this.db.transaction(() => this.addEpic(projectId, input));
  }
  /** Inside a transaction. */
  addEpic(projectId: string, input: z.output<typeof createEpicSchema>, runId: string | null = null): Epic {
    this.projects.getOpen(projectId);
    const id = randomUUID();
    this.db.sql
      .prepare('INSERT INTO epics (id, project_id, title, objective, position, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, projectId, input.title, input.objective, this.lastPosition('epics', projectId), runId, new Date().toISOString());
    if (!runId) this.record('epic.created', 'epic', id, input.title, projectId, null, { ...input });
    return this.epics(projectId).find((e) => e.id === id)!;
  }
  updateEpic(id: string, { version, ...patch }: z.output<typeof updateEpicSchema>): Epic {
    return this.db.transaction(() => {
      const { projectId, item } = this.owned('epics', id, version, (p) => this.epics(p));
      const pick = (e: Epic) => ({ title: e.title, objective: e.objective });
      const next = { ...pick(item), ...patch };
      const diff = changes(pick(item), next);
      if (!diff) return item;
      this.db.sql.prepare('UPDATE epics SET title = ?, objective = ?, version = version + 1 WHERE id = ?').run(next.title, next.objective, id);
      this.record('epic.updated', 'epic', id, next.title, projectId, diff.before, diff.after);
      return this.epics(projectId).find((e) => e.id === id)!;
    });
  }
  deleteEpic(id: string, version: number) {
    this.db.transaction(() => {
      const { projectId, item } = this.owned('epics', id, version, (p) => this.epics(p));
      if (this.db.sql.prepare('SELECT 1 FROM tasks WHERE epic_id = ? LIMIT 1').get(id)) throw new ConflictException(tr('Cet épic contient encore des tâches. Déplace-les d’abord.'));
      this.db.sql.prepare('DELETE FROM epics WHERE id = ?').run(id);
      this.record('epic.deleted', 'epic', id, item.title, projectId, null, null);
    });
  }

  /** Swaps an item with its neighbour; tasks move within their epic. Order is presentation only, so it is not audited. */
  shift(table: 'milestones' | 'epics' | 'tasks', id: string, direction: 'up' | 'down') {
    this.db.transaction(() => {
      const row = this.row(table, id);
      this.projects.getOpen(row.project_id as string);
      const up = direction === 'up';
      const near = this.db.sql
        .prepare(`SELECT id, position FROM ${table} WHERE project_id = ? AND position ${up ? '<' : '>'} ? ${table === 'tasks' ? 'AND epic_id IS ?' : 'AND ? IS NULL'} ORDER BY position ${up ? 'DESC' : 'ASC'} LIMIT 1`)
        .get(row.project_id!, row.position!, table === 'tasks' ? row.epic_id! : null);
      if (!near) return;
      const place = this.db.sql.prepare(`UPDATE ${table} SET position = ? WHERE id = ?`);
      place.run(near.position!, id);
      place.run(row.position!, near.id!);
    });
  }

  // Tasks

  task(id: string): { task: Task; transitions: TaskTransition[] } {
    const row = this.row('tasks', id);
    const transitions = this.db.sql
      .prepare('SELECT * FROM task_transitions WHERE task_id = ? ORDER BY id DESC')
      .all(id)
      .map((r) => ({ id: r.id, from: r.from_status, to: r.to_status, actor: r.actor, reason: r.reason, evidence: r.evidence, overridden: r.overridden === 1, at: r.at }) as TaskTransition);
    return { task: this.tasks(row.project_id as string).find((t) => t.id === id)!, transitions };
  }

  createTask(projectId: string, input: TaskInput): Task {
    return this.db.transaction(() => this.addTask(projectId, input));
  }
  /** Inside a transaction. */
  addTask(projectId: string, input: TaskInput, origin: Origin = null): Task {
    this.projects.getOpen(projectId);
    const id = randomUUID();
    this.checkLinks(projectId, id, input);
    const { sql } = this.db;
    const number = sql.prepare('UPDATE projects SET next_task_number = next_task_number + 1 WHERE id = ? RETURNING next_task_number - 1 AS n').get(projectId)!.n as number;
    const now = new Date().toISOString();
    sql
      .prepare(
        `INSERT INTO tasks (id, project_id, number, epic_id, milestone_id, title, description, acceptance_criteria, priority, agent, agent_reason, size, risk, labels, position, run_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, projectId, number, input.epicId, input.milestoneId, input.title, input.description, JSON.stringify(oneLine(input.acceptanceCriteria)), input.priority, input.agent, origin?.agentReason ?? null, input.size, input.risk, JSON.stringify(input.labels), this.lastPosition('tasks', projectId), origin?.runId ?? null, now, now);
    this.link(id, input.dependsOn);
    if (!origin) this.record('task.created', 'task', id, `T-${number} ${input.title}`, projectId, null, null);
    return this.task(id).task;
  }

  updateTask(id: string, { version, ...patch }: z.output<typeof updateTaskSchema>): Task {
    return this.db.transaction(() => {
      const { projectId, item: task } = this.owned('tasks', id, version, (p) => this.tasks(p));
      const names = new Map(this.tasks(projectId).map((t) => [t.id, `T-${t.number}`]));
      const titles = new Map([...this.epics(projectId), ...this.milestones(projectId)].map((x) => [x.id, x.title]));
      const pick = (t: TaskInput) => ({
        title: t.title, description: t.description, acceptanceCriteria: t.acceptanceCriteria, priority: t.priority, agent: t.agent, size: t.size, risk: t.risk, labels: t.labels,
        epic: t.epicId && (titles.get(t.epicId) ?? t.epicId), milestone: t.milestoneId && (titles.get(t.milestoneId) ?? t.milestoneId),
        dependsOn: t.dependsOn.map((d) => names.get(d) ?? d).sort(),
      });
      const next: Task = { ...task, ...patch, ...(patch.acceptanceCriteria && { acceptanceCriteria: oneLine(patch.acceptanceCriteria) }) };
      const redefined = definitionChecksum(next) !== definitionChecksum(task);
      if (redefined && !isDefinitionOpen(task.status)) throw new ConflictException(tr('Le contenu d’une tâche commencée, terminée ou annulée ne change plus. Remets-la d’abord « À faire » ou « En réserve ».'));
      if (redefined) this.refuseWhileWorking(id);
      this.checkLinks(projectId, id, next);
      const diff = changes(pick(task), pick(next));
      if (!diff) return task;
      const now = new Date().toISOString();
      const revoked = redefined && task.approvedAt !== null;
      if (revoked) {
        this.setStatus(task, 'Backlog', 'owner', now, { reason: tr('Contenu modifié : nouvelle approbation nécessaire') });
        this.db.sql.prepare('UPDATE tasks SET approved_checksum = NULL, approved_at = NULL WHERE id = ?').run(id);
      }
      this.db.sql
        .prepare('UPDATE tasks SET epic_id = ?, milestone_id = ?, title = ?, description = ?, acceptance_criteria = ?, priority = ?, agent = ?, agent_reason = ?, size = ?, risk = ?, labels = ?, version = version + 1, updated_at = ? WHERE id = ?')
        .run(next.epicId, next.milestoneId, next.title, next.description, JSON.stringify(next.acceptanceCriteria), next.priority, next.agent, next.agent === task.agent ? task.agentReason : null, next.size, next.risk, JSON.stringify(next.labels), now, id);
      if (patch.dependsOn) {
        this.db.sql.prepare('DELETE FROM task_dependencies WHERE task_id = ?').run(id);
        this.link(id, patch.dependsOn);
      }
      this.record('task.updated', 'task', id, name(next), projectId, { ...diff.before, ...(revoked && { approved: true }) }, { ...diff.after, ...(revoked && { approved: false }) });
      this.reevaluate(projectId, now);
      return this.task(id).task;
    });
  }

  deleteTask(id: string, version: number) {
    this.db.transaction(() => {
      const { projectId, item: task } = this.owned('tasks', id, version, (p) => this.tasks(p));
      if (!task.deletable) throw new ConflictException(tr('Cette tâche a déjà un historique. Annule-la au lieu de la supprimer.'));
      const dependents = this.tasks(projectId).filter((t) => t.dependsOn.includes(id));
      if (dependents.length) throw new ConflictException(tr`${refs(dependents)} dépend de cette tâche. Change d’abord ces dépendances.`);
      this.db.sql.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      this.record('task.deleted', 'task', id, name(task), projectId, null, null);
    });
  }

  move(id: string, input: z.output<typeof moveTaskSchema>): { task: Task; transitions: TaskTransition[] } {
    return this.db.transaction(() => {
      const { projectId, item: task } = this.owned('tasks', id, input.version, (p) => this.tasks(p));
      this.refuseWhileWorking(id);
      if (!ownerMoves(task).includes(input.to)) throw new ConflictException(this.explainRefusal(task, input.to));
      if (input.to === 'Done' && task.attempts) throw new ConflictException(tr('Un agent a travaillé sur cette tâche : ouvre sa relecture pour l’accepter.'));
      const now = new Date().toISOString();
      this.setStatus(task, input.to, 'owner', now, input);
      // Back in Backlog, a task starts over and needs a new approval.
      if (input.to === 'Backlog') this.db.sql.prepare('UPDATE tasks SET approved_checksum = NULL, approved_at = NULL WHERE id = ?').run(id);
      const why = { ...(input.reason && { reason: input.reason }), ...(input.to === 'Done' && (input.override ? { override: true } : { evidence: input.evidence })) };
      this.record('task.moved', 'task', id, name(task), projectId, { taskStatus: task.status }, { taskStatus: input.to, ...why });
      this.reevaluate(projectId, now);
      return this.task(id);
    });
  }

  /** The owner settles a task that no agent does. The answer is kept as its evidence and passed on to the tasks that waited for it. */
  answer(id: string, { version, answer }: z.output<typeof answerTaskSchema>): { task: Task; transitions: TaskTransition[] } {
    return this.db.transaction(() => {
      const { projectId, item: task } = this.owned('tasks', id, version, (p) => this.tasks(p));
      if (!isOwnerAnswer(task)) throw new ConflictException(task.agent === 'owner' ? tr('Cette tâche n’attend pas de réponse maintenant.') : tr('Cette tâche n’est pas la tienne : elle est confiée à un agent.'));
      const now = new Date().toISOString();
      // The steps in between are always the same for a decision, so the owner is not asked for them.
      const steps: TaskStatus[] = ['Ready', 'In Progress', 'In Review', 'Done'];
      const from = task.status === 'Testing' ? 'In Review' : task.status;
      let last = task.status;
      for (const to of steps.slice(steps.indexOf(from) + 1)) {
        this.setStatus({ ...task, status: last }, to, 'owner', now, to === 'Done' ? { evidence: answer } : {});
        last = to;
      }
      this.record('task.moved', 'task', id, name(task), projectId, { taskStatus: task.status }, { taskStatus: 'Done', evidence: answer });
      this.reevaluate(projectId, now);
      return this.task(id);
    });
  }

  /** Inside a transaction: what an attempt or a review does to its task. */
  advance(id: string, to: TaskStatus, why: string | { reason?: string | null; evidence?: string; override?: boolean }, actor: Actor = 'atlas') {
    const { reason = null, evidence, override } = typeof why === 'string' ? { reason: why } : (why as { reason?: string | null; evidence?: string; override?: boolean });
    const { task } = this.task(id);
    if (task.status === to) return;
    const projectId = this.row('tasks', id).project_id as string;
    const now = new Date().toISOString();
    this.setStatus(task, to, actor, now, { reason, evidence, override });
    this.record('task.moved', 'task', id, name(task), projectId, { taskStatus: task.status }, { taskStatus: to, ...(reason && { reason }), ...(evidence && { evidence }), ...(override && { override }) }, actor);
    this.reevaluate(projectId, now);
  }

  private refuseWhileWorking(id: string) {
    const active = this.db.sql.prepare('SELECT status FROM executions WHERE task_id = ? AND ended_at IS NULL').get(id);
    if (this.db.sql.prepare('SELECT 1 FROM check_runs WHERE task_id = ? AND ended_at IS NULL').get(id)) throw new ConflictException(tr('Les vérifications de cette tâche sont en cours. Attends leur fin ou arrête-les.'));
    if (active) throw new ConflictException(active.status === 'Queued' ? tr('Un agent va commencer cette tâche. Arrête d’abord son exécution.') : tr('Un agent travaille sur cette tâche. Arrête d’abord son exécution.'));
  }

  private explainRefusal(task: Task, to: TaskStatus) {
    if (task.status === to) return tr('La tâche a déjà ce statut.');
    if (to === 'Ready' || (to === 'In Progress' && task.status === 'Todo')) return tr('Atlas rend une tâche prête quand elle est approuvée et que toutes ses dépendances sont terminées.');
    if (task.status === 'Backlog') return tr('Approuve d’abord cette tâche.');
    if (to === 'Done') return tr('Une tâche se termine après une revue ou des tests.');
    return tr('Ce changement de statut n’est pas possible.');
  }

  /** Tasks the next ones can build on: accepted, or checked and combined while they wait for the owner. The only definition of it. */
  satisfied(projectId: string): Set<string> {
    const rows = this.db.sql
      .prepare(
        `SELECT t.id FROM tasks t WHERE t.project_id = ? AND (t.status = 'Done' OR (t.status IN ('In Review', 'Testing')
         AND NOT EXISTS (SELECT 1 FROM executions e WHERE e.task_id = t.id AND e.ended_at IS NULL)
         AND EXISTS (SELECT 1 FROM combined_work c WHERE c.task_id = t.id AND c.removed_at IS NULL AND c.problem IS NULL
           AND c.commit_hash = (SELECT e.head_after FROM executions e WHERE e.task_id = t.id AND e.head_after IS NOT NULL ORDER BY e.attempt DESC LIMIT 1))))`,
      )
      .all(projectId);
    return new Set(rows.map((r) => r.id as string));
  }
  /** Once work was combined or taken out. */
  refresh(projectId: string) {
    this.db.transaction(() => this.reevaluate(projectId, new Date().toISOString()));
  }

  /** Todo and Ready follow the dependencies; nobody sets them by hand. Inside a transaction. */
  private reevaluate(projectId: string, at: string) {
    const tasks = this.tasks(projectId);
    const done = this.satisfied(projectId);
    for (const task of tasks) {
      if (task.status !== 'Todo' && task.status !== 'Ready') continue;
      const to = task.dependsOn.every((d) => done.has(d)) ? 'Ready' : 'Todo';
      if (to !== task.status) this.setStatus(task, to, 'atlas', at, { reason: to === 'Ready' ? tr('Dépendances terminées') : tr('Une dépendance n’est plus terminée') });
    }
  }

  private setStatus(task: Task, to: TaskStatus, actor: Actor, at: string, why: { reason?: string | null; evidence?: string | null; unblockCondition?: string | null; override?: boolean }) {
    const blocked = to === 'Blocked';
    this.db.sql
      .prepare('UPDATE tasks SET status = ?, blocked_from = ?, blocked_reason = ?, unblock_condition = ?, version = version + 1, updated_at = ? WHERE id = ?')
      .run(to, blocked ? task.status : null, blocked ? why.reason! : null, blocked ? (why.unblockCondition ?? null) : null, at, task.id);
    this.db.sql
      .prepare('INSERT INTO task_transitions (task_id, from_status, to_status, actor, reason, evidence, overridden, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(task.id, task.status, to, actor, why.reason ?? null, why.evidence ?? null, to === 'Done' && why.override ? 1 : 0, at);
  }

  private checkLinks(projectId: string, id: string, input: Pick<TaskInput, 'epicId' | 'milestoneId' | 'dependsOn'>) {
    if (input.epicId && !this.epics(projectId).some((e) => e.id === input.epicId)) throw invalid('epicId', tr('Cet épic n’existe pas dans ce projet.'));
    if (input.milestoneId && !this.milestones(projectId).some((m) => m.id === input.milestoneId)) throw invalid('milestoneId', tr('Ce jalon n’existe pas dans ce projet.'));
    const tasks = new Map(this.tasks(projectId).map((t) => [t.id, t]));
    for (const d of input.dependsOn) if (!tasks.has(d)) throw invalid('dependsOn', tr('Une dépendance n’existe pas dans ce projet.'));
    const edges = new Map([...tasks].map(([key, t]) => [key, t.dependsOn] as const));
    const cycle = findCycle(edges.set(id, input.dependsOn));
    if (cycle) {
      const label = (key: string) => (tasks.has(key) ? `T-${tasks.get(key)!.number}` : tr('cette tâche'));
      throw invalid('dependsOn', tr`Ces dépendances tournent en rond : ${[...cycle, cycle[0]!].map(label).join(' → ')}.`);
    }
  }

  private link(id: string, dependsOn: string[]) {
    const insert = this.db.sql.prepare('INSERT INTO task_dependencies VALUES (?, ?)');
    for (const d of dependsOn) insert.run(id, d);
  }

  milestones(projectId: string): Milestone[] {
    return (this.db.sql.prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY position').all(projectId) as Row[]).map((r) => ({
      id: r.id as string, title: r.title as string, description: r.description as string, targetDate: r.target_date as string | null, version: r.version as number,
    }));
  }
  epics(projectId: string): Epic[] {
    return (this.db.sql.prepare('SELECT * FROM epics WHERE project_id = ? ORDER BY position').all(projectId) as Row[]).map((r) => ({
      id: r.id as string, title: r.title as string, objective: r.objective as string, version: r.version as number,
    }));
  }
  tasks(projectId: string): Task[] {
    const rows = this.db.sql
      .prepare('SELECT t.*, EXISTS (SELECT 1 FROM task_transitions h WHERE h.task_id = t.id) AS has_history, (SELECT count(*) FROM executions e WHERE e.task_id = t.id) AS attempts FROM tasks t WHERE t.project_id = ? ORDER BY t.position')
      .all(projectId) as Row[];
    const needs = new Map<string, string[]>();
    for (const d of this.db.sql.prepare('SELECT d.* FROM task_dependencies d JOIN tasks t ON t.id = d.task_id WHERE t.project_id = ?').all(projectId)) needs.set(d.task_id as string, [...(needs.get(d.task_id as string) ?? []), d.depends_on_id as string]);
    const byId = new Map(rows.map((r) => [r.id as string, r]));
    return rows.map((r) => {
      const criteria = JSON.parse(r.acceptance_criteria as string) as string[];
      const dependsOn = needs.get(r.id as string) ?? [];
      const open = r.status !== 'Done' && r.status !== 'Cancelled';
      const issues = open
        ? [
            ...(criteria.length ? [] : [tr('Pas de critère d’acceptation.')]),
            ...dependsOn.map((d) => byId.get(d)!).filter((d) => d.status === 'Cancelled').map((d) => tr`Dépend de T-${d.number}, qui est annulée.`),
          ]
        : [];
      return {
        id: r.id as string, number: r.number as number, epicId: r.epic_id as string | null, milestoneId: r.milestone_id as string | null,
        title: r.title as string, description: r.description as string, acceptanceCriteria: criteria, priority: r.priority as Task['priority'],
        agent: r.agent as Task['agent'], agentReason: r.agent_reason as string | null, size: r.size as Task['size'], risk: r.risk as Task['risk'],
        labels: JSON.parse(r.labels as string), dependsOn, status: r.status as TaskStatus, blockedFrom: r.blocked_from as TaskStatus | null,
        blockedReason: r.blocked_reason as string | null, unblockCondition: r.unblock_condition as string | null, approvedAt: r.approved_at as string | null,
        runId: r.run_id as string | null, issues, deletable: r.status === 'Backlog' && !r.has_history, attempts: r.attempts as number, version: r.version as number,
        createdAt: r.created_at as string, updatedAt: r.updated_at as string,
      };
    });
  }

  private proposalBlocker(projectId: string): string | null {
    const prd = this.db.sql.prepare("SELECT 1 FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.project_id = ? AND d.type = 'prd' AND v.status = 'Approved'").get(projectId);
    return prd ? null : tr('Atlas prépare le plan à partir du PRD approuvé. Approuve d’abord le PRD.');
  }

  private lastPosition(table: 'milestones' | 'epics' | 'tasks', projectId: string) {
    return this.db.sql.prepare(`SELECT coalesce(max(position), 0) + 1 AS n FROM ${table} WHERE project_id = ?`).get(projectId)!.n as number;
  }
  private row(table: 'milestones' | 'epics' | 'tasks', id: string): Row {
    const row = this.db.sql.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
    if (!row) throw new NotFoundException(tr("Cet élément n'existe pas."));
    return row;
  }
  /** The item, in a project that can change, at the version the owner saw. */
  private owned<T extends { id: string; version: number }>(table: 'milestones' | 'epics' | 'tasks', id: string, version: number, list: (projectId: string) => T[]) {
    const projectId = this.row(table, id).project_id as string;
    this.projects.getOpen(projectId);
    const item = list(projectId).find((i) => i.id === id)!;
    if (item.version !== version) throw new ConflictException(tr(STALE));
    return { projectId, item };
  }
  record(action: AuditAction, objectType: AuditEvent['objectType'], objectId: string, objectLabel: string, projectId: string, before: Record<string, unknown> | null, after: Record<string, unknown> | null, actor: Actor = 'owner') {
    this.audit.record({ actor, action, objectType, objectId, objectLabel, projectId, before, after }, new Date().toISOString());
  }
}

const Id = () => Param('id', ParseUUIDPipe);
const body = <T extends z.ZodType>(schema: T) => Body(new ZodPipe(schema));
const Version = () => Query('version', ParseIntPipe);

@Controller('api')
export class PlanningController {
  constructor(@Inject(Planning) private readonly planning: Planning) {}

  @Get('projects/:id/plan')
  plan(@Id() id: string) {
    return this.planning.plan(id);
  }
  @Post('projects/:id/plan/propose')
  propose(@Id() id: string, @body(proposePlanSchema) b: z.output<typeof proposePlanSchema>) {
    return this.planning.propose(id, b);
  }
  @Post('projects/:id/plan/approve')
  @HttpCode(200)
  approve(@Id() id: string, @body(approveTasksSchema) b: z.output<typeof approveTasksSchema>) {
    return this.planning.approve(id, b);
  }
  @Post('projects/:id/plan/discard')
  @HttpCode(200)
  discard(@Id() id: string, @body(discardPlanSchema) b: { runId: string }) {
    return this.planning.discard(id, b.runId);
  }

  @Post('projects/:id/milestones')
  createMilestone(@Id() id: string, @body(createMilestoneSchema) b: z.output<typeof createMilestoneSchema>) {
    return this.planning.createMilestone(id, b);
  }
  @Patch('milestones/:id')
  updateMilestone(@Id() id: string, @body(updateMilestoneSchema) b: z.output<typeof updateMilestoneSchema>) {
    return this.planning.updateMilestone(id, b);
  }
  @Delete('milestones/:id')
  deleteMilestone(@Id() id: string, @Version() version: number) {
    this.planning.deleteMilestone(id, version);
    return { deleted: true };
  }

  @Post('projects/:id/epics')
  createEpic(@Id() id: string, @body(createEpicSchema) b: z.output<typeof createEpicSchema>) {
    return this.planning.createEpic(id, b);
  }
  @Patch('epics/:id')
  updateEpic(@Id() id: string, @body(updateEpicSchema) b: z.output<typeof updateEpicSchema>) {
    return this.planning.updateEpic(id, b);
  }
  @Delete('epics/:id')
  deleteEpic(@Id() id: string, @Version() version: number) {
    this.planning.deleteEpic(id, version);
    return { deleted: true };
  }

  @Post('projects/:id/tasks')
  createTask(@Id() id: string, @body(createTaskSchema) b: TaskInput) {
    return this.planning.createTask(id, b);
  }
  @Get('tasks/:id')
  task(@Id() id: string) {
    return this.planning.task(id);
  }
  @Patch('tasks/:id')
  updateTask(@Id() id: string, @body(updateTaskSchema) b: z.output<typeof updateTaskSchema>) {
    return this.planning.updateTask(id, b);
  }
  @Delete('tasks/:id')
  deleteTask(@Id() id: string, @Version() version: number) {
    this.planning.deleteTask(id, version);
    return { deleted: true };
  }
  @Post('tasks/:id/move')
  @HttpCode(200)
  move(@Id() id: string, @body(moveTaskSchema) b: z.output<typeof moveTaskSchema>) {
    return this.planning.move(id, b);
  }
  @Post('tasks/:id/answer')
  @HttpCode(200)
  answer(@Id() id: string, @body(answerTaskSchema) b: z.output<typeof answerTaskSchema>) {
    return this.planning.answer(id, b);
  }

  @Post('milestones/:id/shift')
  @HttpCode(200)
  shiftMilestone(@Id() id: string, @body(shiftSchema) b: z.output<typeof shiftSchema>) {
    this.planning.shift('milestones', id, b.direction);
    return { moved: true };
  }
  @Post('epics/:id/shift')
  @HttpCode(200)
  shiftEpic(@Id() id: string, @body(shiftSchema) b: z.output<typeof shiftSchema>) {
    this.planning.shift('epics', id, b.direction);
    return { moved: true };
  }
  @Post('tasks/:id/shift')
  @HttpCode(200)
  shiftTask(@Id() id: string, @body(shiftSchema) b: z.output<typeof shiftSchema>) {
    this.planning.shift('tasks', id, b.direction);
    return { moved: true };
  }
}
