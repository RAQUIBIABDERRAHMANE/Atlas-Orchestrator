import type { Attention, CommandRequest, ExecutionSummary } from '@atlas/shared';
import { AGENT } from './labels';

/** What the island can show, from the smallest shape to the largest. */
export type View =
  | { size: 'pill' }
  | { size: 'list' }
  | { size: 'news'; text: string; path: string | null }
  | { size: 'command'; request: CommandRequest; left: number }
  | { size: 'item'; item: Attention; left: number };

/** An agent is stopped, or Atlas needs an answer: the island opens by itself. The rest is a number. */
const OPENS: Attention['kind'][] = ['command', 'question', 'silent', 'blocked', 'approval'];

/** The same thing keeps its key; a new command, or a new question, is something else. */
export const keyOf = (a: Attention) => [a.kind, a.taskId ?? a.projectId ?? a.title, a.kind === 'review' ? '' : a.since].join(' ');

export interface IslandState {
  attention: Attention[];
  commands: CommandRequest[];
  /** What the owner put aside, by key. */
  later: ReadonlySet<string>;
  news: { text: string; path: string | null } | null;
  pointed: boolean;
}

/** One thing at a time, the most urgent first. */
export function viewOf({ attention, commands, later, news, pointed }: IslandState): View {
  const open = attention.filter((a) => OPENS.includes(a.kind) && !later.has(keyOf(a)));
  // The whole command is in the other list. It can come a moment later.
  const request = commands.find((c) => !later.has(commandKey(c)));
  const others = open.filter((a) => a.kind !== 'command');
  const waiting = commands.filter((c) => !later.has(commandKey(c))).length + others.length;
  if (request) return { size: 'command', request, left: waiting - 1 };
  if (others[0]) return { size: 'item', item: others[0], left: waiting - 1 };
  if (news) return { size: 'news', ...news };
  return { size: pointed ? 'list' : 'pill' };
}
export const commandKey = (c: CommandRequest) => `command ${c.id}`;

/** The work that has just become ready to read, told once. Null when there is none. */
export function newsOf(before: Attention[], now: Attention[]): { text: string; path: string } | null {
  const known = new Set(before.map(keyOf));
  const fresh = now.filter((a) => a.kind === 'review' && !known.has(keyOf(a)));
  if (!fresh.length) return null;
  if (fresh.length > 1) return { text: `${fresh.length} tâches sont prêtes à relire`, path: '/' };
  return { text: `T-${fresh[0]!.taskNumber} est prête à relire`, path: fresh[0]!.path };
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** The words of the small shape. */
export function pillOf(executions: ExecutionSummary[], attention: Attention[], paused: boolean): string {
  const working = executions.filter((e) => e.status !== 'Queued').length;
  const read = attention.filter((a) => a.kind === 'review').length;
  const words = [paused && 'En pause', working > 0 && plural(working, 'agent', 'agents'), read > 0 ? `${read} à relire` : attention.length > 0 && `${attention.length} à traiter`].filter(Boolean);
  return words.join(' · ') || 'Aucun agent actif';
}

/** The title of the large shape. */
export function headOf(a: Attention): string {
  if (a.kind === 'blocked') return `T-${a.taskNumber} est bloquée`;
  if (a.kind === 'silent') return `T-${a.taskNumber} : aucun signe de l’agent`;
  if (a.kind === 'approval') return `À approuver : ${a.title}`;
  return a.title;
}
export const askOf = (c: CommandRequest) => `${AGENT[c.agent]} demande à lancer une commande`;
