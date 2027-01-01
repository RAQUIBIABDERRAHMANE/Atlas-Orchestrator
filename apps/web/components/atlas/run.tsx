'use client';
import { isActive, modelLabel, type Run, type Source, tr } from '@atlas/shared';
import { RiErrorWarningLine, RiStopCircleLine } from '@remixicon/react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { SpinnerGlyph } from '@/components/base/spinner/spinner';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf } from '@/lib/api';
import { EFFORT, formatDuration, RUN_STATUS } from '@/lib/labels';

export function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums text-text-secondary">{formatDuration(now - Date.parse(since))}</span>;
}

/** What is happening, or why there is no answer. Shows nothing once a run has completed. */
export function RunState({ run, busy, onChange }: { run: Run; busy: string; onChange: () => unknown }) {
  const [pending, setPending] = useState(false);
  if (run.status === 'Completed') return null;
  const act = async (action: 'cancel' | 'retry') => {
    setPending(true);
    try {
      await api('POST', `/runs/${run.id}/${action}`);
      await onChange();
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
    } finally {
      setPending(false);
    }
  };
  if (isActive(run.status)) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 text-body-medium">
        <SpinnerGlyph size="sm" className="size-4 text-accent-500" />
        <span className="agent-progress-loading-text">{run.status === 'Queued' ? RUN_STATUS.Queued : busy}</span>
        {run.startedAt && <Elapsed since={run.startedAt} />}
        <Button variant="secondary" size="xs" leadingIcon={RiStopCircleLine} disabled={pending} onClick={() => void act('cancel')}>
          {tr('Arrêter')}
        </Button>
      </div>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-4">
      <RiErrorWarningLine className="size-5 shrink-0 text-foreground-icon-error" />
      <p className="min-w-0 flex-1 break-words text-body-regular">
        <strong className="text-body-medium">{RUN_STATUS[run.status]}.</strong> {run.error}
      </p>
      <Button variant="secondary" size="small" disabled={pending} onClick={() => void act('retry')}>
        {tr('Relancer')}
      </Button>
    </div>
  );
}

export const SOURCE: Record<Source['origin'], string> = { get document() { return tr('Document'); }, get skill() { return tr('Compétence'); }, get file() { return tr('Fichier'); } };

/** Model, notices and sources behind something Atlas wrote. */
export function RunDetails({ run }: { run: Run }) {
  return (
    <div className="text-caption-1-regular text-text-secondary">
      {run.notices.map((n) => (
        <p key={n} className="mb-1 text-caption-1-medium text-text-error-primary">
          {n}
        </p>
      ))}
      <details>
        <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
          {run.sources.length ? tr`${run.sources.length} {0|source transmise|sources transmises}` : tr('Aucune source transmise')}
        </summary>
        <ul className="mt-1 flex flex-col gap-0.5">
          {run.sources.map((s, i) => (
            <li key={i} className="break-all">
              {SOURCE[s.origin]}{tr(' : ')}{s.label} <span className="font-mono">({s.checksum.slice(0, 8)})</span>
            </li>
          ))}
          <li>
            {tr`Modèle utilisé : ${run.modelUsed ? modelLabel(run.modelUsed) : tr('non indiqué')} ; effort demandé : ${EFFORT[run.effortRequested] ?? run.effortRequested}`}
          </li>
        </ul>
      </details>
    </div>
  );
}
