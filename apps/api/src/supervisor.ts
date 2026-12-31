import { Controller, Get, Inject, Injectable, ParseUUIDPipe, Query } from '@nestjs/common';
import type { Attention, Runner } from '@atlas/shared';
import { Agents } from './agents.js';
import { Commands } from './commands.js';
import { Database } from './database.js';
import { Executions } from './executions.js';

type Row = Record<string, string | number | null>;

/** Reads the state and says what waits for the owner. Fixed rules, no model, and no action of its own. */
@Injectable()
export class Supervisor {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Agents) private readonly agents: Agents,
    @Inject(Executions) private readonly executions: Executions,
    @Inject(Commands) private readonly commands: Commands,
  ) {}

  attention(projectId?: string): Attention[] {
    const found: Omit<Attention, 'path'>[] = [];
    for (const e of this.executions.list({ projectId, active: true, limit: 1000 }).executions) {
      if (!e.silentSince) continue;
      const base = { projectId: e.projectId, projectName: e.projectName, taskId: e.taskId, taskNumber: e.taskNumber, executionId: e.id, title: e.taskTitle, since: e.silentSince };
      found.push({ kind: 'silent', ...base, reason: 'L’agent tourne, mais ne donne plus aucun signe.', advice: 'Une longue commande peut l’expliquer. Regarde son journal avant de l’arrêter.' });
    }
    for (const c of this.commands.list(projectId)) {
      const base = { projectId: c.projectId, projectName: c.projectName, taskId: c.taskId, taskNumber: c.taskNumber, executionId: c.executionId, title: c.taskTitle, since: c.createdAt };
      found.push({ kind: 'command', ...base, reason: `L’agent demande à lancer : ${c.command.length > 200 ? `${c.command.slice(0, 200)}…` : c.command}`, advice: 'Il attend ta réponse dans le chat du projet.' });
    }
    const tasks = this.db.sql
      .prepare(
        `SELECT t.*, p.name AS project_name, (SELECT count(*) FROM executions e WHERE e.task_id = t.id) AS attempts,
         (SELECT c.problem FROM combined_work c WHERE c.task_id = t.id AND c.removed_at IS NULL) AS apart,
         (SELECT c.conflict FROM combined_work c WHERE c.task_id = t.id AND c.removed_at IS NULL) AS conflict,
         EXISTS (SELECT 1 FROM combined_work c WHERE c.task_id = t.id AND c.removed_at IS NULL AND c.problem IS NULL) AS combined,
         (SELECT r.result FROM reviews r WHERE r.task_id = t.id AND r.created_at >= coalesce((SELECT max(e.created_at) FROM executions e WHERE e.task_id = t.id), '') ORDER BY r.number DESC LIMIT 1) AS review
         FROM tasks t JOIN projects p ON p.id = t.project_id
         WHERE p.status <> 'Archived' AND (?1 IS NULL OR t.project_id = ?1) AND t.status IN ('Todo', 'In Progress', 'Blocked', 'In Review', 'Testing')
         AND NOT EXISTS (SELECT 1 FROM executions e WHERE e.task_id = t.id AND e.ended_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM check_runs k WHERE k.task_id = t.id AND k.status IN ('Queued', 'Running')) ORDER BY t.updated_at`,
      )
      .all(projectId ?? null) as Row[];
    for (const t of tasks) {
      const base = { projectId: t.project_id as string, projectName: t.project_name as string, taskId: t.id as string, taskNumber: t.number as number, executionId: null, title: t.title as string, since: t.updated_at as string };
      if (t.apart && (t.status === 'In Review' || t.status === 'Testing')) found.push({ kind: 'review', ...base, reason: `Son travail n’est pas réuni aux autres. ${t.apart}`, advice: t.conflict ? 'Un agent peut réunir les deux : regarde la carte du conflit dans le chat du projet.' : 'Relis-le. Si tu le refuses, l’agent le refera à partir du travail réuni.' });
      else if (t.combined && (t.status === 'In Review' || t.status === 'Testing')) found.push({ kind: 'review', ...base, reason: 'Vérifié et réuni aux autres. Il attend ta décision.', advice: 'Rien ne presse : les tâches suivantes continuent déjà à partir de ce travail.' });
      else if (t.status === 'In Review' || t.status === 'Testing') found.push({ kind: 'review', ...base, reason: t.attempts ? 'Le travail de l’agent attend ta décision.' : 'Cette tâche attend ta décision.', advice: t.attempts ? 'Relis les changements, lance les vérifications, puis décide.' : 'Termine-la avec une preuve, ou remets-la en cours.' });
      else if (t.status === 'Blocked') found.push({ kind: 'blocked', ...base, reason: t.blocked_reason as string, advice: this.afterFailure(t) });
      else if (t.status === 'In Progress' && t.attempts) found.push({ kind: 'idle', ...base, reason: t.review === 'Changes Requested' ? 'Tu as demandé des corrections, et aucun agent ne travaille dessus.' : 'La tâche est en cours, mais aucun agent ne travaille dessus.', advice: 'Relance l’agent : il recevra ton retour et ses tentatives précédentes.' });
      else if (t.status === 'Todo') {
        const cancelled = this.db.sql.prepare("SELECT d.number FROM task_dependencies x JOIN tasks d ON d.id = x.depends_on_id WHERE x.task_id = ? AND d.status = 'Cancelled' ORDER BY d.number").all(t.id!).map((d) => `T-${d.number}`);
        if (cancelled.length) found.push({ kind: 'prerequisite', ...base, reason: `Elle dépend de ${cancelled.join(', ')}, annulée : elle ne pourra jamais commencer.`, advice: 'Retire cette dépendance, ou rouvre la tâche annulée.' });
      }
    }
    for (const a of this.agents.list()) {
      if (!a.heldUntil) continue;
      found.push({ kind: 'held', projectId: null, projectName: null, taskId: null, taskNumber: null, executionId: null, title: a.name, reason: a.heldReason ?? '', advice: 'Les tâches en attente reprendront seules à la date prévue. Tu peux aussi les confier à un autre agent.', since: a.heldUntil });
    }
    const order: Attention['kind'][] = ['command', 'silent', 'blocked', 'review', 'idle', 'prerequisite', 'held'];
    return found.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map((a) => ({ ...a, path: pathOf(a) }));
  }

  private afterFailure(t: Row): string {
    if (!t.attempts || t.blocked_from !== 'In Progress') return (t.unblock_condition as string | null) ? `Débloquée quand : ${t.unblock_condition}` : 'Règle ce qui bloque, puis remets la tâche à son statut précédent.';
    const last = this.db.sql.prepare('SELECT agent, status FROM executions WHERE task_id = ? ORDER BY attempt DESC LIMIT 5').all(t.id!) as Row[];
    const failures = last.findIndex((e) => e.agent !== last[0]!.agent || e.status === 'Completed' || e.status === 'Cancelled');
    const row = failures < 0 ? last.length : failures;
    if (last[0]!.status === 'Timed Out') return 'Relance avec une durée plus longue, ou découpe la tâche en plus petites.';
    if (row >= 2) return `${row} échecs de suite avec ${this.agents.info(last[0]!.agent as Runner).name}. Relis le journal, puis découpe la tâche ou recrée-la pour un autre agent.`;
    return 'Lis la fin du journal, puis relance avec une consigne si besoin.';
  }
}

function pathOf(a: Omit<Attention, 'path'>): string {
  if (a.kind === 'held') return '/agents';
  if (a.kind === 'command') return `/projects/${a.projectId}/chat`;
  if (a.executionId) return `/executions/${a.executionId}`;
  return `/projects/${a.projectId}/tasks/${a.taskId}`;
}

@Controller('api/attention')
export class SupervisorController {
  constructor(@Inject(Supervisor) private readonly supervisor: Supervisor) {}
  @Get()
  list(@Query('projectId', new ParseUUIDPipe({ optional: true })) projectId?: string) {
    return this.supervisor.attention(projectId);
  }
}
