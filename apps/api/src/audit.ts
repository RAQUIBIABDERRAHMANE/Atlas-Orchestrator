import { Controller, Get, Inject, Injectable, Query } from '@nestjs/common';
import { type AuditAction, type AuditEvent, type AuditPage, auditQuerySchema } from '@atlas/shared';
import type { z } from 'zod';
import { Database } from './database.js';
import { ZodPipe } from './http.js';

type Values = Record<string, unknown>;

/** Keeps only the fields that differ, so an audit entry shows the change and nothing else. */
export function changes(before: Values, after: Values): { before: Values; after: Values } | null {
  const keys = Object.keys(after).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  if (!keys.length) return null;
  const pick = (v: Values) => Object.fromEntries(keys.map((k) => [k, v[k] ?? null]));
  return { before: pick(before), after: pick(after) };
}

@Injectable()
export class Audit {
  private readonly listeners: ((event: Pick<AuditEvent, 'action' | 'projectId'>) => void)[] = [];
  constructor(@Inject(Database) private readonly db: Database) {}

  /** `then` is called while the change is not committed yet: it must only plan work for later. */
  onRecord(then: (event: Pick<AuditEvent, 'action' | 'projectId'>) => void) {
    this.listeners.push(then);
  }

  /** Call inside the transaction that makes the change. */
  record(event: Omit<AuditEvent, 'id' | 'at' | 'actor'> & { actor?: AuditEvent['actor'] }, at: string) {
    const json = (v: Values | null) => (v ? JSON.stringify(v) : null);
    this.db.sql
      .prepare('INSERT INTO audit_events (at, actor, action, object_type, object_id, object_label, project_id, "before", "after") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(at, event.actor ?? 'owner', event.action, event.objectType, event.objectId, event.objectLabel, event.projectId, json(event.before), json(event.after));
    for (const listener of this.listeners) listener(event);
  }

  list(query: z.output<typeof auditQuerySchema>): AuditPage {
    const { projectId = null, action = null, before = null, limit } = query;
    const rows = this.db.sql
      .prepare('SELECT * FROM audit_events WHERE (:p IS NULL OR project_id = :p) AND (:a IS NULL OR action = :a) AND (:b IS NULL OR id < :b) ORDER BY id DESC LIMIT :n')
      .all({ p: projectId, a: action, b: before, n: limit + 1 });
    const events = rows.slice(0, limit).map(
      (r): AuditEvent => ({
        id: r.id as number,
        at: r.at as string,
        actor: r.actor as AuditEvent['actor'],
        action: r.action as AuditAction,
        objectType: r.object_type as AuditEvent['objectType'],
        objectId: r.object_id as string,
        objectLabel: r.object_label as string,
        projectId: r.project_id as string | null,
        before: r.before ? JSON.parse(r.before as string) : null,
        after: r.after ? JSON.parse(r.after as string) : null,
      }),
    );
    return { events, nextCursor: rows.length > limit ? events.at(-1)!.id : null };
  }
}

@Controller('api/audit')
export class AuditController {
  constructor(@Inject(Audit) private readonly audit: Audit) {}
  @Get()
  list(@Query(new ZodPipe(auditQuerySchema)) query: z.output<typeof auditQuerySchema>) {
    return this.audit.list(query);
  }
}
