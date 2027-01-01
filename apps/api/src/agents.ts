import { Controller, ConflictException, Get, HttpCode, Inject, Injectable, NotFoundException, Param, Post } from '@nestjs/common';
import { type Agent, type AgentInfo, type Diagnostic, inThisLanguage, isRunner, type Runner, RUNNERS, tr } from '@atlas/shared';
import type { Adapter } from './adapters/types.js';
import { Audit } from './audit.js';
import { Database } from './database.js';
import { redact } from './redact.js';
import { SettingsService } from './settings.js';

export const ADAPTERS = Symbol('ADAPTERS');
type Row = Record<string, string | number | null>;
const FRESH_MS = 30 * 60_000;

const ANTIGRAVITY: AgentInfo = {
  id: 'antigravity', name: 'Antigravity', available: false, ready: false, executable: null, version: null, minimumVersion: null, testedVersion: '1.6.4', checkedAt: null, diagnostics: [], models: [], capabilities: [],
  get unavailableReason() { return tr('Pas encore intégré : tu l’as placé en dernier. À chaque lancement, il démarre aussi tous les serveurs MCP de ta configuration.'); },
  containment: '', defaults: { model: null, effort: null }, heldUntil: null, heldReason: null,
};

@Injectable()
export class Agents {
  private readonly checking = new Map<Runner, Promise<void>>();

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(ADAPTERS) private readonly adapters: Record<Runner, Adapter>,
  ) {}

  adapter = (id: Runner) => this.adapters[id];

  list(): AgentInfo[] {
    return [...RUNNERS.map((id) => this.info(id)), ANTIGRAVITY];
  }

  info(id: Runner): AgentInfo {
    const a = this.adapters[id];
    const row = this.db.sql.prepare('SELECT * FROM agent_states WHERE agent = ?').get(id) as Row | undefined;
    const s = this.settings.get().values;
    const held = !!row?.held_until && (row.held_until as string) > new Date().toISOString();
    return {
      id, name: a.name, available: true, unavailableReason: null, minimumVersion: a.minimumVersion, testedVersion: a.testedVersion, capabilities: a.capabilities, containment: a.containment,
      ready: row?.ready === 1, executable: (row?.executable as string) ?? null, version: (row?.version as string) ?? null, checkedAt: (row?.checked_at as string) ?? null,
      diagnostics: row ? (JSON.parse(row.diagnostics as string) as Diagnostic[]).map((d) => ({ ...d, label: inThisLanguage(d.label), detail: inThisLanguage(d.detail) })) : [], models: a.models ?? (row ? JSON.parse(row.models as string) : []),
      defaults: id === 'claude' ? { model: s.claudeModel, effort: s.claudeEffort } : { model: s.codexModel, effort: s.codexEffort },
      heldUntil: held ? (row!.held_until as string) : null, heldReason: held ? (row!.held_reason as string) : null,
    };
  }

  /** Why this agent cannot start now; null when it can. */
  problem(agent: Agent | null): string | null {
    if (agent === null) return tr('Choisis d’abord l’agent de cette tâche.');
    if (agent === 'owner') return tr('Cette tâche t’est confiée : aucun agent ne la lance.');
    if (!isRunner(agent)) return tr`${ANTIGRAVITY.name} n’est pas encore intégré à Atlas.`;
    const info = this.info(agent);
    if (info.ready) return null;
    const failed = info.diagnostics.find((d) => !d.ok);
    return tr`${info.name} n’est pas prêt${failed ? ` : ${failed.label.toLowerCase()}. ${failed.detail}` : tr('. Vérifie-le dans la page Agents.')}`;
  }

  /** Checks again unless a good result is recent. */
  async ensure(id: Runner) {
    const { ready, checkedAt } = this.info(id);
    if (!ready || !checkedAt || Date.now() - Date.parse(checkedAt) > FRESH_MS) await this.check(id);
  }

  check(id: Runner): Promise<void> {
    const running = this.checking.get(id) ?? this.runCheck(id).finally(() => this.checking.delete(id));
    this.checking.set(id, running);
    return running;
  }

  private async runCheck(id: Runner) {
    const result = await this.adapters[id].check().catch((error: unknown) => ({
      ready: false, version: null, executable: '', models: [],
      diagnostics: [{ label: tr('Vérification'), ok: false, detail: redact(error instanceof Error ? error.message : String(error)).slice(0, 300) }],
    }));
    if (!this.db.sql.isOpen) return;
    this.db.sql
      .prepare(
        `INSERT INTO agent_states (agent, ready, version, executable, diagnostics, models, checked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (agent) DO UPDATE SET ready = ?2, version = ?3, executable = ?4, diagnostics = ?5, models = ?6, checked_at = ?7`,
      )
      .run(id, result.ready ? 1 : 0, result.version, result.executable, redact(JSON.stringify(result.diagnostics)), JSON.stringify(result.models), new Date().toISOString());
  }

  /** Nothing new starts with this agent before `until`. */
  hold(id: Runner, until: string, reason: string) {
    this.db.sql.prepare("INSERT INTO agent_states (agent, held_until, held_reason) VALUES (?1, ?2, ?3) ON CONFLICT (agent) DO UPDATE SET held_until = ?2, held_reason = ?3").run(id, until, reason);
  }
  lift(id: Runner) {
    this.db.transaction(() => {
      const { heldUntil, heldReason, name } = this.info(id);
      if (!heldUntil) throw new ConflictException(tr('Cet agent n’est pas en attente.'));
      this.db.sql.prepare('UPDATE agent_states SET held_until = NULL, held_reason = NULL WHERE agent = ?').run(id);
      this.audit.record({ action: 'runtime.resumed', objectType: 'runtime', objectId: id, objectLabel: name, projectId: null, before: { reason: heldReason }, after: null }, new Date().toISOString());
    });
  }
}

const runner = (id: string): Runner => {
  if (!isRunner(id as Agent)) throw new NotFoundException(tr("Cet agent n'existe pas."));
  return id as Runner;
};

@Controller('api/agents')
export class AgentsController {
  constructor(@Inject(Agents) private readonly agents: Agents) {}
  @Get()
  list() {
    return this.agents.list();
  }
  @Post(':id/check')
  @HttpCode(200)
  async check(@Param('id') id: string) {
    await this.agents.check(runner(id));
    return this.agents.info(runner(id));
  }
  @Post(':id/lift')
  @HttpCode(200)
  lift(@Param('id') id: string) {
    this.agents.lift(runner(id));
    return this.agents.info(runner(id));
  }
}
