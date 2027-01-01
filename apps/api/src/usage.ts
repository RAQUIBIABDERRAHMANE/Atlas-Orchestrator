import { Controller, Get, Inject, Injectable, Query } from '@nestjs/common';
import { type Usage, type UsageLine, type UsageTotal, type UsageWho, metricsQuerySchema } from '@atlas/shared';
import type { z } from 'zod';
import { Database } from './database.js';
import { ZodPipe } from './http.js';

type Row = Record<string, string | number | null>;

/** The day on this PC, as YYYY-MM-DD. */
const dayOf = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
const nothing = (): UsageTotal => ({ input: 0, cached: 0, output: 0, sessions: 0, unknown: 0 });
const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : 0);

/** What the agents declared, added up when asked. Nothing is estimated: a session that declared nothing is counted apart. */
@Injectable()
export class UsageService {
  constructor(@Inject(Database) private readonly db: Database) {}

  get({ projectId, days }: z.output<typeof metricsQuerySchema>): Usage {
    // Whole days: today and the ones before.
    const now = new Date();
    const from = days ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1) : null;
    // Archived projects count too: what they used was used. A session that never started used nothing.
    const rows = this.db.sql
      .prepare(
        `SELECT s.*, p.name, p.status = 'Archived' AS archived FROM (
           SELECT project_id, agent AS who, usage, ended_at FROM executions WHERE started_at IS NOT NULL AND ended_at IS NOT NULL
           UNION ALL
           SELECT project_id, 'atlas' AS who, usage, ended_at FROM runs WHERE started_at IS NOT NULL AND ended_at IS NOT NULL
         ) s JOIN projects p ON p.id = s.project_id
         WHERE (?1 IS NULL OR s.project_id = ?1) AND (?2 IS NULL OR s.ended_at >= ?2)`,
      )
      .all(projectId ?? null, from?.toISOString() ?? null) as Row[];

    const total = nothing();
    const projects = new Map<string, UsageLine & { name: string; archived: boolean }>();
    const agents = new Map<string, UsageLine>();
    const perDay = new Map<string, UsageLine>();
    for (const r of rows) {
      const used = r.usage ? (JSON.parse(r.usage as string) as Record<string, unknown>) : null;
      const line = <T extends UsageLine>(all: Map<string, T>, id: string, extra: Omit<T, keyof UsageLine>) => all.get(id) ?? all.set(id, { id, ...nothing(), ...extra } as T).get(id)!;
      const into: UsageTotal[] = [
        total,
        line(projects, r.project_id as string, { name: r.name as string, archived: r.archived === 1 }),
        line(agents, r.who as string, {}),
        line(perDay, dayOf(new Date(r.ended_at as string)), {}),
      ];
      const known = typeof used?.inputTokens === 'number' && typeof used.outputTokens === 'number';
      for (const t of into) {
        t.sessions++;
        if (!known) t.unknown++;
        else {
          t.input += count(used!.inputTokens);
          t.cached += count(used!.cachedTokens);
          t.output += count(used!.outputTokens);
        }
      }
    }
    const most = (a: UsageTotal, b: UsageTotal) => b.input + b.output - (a.input + a.output) || b.sessions - a.sessions;
    return {
      since: from?.toISOString() ?? null,
      total,
      projects: [...projects.values()].sort(most),
      agents: [...agents.values()].sort(most) as (UsageLine & { id: UsageWho })[],
      days: [...perDay.values()].sort((a, b) => b.id.localeCompare(a.id)),
    };
  }
}

@Controller('api/usage')
export class UsageController {
  constructor(@Inject(UsageService) private readonly usage: UsageService) {}
  @Get()
  get(@Query(new ZodPipe(metricsQuerySchema)) q: z.output<typeof metricsQuerySchema>) {
    return this.usage.get(q);
  }
}
