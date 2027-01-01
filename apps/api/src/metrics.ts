import { Controller, Get, Inject, Injectable, Query } from '@nestjs/common';
import { AGENTS, type Dashboard, dashboardQuerySchema, type Metric, type Metrics, type MetricSource, metricsQuerySchema, plural, progressOf, type ProjectStatus, RUNNERS, type Signal, type TaskStatus, tr } from '@atlas/shared';
import type { z } from 'zod';
import { Database } from './database.js';
import { ZodPipe } from './http.js';

type Row = Record<string, string | number | null>;
type Group = Metric['groups'][number];
const AGENT_NAMES: Record<(typeof AGENTS)[number], string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', get owner() { return tr('Toi'); } };
const APPROVED: TaskStatus[] = ['Todo', 'Ready', 'In Progress', 'Blocked', 'In Review', 'Testing'];
const time = (iso: unknown) => Date.parse(iso as string);
const median = (values: number[]) => {
  const v = values.toSorted((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid]! : Math.round((v[mid - 1]! + v[mid]!) / 2);
};
/** Today on this PC, for dates without a time. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Figures computed on demand from the history, never stored. Each one carries everything it was counted from. */
@Injectable()
export class MetricsService {
  constructor(@Inject(Database) private readonly db: Database) {}

  private all(sql: string, projectId: string | undefined) {
    return this.db.sql.prepare(sql).all(projectId ?? null) as Row[];
  }

  metrics({ projectId, days }: z.output<typeof metricsQuerySchema>): Metrics {
    const now = Date.now();
    const from = days ? now - days * 86_400_000 : 0;
    const inside = (iso: unknown) => time(iso) >= from;
    const taskSource = (t: Row, detail: string | null = null, ms: number | null = null): MetricSource => ({ kind: 'task', id: t.id as string, projectId: t.project_id as string, label: `T-${t.number} ${t.title}`, detail, ms });
    const metric = (key: string, label: string, formula: string, unit: Metric['unit'], value: number | null, groups: Group[], counted: number | null = null, total: number | null = null): Metric => ({ key, label, formula, unit, value, counted, total, groups: groups.filter((g) => g.sources.length) });
    /** The share made by the first group. */
    const share = (key: string, label: string, formula: string, part: Group, rest: Group[], excluded: Group[] = []): Metric => {
      const total = [part, ...rest].reduce((n, g) => n + g.sources.length, 0);
      return metric(key, label, formula, 'percent', total ? Math.round((part.sources.length / total) * 100) : null, [part, ...rest, ...excluded], part.sources.length, total);
    };

    const tasks = this.all("SELECT t.* FROM tasks t JOIN projects p ON p.id = t.project_id WHERE ?1 IS NULL AND p.status <> 'Archived' OR t.project_id = ?1 ORDER BY t.number", projectId);
    const history = new Map<string, Row[]>();
    for (const h of this.all('SELECT h.* FROM task_transitions h JOIN tasks t ON t.id = h.task_id WHERE ?1 IS NULL OR t.project_id = ?1 ORDER BY h.id', projectId)) history.set(h.task_id as string, [...(history.get(h.task_id as string) ?? []), h]);
    const steps = (t: Row) => history.get(t.id as string) ?? [];
    const accepted = (t: Row) => (t.status === 'Done' ? steps(t).findLast((h) => h.to_status === 'Done')! : null);
    const finished = tasks.filter((t) => t.status === 'Done' && inside(accepted(t)!.at));

    const executions = this.all(
      "SELECT e.*, t.number, t.title FROM executions e JOIN tasks t ON t.id = e.task_id JOIN projects p ON p.id = e.project_id WHERE ?1 IS NULL AND p.status <> 'Archived' OR e.project_id = ?1 ORDER BY e.created_at",
      projectId,
    );
    const attempt = (e: Row, ms: number | null = null): MetricSource => ({ kind: 'execution', id: e.id as string, projectId: e.project_id as string, label: tr`T-${e.number} ${e.title} · tentative ${e.attempt}`, detail: AGENT_NAMES[e.agent as 'claude'], ms });
    const ended = executions.filter((e) => e.ended_at && inside(e.ended_at));
    const attempts = (label: string, ...status: string[]): Group => ({ label, sources: ended.filter((e) => status.includes(e.status as string)).map((e) => attempt(e)) });

    const cycles = finished.map((t) => ({ t, start: steps(t).find((h) => h.to_status === 'In Progress') })).map(({ t, start }) => ({ t, // An answer given in the chat starts and ends at once: that is not a duration.
      ms: start && start.at !== accepted(t)!.at ? time(accepted(t)!.at) - time(start.at) : null }));
    const measured = cycles.filter((c) => c.ms !== null);

    const reviews = this.all('SELECT r.* FROM reviews r WHERE ?1 IS NULL OR r.project_id = ?1 ORDER BY r.number', projectId);
    const tried = tasks.filter((t) => ended.some((e) => e.task_id === t.id));
    const reworked = (t: Row) => {
      const count = executions.filter((e) => e.task_id === t.id).length;
      const refused = reviews.filter((r) => r.task_id === t.id && r.result !== 'Approved').length;
      return count > 1 || refused ? `${plural(count, tr('tentative'))}${refused ? tr`, ${refused} {0|revue|revues} demandant une reprise` : ''}` : null;
    };

    const blocked = tasks
      .map((t) => {
        let ms = 0;
        steps(t).forEach((h, i, list) => {
          if (h.to_status !== 'Blocked') return;
          const end = list[i + 1] ? time(list[i + 1]!.at) : now;
          ms += Math.max(0, end - Math.max(time(h.at), from));
        });
        return { t, ms };
      })
      .filter((b) => b.ms > 0);

    const worked = RUNNERS.map((agent): Group => ({
      label: AGENT_NAMES[agent],
      sources: executions
        .filter((e) => e.agent === agent && e.started_at && (!e.ended_at || inside(e.ended_at)))
        // The end of these is the moment Atlas noticed, not the moment the agent stopped.
        .filter((e) => e.status !== 'Interrupted' && e.status !== 'Unknown')
        .map((e) => attempt(e, (e.ended_at ? time(e.ended_at) : now) - Math.max(time(e.started_at), from))),
    }));
    const unreliable: Group = { label: tr('Non comptées : durée incertaine'), sources: ended.filter((e) => e.started_at && (e.status === 'Interrupted' || e.status === 'Unknown')).map((e) => attempt(e)) };
    const sum = (groups: Group[]) => groups.flatMap((g) => g.sources).reduce((n, s) => n + (s.ms ?? 0), 0);

    const covered = (t: Row) => accepted(t)!.overridden === 0;
    const total = (groups: Group[]) => groups.reduce((n, g) => n + g.sources.length, 0);
    const plan = this.planChanges(projectId, inside);

    return {
      since: days ? new Date(from).toISOString() : null,
      metrics: [
        metric('throughput', tr('Tâches terminées'), tr('Tâches acceptées pendant la période et toujours terminées.'), 'count', finished.length, [{ label: tr('Terminées'), sources: finished.map((t) => taskSource(t)) }]),
        metric('cycle', tr('Durée d’une tâche'), tr('Médiane du temps entre le premier passage « En cours » et la dernière acceptation. Le temps d’attente est compris.'), 'duration', measured.length ? median(measured.map((c) => c.ms!)) : null, [
          { label: tr('Mesurées'), sources: measured.map((c) => taskSource(c.t, null, c.ms)) },
          { label: tr('Non mesurées : jamais passées « En cours »'), sources: cycles.filter((c) => c.ms === null).map((c) => taskSource(c.t)) },
        ]),
        share('success', tr('Tentatives réussies'), tr('Tentatives allées au bout ÷ tentatives ayant un résultat clair. C’est une réussite technique : seule ta revue accepte le travail.'), attempts(tr('Allées au bout'), 'Completed'), [attempts(tr('En échec'), 'Failed'), attempts(tr('Délai dépassé'), 'Timed Out')], [attempts(tr('Non comptées : arrêtées'), 'Cancelled'), attempts(tr('Non comptées : interrompues ou incertaines'), 'Interrupted', 'Unknown')]),
        share('rework', tr('Tâches reprises'), tr('Tâches ayant demandé plus d’une tentative ou une correction ÷ tâches sur lesquelles un agent a travaillé pendant la période.'), { label: tr('Reprises'), sources: tried.filter((t) => reworked(t)).map((t) => taskSource(t, reworked(t))) }, [{ label: tr('Du premier coup, jusqu’ici'), sources: tried.filter((t) => !reworked(t)).map((t) => taskSource(t)) }]),
        metric('blocked', tr('Temps bloqué'), tr('Somme du temps passé « Bloquée » pendant la période, blocages en cours compris.'), 'duration', tasks.length ? blocked.reduce((n, b) => n + b.ms, 0) : null, [{ label: tr('Tâches bloquées'), sources: blocked.map((b) => taskSource(b.t, b.t.status === 'Blocked' ? tr('encore bloquée') : null, b.ms)) }]),
        metric('agents', tr('Temps de travail des agents'), tr('Somme des durées, du démarrage à la fin de chaque tentative. Les tentatives interrompues ou incertaines ne sont pas comptées.'), 'duration', total(worked) ? sum(worked) : null, [...worked, unreliable]),
        metric('stability', tr('Changements du plan approuvé'), tr('Tâches approuvées puis modifiées, annulées ou remises en réserve, et tâches approuvées après coup, depuis la première tentative d’un agent sur le projet.'), 'count', plan && total(plan), plan ?? []),
        share('evidence', tr('Tâches terminées avec preuve'), tr('Tâches terminées avec une revue complète ou une preuve ÷ tâches terminées pendant la période.'), { label: tr('Avec preuve'), sources: finished.filter(covered).map((t) => taskSource(t)) }, [{ label: tr('Acceptées malgré un manque'), sources: finished.filter((t) => !covered(t)).map((t) => taskSource(t, accepted(t)!.reason as string | null)) }]),
      ],
    };
  }

  /** Null while no agent has worked: a plan still being prepared is meant to change. */
  private planChanges(projectId: string | undefined, inside: (iso: unknown) => boolean): Group[] | null {
    const starts = new Map(this.all("SELECT e.project_id, min(e.created_at) AS at FROM executions e JOIN projects p ON p.id = e.project_id WHERE ?1 IS NULL AND p.status <> 'Archived' OR e.project_id = ?1 GROUP BY e.project_id", projectId).map((r) => [r.project_id, time(r.at)]));
    if (!starts.size) return null;
    const events = this.all(`SELECT * FROM audit_events WHERE (?1 IS NULL OR project_id = ?1) AND action IN ('task.updated', 'task.moved', 'task.approved') ORDER BY id`, projectId).filter((e) => inside(e.at) && time(e.at) > (starts.get(e.project_id) ?? Infinity));
    const group = (label: string, wanted: (before: Record<string, unknown>, after: Record<string, unknown>, action: string) => boolean): Group => ({
      label,
      sources: events
        .filter((e) => wanted(JSON.parse((e.before as string) ?? '{}'), JSON.parse((e.after as string) ?? '{}'), e.action as string))
        .map((e) => ({ kind: 'task', id: e.object_id as string, projectId: e.project_id as string, label: e.object_label as string, detail: null, ms: null })),
    });
    return [
      group(tr('Contenu modifié'), (before, _, action) => action === 'task.updated' && before.approved === true),
      group(tr('Annulées ou remises en réserve'), (before, after, action) => action === 'task.moved' && APPROVED.includes(before.taskStatus as TaskStatus) && (after.taskStatus === 'Cancelled' || after.taskStatus === 'Backlog')),
      group(tr('Approuvées après coup'), (_, __, action) => action === 'task.approved'),
    ];
  }

  dashboard({ projectId }: z.output<typeof dashboardQuerySchema>): Dashboard {
    const projects = this.all("SELECT * FROM projects p WHERE ?1 IS NULL AND p.status <> 'Archived' OR p.id = ?1 ORDER BY p.updated_at DESC, p.rowid DESC", projectId);
    const names = new Map(projects.map((p) => [p.id, p.name as string]));
    const tasks = (this.all('SELECT * FROM tasks WHERE ?1 IS NULL OR project_id = ?1 ORDER BY number', projectId) as (Row & { status: TaskStatus })[]).filter((t) => names.has(t.project_id!));
    const of = (t: Row): MetricSource => ({ kind: 'task', id: t.id as string, projectId: t.project_id as string, label: `T-${t.number} ${t.title}`, detail: projectId ? null : names.get(t.project_id!)!, ms: null });
    const milestones = this.all('SELECT * FROM milestones WHERE ?1 IS NULL OR project_id = ?1 ORDER BY target_date IS NULL, target_date, position', projectId)
      .filter((m) => names.has(m.project_id!))
      .map((m) => ({ id: m.id as string, projectId: m.project_id as string, projectName: names.get(m.project_id!)!, title: m.title as string, targetDate: m.target_date as string | null, ...progressOf(tasks.filter((t) => t.milestone_id === m.id)) }));

    const signals: Signal[] = [];
    const open = tasks.filter((t) => t.status !== 'Done' && t.status !== 'Cancelled');
    for (const t of open) {
      if (t.status === 'Blocked') signals.push({ kind: 'blocked', text: tr`Bloquée : ${t.blocked_reason}`, source: of(t) });
      // Only the latest result of each check, on the latest commit checked.
      const checks = this.db.sql.prepare('SELECT name, status FROM check_runs c WHERE preview = 0 AND task_id = ?1 AND commit_hash = (SELECT commit_hash FROM check_runs WHERE preview = 0 AND task_id = ?1 ORDER BY rowid DESC LIMIT 1) AND rowid = (SELECT max(rowid) FROM check_runs x WHERE x.preview = 0 AND x.task_id = ?1 AND x.commit_hash = c.commit_hash AND x.name = c.name)').all(t.id!);
      const failed = checks.filter((c) => c.status === 'Failed' || c.status === 'Timed Out').map((c) => c.name);
      if (failed.length) signals.push({ kind: 'check', text: tr`Vérification en échec : ${failed.join(', ')}`, source: of(t) });
      const review = this.db.sql.prepare('SELECT result FROM reviews WHERE task_id = ? ORDER BY number DESC LIMIT 1').get(t.id!);
      if (review) signals.push({ kind: 'review', text: review.result === 'Rejected' ? tr('Travail refusé à la dernière revue') : review.result === 'Approved' ? tr('Rouverte après avoir été acceptée') : tr('Corrections demandées à la dernière revue'), source: of(t) });
      const last = this.db.sql.prepare('SELECT status FROM executions WHERE task_id = ? ORDER BY attempt DESC LIMIT 1').get(t.id!);
      if (last?.status === 'Unknown') signals.push({ kind: 'uncertain', text: tr('Le résultat de la dernière tentative est incertain'), source: of(t) });
      if (t.risk === 'high' && t.approved_at) signals.push({ kind: 'risk', text: tr('Tâche à risque élevé, encore ouverte'), source: of(t) });
    }
    for (const m of milestones) if (m.targetDate && m.targetDate < today() && m.done < m.total) signals.push({ kind: 'late', text: tr`Date dépassée : ${m.total - m.done} {0|tâche|tâches} à finir`, source: { kind: 'milestone', id: m.id, projectId: m.projectId, label: m.title, detail: projectId ? null : m.projectName, ms: null } });
    const order: Signal['kind'][] = ['blocked', 'check', 'uncertain', 'review', 'late', 'risk'];
    return {
      projects: projects.map((p) => ({ id: p.id as string, name: p.name as string, status: p.status as ProjectStatus, ...progressOf(tasks.filter((t) => t.project_id === p.id)) })),
      milestones, signals: signals.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    };
  }
}

@Controller('api')
export class MetricsController {
  constructor(@Inject(MetricsService) private readonly service: MetricsService) {}
  @Get('metrics')
  metrics(@Query(new ZodPipe(metricsQuerySchema)) q: z.output<typeof metricsQuerySchema>) {
    return this.service.metrics(q);
  }
  @Get('dashboard')
  dashboard(@Query(new ZodPipe(dashboardQuerySchema)) q: z.output<typeof dashboardQuerySchema>) {
    return this.service.dashboard(q);
  }
}
