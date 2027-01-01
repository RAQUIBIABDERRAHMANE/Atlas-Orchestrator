import { randomUUID } from 'node:crypto';
import { Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { type AllowedCommand, answerCommandSchema, type CommandRequest, later, type Project, type Runner, tr } from '@atlas/shared';
import type { z } from 'zod';
import type { Answer } from './adapters/types.js';
import { problemWith } from './adapters/claude-guard.js';
import { Audit } from './audit.js';
import { Database } from './database.js';
import { ZodPipe } from './http.js';
import { Live } from './live.js';
import { Projects } from './projects.js';
import { redactLog } from './redact.js';

/** Why a command is allowed: it is one of the project's own checks. The agent may have changed what it runs. */
export const CHECK = later('vérification du projet');
export const ATLAS_PORTS = Symbol('ATLAS_PORTS');
type Row = Record<string, string | number | null>;

/** Programs that only read, with the options that would make them write or start something else. */
const READERS: Record<string, RegExp | null> = {
  ls: null, pwd: null, cat: null, head: null, tail: /^(-f|-F|--follow.*|--retry)$/, wc: null, grep: null, stat: null, file: /^(-C|--compile)$/, basename: null, dirname: null, true: null, echo: null, diff: null, cmp: null, nl: null,
  find: /^-(exec|execdir|ok|okdir|delete|fls|fprint.*)$/, rg: /^(--pre.*|--hostname-bin.*|-z|--search-zip)$/, tree: /^(-o.*|--output.*)$/, uniq: null, cut: null,
};
const GIT_READS = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'ls-tree', 'rev-parse', 'blame', 'describe', 'shortlog']);
const VERSION = /^(node|npm|pnpm|yarn|git|python|python3|tsc)$/;

/** True for a command made only of simple reads. Anything unusual is not simple, and the owner is asked. */
export function isSimpleRead(command: string): boolean {
  // Variables, substitutions, redirections, escapes, groups and background work.
  if (/[$`<>\\(){}\r\n#!]/.test(command) || /(^|[^&])&([^&]|$)/.test(command)) return false;
  const quoted = command.match(/"[^"]*"|'[^']*'/g) ?? [];
  if (quoted.some((q) => /[|;&]/.test(q)) || /["']/.test(command.replace(/"[^"]*"|'[^']*'/g, ''))) return false;
  // Only the copy: relative paths, or a drive that the guard has already compared with it.
  if (/(^|[\s="'])(~|\/(?![a-zA-Z](\/|[\s"']|$)))/.test(command)) return false;
  return command.split(/&&|\|\||[|;]/).every((part) => {
    const [program = '', ...args] = (part.trim().match(/(?:"[^"]*"|'[^']*'|[^\s"'])+/g) ?? []).map((w) => w.replace(/["']/g, ''));
    if (program === 'git') return GIT_READS.has(args[0] ?? '') && !args.some((a) => /^(--output.*|-O.*|--ext-diff|--textconv|--no-index|--open-files-in-pager.*|--show-signature)$/.test(a));
    if (VERSION.test(program)) return args.length === 1 && /^(--version|-v|version)$/.test(args[0]!);
    if (program === 'cd') return args.length <= 1;
    if (!Object.hasOwn(READERS, program)) return false;
    // `uniq a b` writes b.
    if (program === 'uniq' && args.filter((a) => !a.startsWith('-')).length > 1) return false;
    return !args.some((a) => READERS[program]?.test(a));
  });
}

const RISKS: [RegExp, string][] = [
  [/\b(npm|pnpm|yarn|bun)\s+(-\S+\s+)*(i|ci|install|add|update|upgrade|create|init|exec|dlx)\b|\b(npx|bunx|pnpx)\b|\b(pip3?|pipx|uv|poetry|gem|cargo|composer|go|dotnet)\s+(-\S+\s+)*(install|add|get|sync|update|create|restore)\b|\bpip\b.*\binstall\b/i, later('Installe des bibliothèques depuis Internet. Elles peuvent exécuter leur propre code sur ton PC.')],
  [/\b(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b|\bgit\s+(clone|fetch|pull|submodule)\b|https?:\/\/(?!localhost|127\.)/i, later('Utilise Internet.')],
  [/\b(rm|rmdir|del|rd|remove-item|unlink|shred)\b|\bfind\b.*-delete/i, later('Supprime des fichiers.')],
  [/\b(npm|pnpm|yarn|bun)\s+(run|test|t|start)\b|\b(node|deno|bun|python3?|py|ruby|php|perl|tsx|ts-node|vitest|jest|mocha|pytest|playwright|make|cargo\s+(run|test|build)|go\s+(run|test)|dotnet\s+(run|test|build))\b|(^|[;&|(]\s*)\.\/|\b(ba|z)?sh\b/i, later('Lance du code que l’agent a pu écrire, avec tes droits.')],
];
export const warningsFor = (command: string) => RISKS.filter(([risk]) => risk.test(command)).map(([, text]) => tr(text));

/** Asks the owner before an agent runs a command, and remembers what they allow for good. An answer comes only from the owner's own page. */
@Injectable()
export class Commands {
  private readonly waiting = new Map<string, (a: Answer) => void>();

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Live) private readonly pages: Live,
    @Inject(ATLAS_PORTS) private readonly ports: number[],
  ) {}

  /** The answer Atlas already knows; null when only the owner can say. */
  known(project: Project, command: string, cwd: string): (Answer & { why: string }) | null {
    const problem = problemWith(command, { cwd, ports: this.ports.map(String) });
    if (problem) return { allowed: false, reason: tr`Refusé par Atlas : ${problem}`, why: problem };
    const yes = (why: string) => ({ allowed: true, reason: '', why });
    const text = command.trim();
    if (isSimpleRead(text)) return yes(tr('simple lecture'));
    if (this.db.sql.prepare('SELECT 1 FROM allowed_commands WHERE project_id = ? AND command = ? AND withdrawn_at IS NULL').get(project.id, text)) return yes(tr('autorisée pour ce projet'));
    if (project.checks.some((c) => c.command.trim() === text)) return yes(tr(CHECK));
    return null;
  }

  ask(from: { projectId: string; taskId: string; executionId: string }, command: string, purpose: string): { id: string; answer: Promise<Answer> } {
    const id = randomUUID();
    const shown = redactLog(command);
    this.db.sql
      .prepare('INSERT INTO command_requests (id, project_id, task_id, execution_id, command, purpose, warnings, masked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, from.projectId, from.taskId, from.executionId, shown, redactLog(purpose).slice(0, 1000), JSON.stringify(warningsFor(command)), shown === command ? 0 : 1, new Date().toISOString());
    const answer = new Promise<Answer>((resolve) => this.waiting.set(id, resolve));
    this.pages.changed();
    return { id, answer };
  }

  /** The agent is gone or no longer waits. Without an id, everything a previous Atlas left. */
  expire(where: { executionId: string } | { id: string } | null) {
    if (!this.db.sql.isOpen) return;
    const [column, value] = where ? (Object.entries({ execution_id: 'executionId' in where ? where.executionId : undefined, id: 'id' in where ? where.id : undefined }).find(([, v]) => v) as [string, string]) : ['1', 1];
    for (const { id } of this.db.sql.prepare(`SELECT id FROM command_requests WHERE status = 'Waiting' AND ${column} = ?`).all(value)) {
      this.db.sql.prepare("UPDATE command_requests SET status = 'Expired', answered_at = ? WHERE id = ?").run(new Date().toISOString(), id!);
      this.waiting.delete(id as string);
    }
    this.pages.changed();
  }

  list(projectId?: string): CommandRequest[] {
    return (
      this.db.sql
        .prepare(
          `SELECT c.*, t.number, t.title, p.name, e.agent FROM command_requests c JOIN tasks t ON t.id = c.task_id JOIN projects p ON p.id = c.project_id JOIN executions e ON e.id = c.execution_id
           WHERE c.status = 'Waiting' AND (?1 IS NULL OR c.project_id = ?1) ORDER BY c.rowid`,
        )
        .all(projectId ?? null) as Row[]
    ).map((r) => ({
      id: r.id as string, projectId: r.project_id as string, projectName: r.name as string, taskId: r.task_id as string, taskNumber: r.number as number, taskTitle: r.title as string, executionId: r.execution_id as string, agent: r.agent as Runner,
      command: r.command as string, purpose: r.purpose as string, warnings: JSON.parse(r.warnings as string), masked: r.masked === 1, createdAt: r.created_at as string,
    }));
  }

  answer(id: string, { answer, note }: z.output<typeof answerCommandSchema>): CommandRequest[] {
    const allowed = answer !== 'refuse';
    const projectId = this.db.transaction(() => {
      const r = this.db.sql.prepare('SELECT c.*, t.number, t.title FROM command_requests c JOIN tasks t ON t.id = c.task_id WHERE c.id = ?').get(id) as Row | undefined;
      if (!r) throw new NotFoundException(tr("Cette demande n'existe pas."));
      if (r.status !== 'Waiting' || !this.waiting.has(id)) throw new ConflictException(tr('Cette demande n’attend plus de réponse.'));
      if (answer === 'always' && r.masked) throw new ConflictException(tr('Cette commande semble contenir un mot de passe : autorise-la une fois seulement.'));
      const now = new Date().toISOString();
      const project = this.projects.getOpen(r.project_id as string);
      this.db.sql.prepare('UPDATE command_requests SET status = ?, remembered = ?, note = ?, answered_at = ? WHERE id = ?').run(allowed ? 'Allowed' : 'Refused', answer === 'always' ? 1 : 0, allowed ? '' : redactLog(note), now, id);
      if (answer === 'always') this.db.sql.prepare('INSERT INTO allowed_commands (id, project_id, command, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING').run(randomUUID(), project.id, (r.command as string).trim(), now);
      this.audit.record(
        { action: allowed ? 'command.allowed' : 'command.refused', objectType: 'command', objectId: id, objectLabel: `T-${r.number} ${r.title}`, projectId: project.id, before: null, after: { command: r.command, ...(answer === 'always' && { always: true }), ...(!allowed && note && { reason: note }) } },
        now,
      );
      return project.id;
    });
    this.waiting.get(id)!({ allowed, reason: allowed ? '' : tr`Refusé par le propriétaire : ${note || tr('il ne veut pas de cette commande.')} Ne la relance pas et ne la contourne pas : suis sa consigne ou continue autrement.` });
    this.waiting.delete(id);
    this.pages.changed();
    return this.list(projectId);
  }

  allowed(projectId: string): AllowedCommand[] {
    this.projects.get(projectId);
    return this.db.sql.prepare('SELECT id, command, created_at FROM allowed_commands WHERE project_id = ? AND withdrawn_at IS NULL ORDER BY rowid').all(projectId).map((r) => ({ id: r.id as string, command: r.command as string, createdAt: r.created_at as string }));
  }

  withdraw(id: string): AllowedCommand[] {
    return this.db.transaction(() => {
      const r = this.db.sql.prepare('SELECT * FROM allowed_commands WHERE id = ?').get(id) as Row | undefined;
      if (!r) throw new NotFoundException(tr("Cette autorisation n'existe pas."));
      if (!r.withdrawn_at) {
        const now = new Date().toISOString();
        this.db.sql.prepare('UPDATE allowed_commands SET withdrawn_at = ? WHERE id = ?').run(now, id);
        this.audit.record({ action: 'command.withdrawn', objectType: 'command', objectId: id, objectLabel: (r.command as string).slice(0, 120), projectId: r.project_id as string, before: { command: r.command }, after: null }, now);
      }
      return this.allowed(r.project_id as string);
    });
  }
}

const Id = () => Param('id', ParseUUIDPipe);

@Controller('api')
export class CommandsController {
  constructor(@Inject(Commands) private readonly commands: Commands) {}
  @Get('commands')
  list(@Query('projectId', new ParseUUIDPipe({ optional: true })) projectId?: string) {
    return this.commands.list(projectId);
  }
  @Post('commands/:id/answer')
  @HttpCode(200)
  answer(@Id() id: string, @Body(new ZodPipe(answerCommandSchema)) b: z.output<typeof answerCommandSchema>) {
    return this.commands.answer(id, b);
  }
  @Get('projects/:id/allowed-commands')
  allowed(@Id() id: string) {
    return this.commands.allowed(id);
  }
  @Post('allowed-commands/:id/withdraw')
  @HttpCode(200)
  withdraw(@Id() id: string) {
    return this.commands.withdraw(id);
  }
}
