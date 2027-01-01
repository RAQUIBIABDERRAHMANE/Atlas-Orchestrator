import { randomUUID } from 'node:crypto';
import { ConflictException, Controller, HttpCode, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { type DocumentType, isActive, type Run, type RunStatus, type Source, tr } from '@atlas/shared';
import type { z } from 'zod';
import type { Block } from './adapters/types.js';
import { Claude } from './claude.js';
import { Database } from './database.js';
import { Projects } from './projects.js';
import { SettingsService } from './settings.js';
import { Slots } from './slots.js';

type Row = Record<string, string | number | null>;

const toRun = (r: Row): Run => ({
  id: r.id as string,
  projectId: r.project_id as string,
  kind: r.kind as Run['kind'],
  conversationId: r.conversation_id as string | null,
  messageId: r.message_id as number | null,
  documentType: r.document_type as DocumentType | null,
  baseVersion: r.base_version as number | null,
  instructions: r.instructions as string,
  replacesRunId: r.replaces_run_id as string | null,
  status: r.status as RunStatus,
  error: r.error as string | null,
  modelRequested: r.model_requested as string,
  effortRequested: r.effort_requested as string,
  modelUsed: r.model_used as string | null,
  sources: JSON.parse(r.sources as string),
  notices: JSON.parse(r.notices as string),
  createdAt: r.created_at as string,
  startedAt: r.started_at as string | null,
  endedAt: r.ended_at as string | null,
});

export interface Prepared {
  system: string;
  prompt: string;
  files?: Block[];
  sources: Source[];
  notices: string[];
}
export interface RunHandler<T extends z.ZodType = z.ZodType> {
  output: T;
  timeoutMs: number;
  prepare(run: Run): Promise<Prepared>;
  /** Stores the answer. Runs in the transaction that completes the run. */
  complete(run: Run, output: z.output<T>, at: string): void;
  /** Values for a new attempt; throws when the attempt no longer makes sense. */
  retry(run: Run): { baseVersion: number | null };
}
export type NewRun =
  | { kind: 'chat'; projectId: string; conversationId: string; messageId: number }
  | { kind: 'document'; projectId: string; documentType: DocumentType; baseVersion: number; instructions: string }
  | { kind: 'plan'; projectId: string; instructions: string; replacesRunId: string | null };

/** A reason to stop that the owner can understand and act on. */
export class RunProblem extends Error {}

/** Durable queue of Atlas's own calls to Claude Code. State is written before anything starts (NFR-003). */
@Injectable()
export class Runs implements OnModuleDestroy {
  private readonly logger = new Logger('Runs');
  private readonly handlers = new Map<Run['kind'], RunHandler>();
  private readonly live = new Map<string, { abort: AbortController; done: Promise<void> }>();
  private state: 'idle' | 'open' | 'closed' = 'idle';

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Claude) private readonly claude: Claude,
    @Inject(Slots) private readonly slots: Slots,
  ) {
    slots.serve(0, () => this.pump());
  }

  handle<T extends z.ZodType>(kind: Run['kind'], handler: RunHandler<T>) {
    this.handlers.set(kind, handler as unknown as RunHandler);
  }

  /** Call once this process owns the port: a second Atlas must not touch the runs of the first. */
  start() {
    this.db.sql
      .prepare("UPDATE runs SET status = 'Interrupted', error = 'Atlas s’est arrêté pendant la réponse.', ended_at = ? WHERE status = 'Running'")
      .run(new Date().toISOString());
    this.state = 'open';
    this.pump();
  }

  get(id: string): Run {
    const row = this.db.sql.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new NotFoundException(tr("Cette exécution n'existe pas."));
    return toRun(row);
  }

  latest(where: { conversationId: string } | { projectId: string; documentType: DocumentType | 'plan' }): Run | null {
    const row =
      'conversationId' in where
        ? this.db.sql.prepare('SELECT * FROM runs WHERE conversation_id = ? ORDER BY rowid DESC LIMIT 1').get(where.conversationId)
        : this.db.sql.prepare("SELECT * FROM runs WHERE project_id = ? AND CASE kind WHEN 'plan' THEN 'plan' ELSE document_type END = ? ORDER BY rowid DESC LIMIT 1").get(where.projectId, where.documentType);
    return row ? toRun(row as Row) : null;
  }

  /** Call inside a transaction, then `pump()` once it is committed. */
  enqueue(run: NewRun, at: string): string {
    const id = randomUUID();
    const { assistantModel, assistantEffort } = this.settings.get().values;
    const doc = run.kind === 'document' ? run : null;
    const chat = run.kind === 'chat' ? run : null;
    this.db.sql
      .prepare('INSERT INTO runs (id, project_id, kind, conversation_id, message_id, document_type, base_version, instructions, replaces_run_id, status, model_requested, effort_requested, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, run.projectId, run.kind, chat?.conversationId ?? null, chat?.messageId ?? null, doc?.documentType ?? null, doc?.baseVersion ?? null, 'instructions' in run ? run.instructions : '', run.kind === 'plan' ? run.replacesRunId : null, 'Queued', assistantModel, assistantEffort, at);
    return id;
  }

  /** Starts queued runs, oldest first, up to the owner's session limit. */
  pump() {
    while (this.state === 'open') {
      const row = this.db.sql.prepare("SELECT id FROM runs WHERE status = 'Queued' ORDER BY rowid LIMIT 1").get();
      if (!row) return;
      const id = row.id as string;
      if (!this.slots.take(id)) return;
      this.db.sql.prepare("UPDATE runs SET status = 'Running', started_at = ? WHERE id = ?").run(new Date().toISOString(), id);
      const abort = new AbortController();
      const done = this.execute(this.get(id), abort.signal)
        .catch((error: unknown) => {
          if (error instanceof RunProblem) return void this.finish(id, 'Failed', error.message, null);
          this.logger.error(error instanceof Error ? error.stack : String(error));
          this.finish(id, 'Failed', tr('Erreur interne d’Atlas. Le détail est dans le journal du serveur.'), null);
        })
        .finally(() => {
          this.live.delete(id);
          this.slots.release(id);
        });
      this.live.set(id, { abort, done });
    }
  }

  cancel(id: string): Run {
    const run = this.get(id);
    if (!isActive(run.status)) throw new ConflictException(tr('Cette exécution est déjà terminée.'));
    this.finish(id, 'Cancelled', tr('Arrêté à ta demande.'), null);
    this.live.get(id)?.abort.abort();
    return this.get(id);
  }

  retry(id: string): Run {
    const next = this.db.transaction(() => {
      const run = this.get(id);
      this.projects.getOpen(run.projectId);
      if (isActive(run.status) || run.status === 'Completed') throw new ConflictException(tr('Cette exécution ne peut pas être relancée.'));
      const where = run.kind === 'chat' ? { conversationId: run.conversationId! } : { projectId: run.projectId, documentType: run.kind === 'plan' ? ('plan' as const) : run.documentType! };
      if (this.latest(where)?.id !== id) throw new ConflictException(tr('Une exécution plus récente existe déjà.'));
      const { baseVersion } = this.handlers.get(run.kind)!.retry(run);
      return this.enqueue({ ...run, baseVersion } as NewRun, new Date().toISOString());
    });
    this.pump();
    return this.get(next);
  }

  /** Runs before the database closes. Queued runs stay queued and start again with Atlas. */
  async onModuleDestroy() {
    this.state = 'closed';
    for (const [id, { abort }] of this.live) {
      this.finish(id, 'Interrupted', tr('Atlas s’est arrêté pendant la réponse.'), null);
      abort.abort();
    }
    await Promise.all([...this.live.values()].map((l) => l.done));
  }

  private async execute(run: Run, signal: AbortSignal) {
    const handler = this.handlers.get(run.kind)!;
    const { system, prompt, files, sources, notices } = await handler.prepare(run);
    if (signal.aborted) return;
    this.db.sql.prepare('UPDATE runs SET sources = ?, notices = ? WHERE id = ?').run(JSON.stringify(sources), JSON.stringify(notices), run.id);
    const result = await this.claude.ask({ system, prompt, files, output: handler.output, model: run.modelRequested, effort: run.effortRequested, timeoutMs: handler.timeoutMs, signal });
    if (!result.ok) {
      this.finish(run.id, result.status, result.error, result.model);
      this.used(run.id, result.usage);
      return;
    }
    this.used(run.id, result.usage);
    this.db.transaction(() => {
      if (!this.finish(run.id, 'Completed', null, result.model)) return; // cancelled meanwhile
      handler.complete(run, result.output, new Date().toISOString());
    });
  }

  /** Kept whatever the outcome: a refused or cancelled answer was paid for too. */
  private used(id: string, usage: Record<string, unknown> | null) {
    if (usage) this.db.sql.prepare('UPDATE runs SET usage = ? WHERE id = ?').run(JSON.stringify(usage), id);
  }

  /** Only a running or queued run can end; the first outcome wins. */
  private finish(id: string, status: RunStatus, error: string | null, model: string | null): boolean {
    const { changes } = this.db.sql
      .prepare("UPDATE runs SET status = ?, error = ?, model_used = ?, ended_at = ? WHERE id = ? AND status IN ('Queued', 'Running')")
      .run(status, error, model, new Date().toISOString(), id);
    return Number(changes) > 0;
  }
}

@Controller('api/runs/:id')
export class RunsController {
  constructor(@Inject(Runs) private readonly runs: Runs) {}
  @Post('cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.cancel(id);
  }
  @Post('retry')
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.runs.retry(id);
  }
}
