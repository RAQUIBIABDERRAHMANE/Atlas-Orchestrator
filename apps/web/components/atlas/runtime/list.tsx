'use client';
import { EXECUTION_STATUSES, type ExecutionPage, type ExecutionSummary, isExecutionActive, modelLabel, RUNNERS, tr } from '@atlas/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Elapsed } from '@/components/atlas/run';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Select, SelectItem } from '@/components/base/select/select';
import { useApi } from '@/lib/api';
import { AGENT, EFFORT, EXECUTION_STATUS, formatDate, formatDuration } from '@/lib/labels';
import { useLive } from '@/lib/live';

export const ExecutionChip = ({ execution: e }: { execution: ExecutionSummary }) => (
  <Chip variant="caption" color={EXECUTION_STATUS[e.status].color}>
    {e.stopping && isExecutionActive(e.status) ? tr('Arrêt en cours') : e.asking ? tr('Attend ton accord') : EXECUTION_STATUS[e.status].label}
  </Chip>
);

/** Agent, then what was asked: Atlas never presents a request as something the agent confirmed. */
export const agentLine = (e: ExecutionSummary) =>
  [AGENT[e.agent], e.modelUsed ? tr`modèle ${modelLabel(e.modelUsed)}` : tr`modèle demandé : ${e.modelRequested ? modelLabel(e.modelRequested) : tr('au choix de l’agent')}`, tr`effort demandé : ${e.effortRequested ? (EFFORT[e.effortRequested] ?? e.effortRequested) : tr('au choix de l’agent')}`].join(' · ');

export function ExecutionTime({ execution: e }: { execution: ExecutionSummary }) {
  if (e.startedAt && !e.endedAt) return <Elapsed since={e.startedAt} />;
  return <span className="tabular-nums text-text-secondary">{e.startedAt && e.endedAt ? formatDuration(Date.parse(e.endedAt) - Date.parse(e.startedAt)) : ''}</span>;
}

/** `inTask` drops what the task page already says. */
export function ExecutionItems({ executions, inTask, inProject }: { executions: ExecutionSummary[]; inTask?: boolean; inProject?: boolean }) {
  return (
    <ul className="divide-y divide-separator-border">
      {executions.map((e) => (
        <li key={e.id} aria-label={tr`T-${e.taskNumber}, tentative ${e.attempt}`}>
          <Link href={`/executions/${e.id}`} className="-mx-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl px-3 py-3 outline-none hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring">
            <span className="min-w-0 flex-1 basis-60">
              <span className="block break-words text-body-medium">{inTask ? tr`Tentative ${e.attempt}` : <><span className="text-text-secondary">T-{e.taskNumber}</span> {e.taskTitle}</>}</span>
              <span className="block break-words text-caption-1-regular text-text-secondary">
                {[!inTask && !inProject && e.projectName, !inTask && tr`tentative ${e.attempt}`, agentLine(e), e.conflict ? tr('règlement d’un conflit') : e.automatic && tr('relance automatique'), e.fileCount > 0 && tr`${e.fileCount} {0|fichier|fichiers}`, e.refusalCount > 0 && tr`${e.refusalCount} refus`].filter(Boolean).join(' · ')}
              </span>
              {e.silentSince && <span className="block text-body-2-medium">{tr`Silencieux depuis ${formatDate(e.silentSince)}`}</span>}
              {(e.waitingFor ?? e.error) && <span className="block break-words text-body-2-regular">{e.waitingFor ?? e.error}</span>}
            </span>
            <span className="text-caption-1-regular"><ExecutionTime execution={e} /></span>
            <time dateTime={e.createdAt} className="text-caption-1-regular text-text-secondary tabular-nums">{formatDate(e.createdAt)}</time>
            <ExecutionChip execution={e} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const ALL = 'all';
export function ExecutionList({ projectId }: { projectId?: string }) {
  const [status, setStatus] = useState(ALL);
  const [agent, setAgent] = useState(ALL);
  const [limit, setLimit] = useState(30);
  const query = new URLSearchParams({ limit: String(limit), ...(projectId && { projectId }), ...(status !== ALL && { status }), ...(agent !== ALL && { agent }) });
  const { data, error, reload } = useApi<ExecutionPage>(`/executions?${query}`);
  useLive(reload);
  // The page keeps its height while a longer list loads.
  const [shown, setShown] = useState<ExecutionPage>();
  useEffect(() => {
    if (data) setShown(data);
  }, [data]);
  const filter = (set: (v: string) => void) => (k: unknown) => {
    set(String(k));
    setLimit(30);
  };
  return (
    <Panel>
      <div className="mb-4 flex flex-wrap gap-4">
        <Select label={tr('État')} className="w-48" selectedKey={status} onSelectionChange={filter(setStatus)}>
          <SelectItem id={ALL}>{tr('Tous')}</SelectItem>
          {EXECUTION_STATUSES.map((s) => (
            <SelectItem key={s} id={s}>
              {EXECUTION_STATUS[s].label}
            </SelectItem>
          ))}
        </Select>
        <Select label={tr('Agent')} className="w-48" selectedKey={agent} onSelectionChange={filter(setAgent)}>
          <SelectItem id={ALL}>{tr('Tous')}</SelectItem>
          {RUNNERS.map((a) => (
            <SelectItem key={a} id={a}>
              {AGENT[a]}
            </SelectItem>
          ))}
        </Select>
      </div>
      <Loaded data={data ?? shown} error={error} reload={reload}>
        {({ executions, nextCursor }) =>
          executions.length ? (
            <>
              <ExecutionItems executions={executions} inProject={!!projectId} />
              {nextCursor && (
                <Button className="mt-4" variant="secondary" onClick={() => setLimit(limit + 50)}>
                  {tr('Voir plus ancien')}
                </Button>
              )}
            </>
          ) : (
            <p className="text-body-regular text-text-secondary">{status === ALL && agent === ALL ? tr('Aucun agent n’a encore travaillé ici. Ouvre une tâche prête et choisis « Lancer l’agent ».') : tr('Aucune exécution ne correspond à ces filtres.')}</p>
          )
        }
      </Loaded>
    </Panel>
  );
}
