'use client';
import { later, type Metric, type Metrics, type MetricSource, tr } from '@atlas/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { UsagePanel } from '@/components/atlas/usage';
import { Select, SelectItem } from '@/components/base/select/select';
import { useApi } from '@/lib/api';
import { formatSpan } from '@/lib/labels';
import { useLive } from '@/lib/live';

export const sourceHref = ({ kind, id, projectId }: MetricSource) =>
  ({ task: `/projects/${projectId}/tasks/${id}`, execution: `/executions/${id}`, project: `/projects/${projectId}`, milestone: `/projects/${projectId}/milestones` })[kind];

const show = ({ value, unit }: Metric) => (value === null ? tr('Pas encore mesurable') : unit === 'percent' ? tr`${value} %` : unit === 'duration' ? formatSpan(value) : String(value));

function Tile({ metric: m }: { metric: Metric }) {
  return (
    <Panel>
      <section aria-label={m.label}>
        <h2 className="text-body-medium">{m.label}</h2>
        <p className={m.value === null ? 'mt-1 text-body-regular text-text-secondary' : 'mt-1 text-title-1-semibold'}>
          {show(m)}
          {m.value !== null && m.total !== null && <span className="ms-2 text-body-regular text-text-secondary">{m.counted} ÷ {m.total}</span>}
        </p>
        <p className="mt-2 text-body-2-regular text-text-secondary">{m.formula}</p>
        {m.groups.map((g) => {
          const ms = g.sources.reduce((n, s) => n + (s.ms ?? 0), 0);
          return (
            <details key={g.label} className="mt-2 border-t border-separator-border pt-2">
              <summary className="cursor-pointer rounded-sm text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                {g.label}{tr(' : ')}{g.sources.length}
                {ms > 0 && m.key !== 'cycle' && ` (${formatSpan(ms)})`}
              </summary>
              <ul aria-label={`${m.label}, ${g.label}`} className="mt-1 max-h-60 overflow-y-auto text-body-2-regular">
                {g.sources.map((s, i) => (
                  <li key={i} className="break-words py-1">
                    <Link href={sourceHref(s)} className={TEXT_LINK}>{s.label}</Link>
                    {(s.ms !== null || s.detail) && <span className="text-text-secondary"> · {[s.ms !== null && formatSpan(s.ms), s.detail].filter(Boolean).join(' · ')}</span>}
                  </li>
                ))}
              </ul>
            </details>
          );
        })}
      </section>
    </Panel>
  );
}

const PERIODS = [['7', later('7 derniers jours')], ['30', later('30 derniers jours')], ['90', later('90 derniers jours')], ['all', later('Depuis le début')]] as const;

/** No figure without its formula and the list of what it counts. */
export function MetricsView({ projectId }: { projectId?: string }) {
  const [period, setPeriod] = useState('30');
  const query = new URLSearchParams({ ...(projectId && { projectId }), ...(period !== 'all' && { days: period }) });
  const metrics = useApi<Metrics>(`/metrics?${query}`);
  useLive(metrics.reload);
  // The tiles stay in place while another period loads.
  const [shown, setShown] = useState<Metrics>();
  useEffect(() => {
    if (metrics.data) setShown(metrics.data);
  }, [metrics.data]);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end gap-4">
        <Select label={tr('Période')} className="w-56" selectedKey={period} onSelectionChange={(k) => setPeriod(String(k))}>
          {PERIODS.map(([id, label]) => <SelectItem key={id} id={id}>{tr(label)}</SelectItem>)}
        </Select>
        <p className="min-w-0 flex-1 basis-60 text-body-regular text-text-secondary">{tr('Ouvre une ligne pour voir les tâches et les tentatives derrière chaque chiffre.')}</p>
      </div>
      <UsagePanel projectId={projectId} query={String(query)} className="mb-4" />
      <Loaded data={metrics.data ?? shown} error={metrics.error} reload={metrics.reload}>
        {({ metrics: all }) => <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">{all.map((m) => <Tile key={m.key} metric={m} />)}</div>}
      </Loaded>
    </>
  );
}
