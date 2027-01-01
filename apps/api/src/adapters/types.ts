import { type AgentCapability, type AgentModel, type Diagnostic, type EventType, later, type Runner } from '@atlas/shared';
import type { Command } from '../processes.js';

/** What an adapter reads in a CLI's output, in words the orchestrator understands. */
export type Signal =
  | { type: 'model'; model: string }
  | { type: 'event'; event: EventType; text: string }
  | { type: 'refusal'; text: string }
  /** The subscription limit is reached. */
  | { type: 'quota'; until: string | null; text: string }
  /** The CLI's own end signal. Without it, the outcome is unknown. */
  | { type: 'end'; ok: boolean; summary: string | null; error: string | null; usage: Record<string, unknown> | null; /** The same attempt would fail again: only the owner can change something. */ hopeless?: boolean }
  /** The agent wants to run a command and waits for an answer. */
  | { type: 'ask'; id: string; command: string; purpose: string; input: Record<string, unknown> }
  /** The agent no longer waits for this answer. */
  | { type: 'forget'; id: string }
  /** An answer Atlas always gives, sent as it is. */
  | { type: 'reply'; line: string }
  /** The session is not the one Atlas asked for: stop it at once. */
  | { type: 'unsafe'; reason: string };

/** Part of a message to Claude: some words, an image or a PDF. */
export type Block = { type: 'text'; text: string } | { type: 'image' | 'document'; source: { type: 'base64'; media_type: string; data: string } };
/** A whole message, as Claude Code reads it on its standard input. */
export const userMessage = (prompt: string, files: Block[] = []) =>
  JSON.stringify({ type: 'user', message: { role: 'user', content: files.length ? [...files, { type: 'text', text: prompt }] : prompt }, parent_tool_use_id: null, session_id: '' });

export interface LaunchSpec {
  executionId: string;
  workspace: string;
  model: string | null;
  effort: string | null;
  /** Images of the task, as paths in the working copy, for a CLI that takes them on its command line. */
  images?: string[];
}
export interface Launch extends Command {
  env: NodeJS.ProcessEnv;
}
export interface CheckResult {
  ready: boolean;
  version: string | null;
  executable: string;
  diagnostics: Diagnostic[];
  models: AgentModel[];
}
export interface Answer {
  allowed: boolean;
  /** Why not, for the agent. */
  reason: string;
  /** What to run in place of what it asked: the same, isolated. */
  command?: string;
}
/** Everything that is specific to one CLI. The prompt always goes to standard input. */
export interface Adapter {
  id: Runner;
  name: string;
  minimumVersion: string;
  testedVersion: string;
  /** Set when Atlas knows the list itself; otherwise the last check gives it. */
  models?: AgentModel[];
  capabilities: AgentCapability[];
  containment: string;
  /** Added to the prompt: what this agent can and cannot do in its working copy. */
  rules: string;
  check(): Promise<CheckResult>;
  launch(spec: LaunchSpec): Launch;
  /** Set when the CLI can ask before a command: its input then stays open for the answers. */
  dialogue?: { opening(prompt: string, files: Block[]): string; answer(id: string, answer: Answer, input: Record<string, unknown>): string };
  /** One parser per session: it may remember earlier lines. */
  parser(): (event: Record<string, unknown>) => Signal[];
}

export const versionOf = (text: string) => /\d+\.\d+\.\d+/.exec(text)?.[0] ?? null;
export function atLeast(version: string, minimum: string) {
  const [a, b] = [version, minimum].map((v) => v.split('.').map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return true;
}
export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
export const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
export const LOGIN = /not logged in|\/login|codex login|authenticat|unauthorized|invalid api key|oauth|token (?:has )?expired/i;
/** Claude Code reports a model that needs paid credits as a limit, with a reset date. The other models still work. */
export const needsCredits = (code: unknown) => code === 'credits_required';
/** Claude Code counts what comes from its cache apart; Codex includes it. Atlas always includes it. */
export function claudeUsage(e: Record<string, unknown>) {
  const { input_tokens, output_tokens, cache_read_input_tokens: cached, cache_creation_input_tokens: stored } = obj(e.usage);
  const number = (n: unknown) => (typeof n === 'number' ? n : 0);
  return { turns: e.num_turns ?? null, inputTokens: typeof input_tokens === 'number' ? input_tokens + number(cached) + number(stored) : null, cachedTokens: cached ?? null, outputTokens: output_tokens ?? null, durationMs: e.duration_ms ?? null };
}
export const CREDITS_HINT = later('Ce modèle demande des crédits d’usage, en plus de ton abonnement. Choisis un autre modèle, ou ajoute des crédits dans les réglages de claude.ai.');
export const QUOTA = /usage limit|rate.?limit|quota|limit reached|hit your limit|too many requests/i;
