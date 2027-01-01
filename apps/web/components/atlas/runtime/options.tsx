'use client';
import { type AgentInfo, tr } from '@atlas/shared';
import { Input } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { EFFORT } from '@/lib/labels';

/** Not a valid model or effort name, so it cannot collide with one. */
const AUTO = '/';
const CLAUDE_EFFORTS = ['low', 'medium', 'high'];

type Models = Pick<AgentInfo, 'models'>;
const find = (agent: Models, model: string | null) => agent.models.find((m) => m.id === model);

/** Drops an effort that the newly chosen model does not have. */
export const keepEffort = (agent: Models, model: string | null, effort: string | null) => {
  const known = find(agent, model);
  return known && effort && !known.efforts.includes(effort) ? null : effort;
};

/** `required` leaves out the agent's own choice. */
export function ModelField({ agent, label = tr('Modèle'), value, onChange, error, required }: { agent: Models; label?: string; value: string | null; onChange: (v: string | null) => void; error?: string; required?: boolean }) {
  if (!agent.models.length) return <Input label={label} hint={tr('Vide : le choix de l’agent.')} inputDir="ltr" value={value ?? ''} onChange={(v) => onChange(v || null)} isInvalid={!!error} errorMessage={error} />;
  const chosen = find(agent, value);
  const models = value && !chosen ? [...agent.models, { id: value, name: value }] : agent.models;
  return (
    <div className="flex flex-col gap-1">
      <Select label={label} selectedKey={value ?? AUTO} onSelectionChange={(k) => onChange(k === AUTO ? null : String(k))}>
        {!required && <SelectItem id={AUTO}>{tr('Choix de l’agent')}</SelectItem>}
        {models.map((m) => (
          <SelectItem key={m.id} id={m.id}>
            {m.name ?? m.id}
          </SelectItem>
        ))}
      </Select>
      {chosen?.note && <p className="text-caption-1-regular text-text-secondary">{tr(chosen.note)}</p>}
    </div>
  );
}

export function EffortField({ agent, model, label = tr('Effort demandé'), value, onChange }: { agent: AgentInfo; model: string | null; label?: string; value: string | null; onChange: (v: string | null) => void }) {
  const all = [...new Set(agent.models.flatMap((m) => m.efforts))];
  const known = find(agent, model)?.efforts ?? (all.length ? all : CLAUDE_EFFORTS);
  const efforts = [...new Set([...known, ...(value ? [value] : [])])];
  return (
    <Select label={label} selectedKey={value ?? AUTO} onSelectionChange={(k) => onChange(k === AUTO ? null : String(k))}>
      <SelectItem id={AUTO}>{tr('Choix de l’agent')}</SelectItem>
      {efforts.map((e) => (
        <SelectItem key={e} id={e}>
          {EFFORT[e] ?? e}
        </SelectItem>
      ))}
    </Select>
  );
}
