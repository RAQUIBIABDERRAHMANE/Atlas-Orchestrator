import type { Task } from '@atlas/shared';
import { AGENT } from '@/lib/labels';

/** Each one keeps its color everywhere: the cards, the lists, the capsule. */
export const AGENT_DOT: Record<string, string> = { claude: 'bg-[#d97757]', codex: 'bg-[#10a37f]', antigravity: 'bg-[#8b5cf6]', owner: 'bg-slate-400' };

export const AgentName = ({ agent }: { agent: NonNullable<Task['agent']> }) => (
  <span className="inline-flex items-center gap-1.5">
    <span aria-hidden className={`size-2 rounded-xs ${AGENT_DOT[agent] ?? 'bg-slate-400'}`} />
    {AGENT[agent]}
  </span>
);
