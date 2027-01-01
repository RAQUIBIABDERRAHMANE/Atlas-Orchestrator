import { type Plan, type Task, tr } from '@atlas/shared';
import { RiErrorWarningLine } from '@remixicon/react';
import { AgentName } from '@/components/atlas/agent-name';
import { AGENT, RISK, SIZE } from '@/lib/labels';

const nameOf = (plan: Plan, id: string) => `T-${plan.tasks.find((t) => t.id === id)?.number}`;

/** What matters when scanning: priority, who, and what it waits for. */
export function TaskFacts({ task, plan }: { task: Task; plan: Plan }) {
  const waits = task.dependsOn.filter((d) => plan.tasks.find((t) => t.id === d)?.status !== 'Done');
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-caption-1-medium text-text-secondary">
        {task.agent && <AgentName agent={task.agent} />}
        <span className={task.priority === 'P0' ? 'text-text-primary' : undefined}>{task.priority}</span>
        {waits.length > 0 && <span>{tr`après ${waits.map((d) => nameOf(plan, d)).join(', ')}`}</span>}
      </p>
      {task.status === 'Blocked' && <p className="mt-1 break-words text-caption-1-medium text-text-error-primary">{tr('Bloquée :')}{' '}{task.blockedReason}</p>}
      {task.issues.map((i) => (
        <p key={i} className="mt-1 flex items-start gap-1 text-caption-1-medium text-text-error-primary">
          <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
          {i}
        </p>
      ))}
    </>
  );
}

/** Everything the owner approves, plus the details Atlas suggested. */
export function TaskContent({ task, plan }: { task: Task; plan: Plan }) {
  const facts: [string, string | null | undefined][] = [
    [tr('Confiée à'), task.agent && `${AGENT[task.agent]}${task.agentReason ? ` (${task.agentReason})` : ''}`],
    [tr('Commence après'), task.dependsOn.map((d) => `${nameOf(plan, d)} ${plan.tasks.find((t) => t.id === d)?.title}`).join(' ; ')],
    [tr('Jalon'), plan.milestones.find((m) => m.id === task.milestoneId)?.title],
    [tr('Taille'), task.size && SIZE[task.size]],
    [tr('Risque'), task.risk && RISK[task.risk]],
    [tr('Étiquettes'), task.labels.join(', ')],
  ];
  return (
    <div className="flex flex-col gap-4 text-body-regular">
      <p className={task.description ? 'whitespace-pre-wrap break-words' : 'text-text-secondary'}>{task.description || tr('Pas de description.')}</p>
      {task.acceptanceCriteria.length > 0 && (
        <div>
          <p className="text-body-medium">{tr('Critères d’acceptation')}</p>
          <ul className="mt-1 list-disc pl-5">
            {task.acceptanceCriteria.map((c, i) => (
              <li key={i} className="break-words">
                {c}
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {facts.map(
          ([label, value]) =>
            value && (
              <div key={label} className="min-w-0">
                <dt className="text-caption-1-medium text-text-secondary">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ),
        )}
      </dl>
    </div>
  );
}
