import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { later, type RunStatus, tr } from '@atlas/shared';
import { asCommand, childEnv, type Command, killTree } from './processes.js';
import { ADDED } from './adapters/claude.js';
import { type Block, claudeUsage, CREDITS_HINT, needsCredits, userMessage } from './adapters/types.js';
import { redact } from './redact.js';

export function claudeCommand(file = process.env.ATLAS_CLAUDE_PATH): Command {
  const installed = path.join(homedir(), '.local/bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return asCommand(file ?? (existsSync(installed) ? installed : 'claude'));
}

export interface ClaudeRequest<T extends z.ZodType> {
  system: string;
  prompt: string;
  /** Images and PDFs, shown before the prompt. */
  files?: Block[];
  output: T;
  model: string;
  effort: string;
  timeoutMs: number;
  signal: AbortSignal;
}
/** `usage` is what Claude Code declared, also for an answer that failed. */
export type ClaudeResult<T> = { ok: true; output: T; model: string | null; usage: Record<string, unknown> | null } | { ok: false; status: Exclude<RunStatus, 'Queued' | 'Running' | 'Completed'>; error: string; model: string | null; usage: Record<string, unknown> | null };

const MAX_OUTPUT = 20_000_000;
const LOGIN_HINT = later('Claude Code n’est pas connecté. Lance « claude » dans un terminal, connecte-toi, puis réessaie.');

/**
 * Asks Claude Code for one structured answer. It gets no tool, no MCP server and no customisation, so whatever
 * the prompt contains can only influence text (SEC-004, SEC-005).
 */
export class Claude {
  constructor(
    private readonly cli: Command,
    private readonly cwd: string,
  ) {}

  ask<T extends z.ZodType>(request: ClaudeRequest<T>): Promise<ClaudeResult<z.output<T>>> {
    const files = request.files ?? [];
    const { $schema: _, ...schema } = z.toJSONSchema(request.output, { io: 'input' });
    const args = [
      ...this.cli.args,
      '-p', '--output-format', 'stream-json', '--verbose', ...(files.length ? ['--input-format', 'stream-json'] : []),
      '--safe-mode', '--strict-mcp-config', '--tools', '', '--disallowedTools', ADDED,
      '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--no-session-persistence',
      '--model', request.model, '--effort', request.effort,
      '--system-prompt', request.system, '--json-schema', JSON.stringify(schema),
    ];
    return new Promise((resolve) => {
      let model: string | null = null;
      let result: Record<string, unknown> | undefined;
      let stopped: { status: 'Cancelled' | 'Timed Out' | 'Failed'; error: string } | undefined;
      let settled = false;
      const finish = (value: ClaudeResult<z.output<T>>) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        request.signal.removeEventListener('abort', onAbort);
        resolve(value);
      };
      const fail = (status: Exclude<RunStatus, 'Queued' | 'Running' | 'Completed'>, error: string) => finish({ ok: false, status, error: redact(error).slice(0, 1000), model, usage: result ? claudeUsage(result) : null });
      const stop = (status: 'Cancelled' | 'Timed Out' | 'Failed', error: string) => {
        stopped ??= { status, error };
        killTree(child.pid);
      };
      const onAbort = () => stop('Cancelled', tr('Arrêté à ta demande.'));

      mkdirSync(this.cwd, { recursive: true });
      const child = spawn(this.cli.command, args, { cwd: this.cwd, env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      const timer = setTimeout(() => stop('Timed Out', tr`Pas de réponse après ${Math.round(request.timeoutMs / 60_000)} min.`), request.timeoutMs);
      request.signal.addEventListener('abort', onAbort);
      if (request.signal.aborted) onAbort();

      let buffer = '';
      let received = 0;
      let stderr = '';
      const onLine = (line: string) => {
        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line);
        } catch {
          return; // not an event
        }
        if (event.type === 'system' && event.subtype === 'init') {
          model = typeof event.model === 'string' ? event.model : null;
          const tools = Array.isArray(event.tools) ? event.tools.filter((t) => t !== 'StructuredOutput' && t !== ADDED) : ['?'];
          const servers = Array.isArray(event.mcp_servers) ? event.mcp_servers : ['?'];
          if (tools.length || servers.length) stop('Failed', tr('Claude Code a démarré avec des outils alors qu’Atlas n’en autorise aucun ici. Session arrêtée par sécurité.'));
        } else if (event.type === 'result') result = event;
      };
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        received += chunk.length;
        if (received > MAX_OUTPUT) return stop('Failed', tr('Réponse trop volumineuse.'));
        const lines = (buffer + chunk).split('\n');
        buffer = lines.pop()!;
        lines.forEach(onLine);
      });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
      child.stdin.on('error', () => {}); // the process may exit before reading its input
      child.stdin.end(files.length ? `${userMessage(request.prompt, files)}\n` : request.prompt);
      child.on('error', (e: NodeJS.ErrnoException) => fail('Failed', e.code === 'ENOENT' ? tr('Claude Code est introuvable sur ce PC.') : e.message));
      child.on('close', (code) => {
        if (stopped) return fail(stopped.status, stopped.error);
        if (buffer.trim()) onLine(buffer);
        const detail = String(result?.result ?? '') || stderr.trim();
        const error = /not logged in|\/login|authenticat|invalid api key|oauth/i.test(detail) ? tr(LOGIN_HINT) : needsCredits(result?.api_error_code) ? tr(CREDITS_HINT) : detail;
        // `subtype` can say "success" on an error; only is_error counts (phase 0).
        if (!result) return code === 0 ? fail('Unknown', tr('Claude Code s’est terminé sans signal de fin.')) : fail('Failed', error || tr`Claude Code s’est arrêté (code ${code}).`);
        if (result.is_error !== false) return fail('Failed', error || tr('Claude Code a signalé une erreur.'));
        const parsed = request.output.safeParse(result.structured_output);
        if (!parsed.success) return fail('Failed', tr('La réponse de Claude Code n’a pas la forme attendue. Réessaie.'));
        finish({ ok: true, output: parsed.data, model, usage: claudeUsage(result) });
      });
    });
  }
}
