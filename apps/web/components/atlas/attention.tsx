'use client';
import { type Attention, tr } from '@atlas/shared';
import { RiArrowRightSLine } from '@remixicon/react';
import Link from 'next/link';
import { Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { useApi } from '@/lib/api';
import { ATTENTION, formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

const ROW = '-mx-3 rounded-xl px-3 outline-none hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring';

/** The same thing to do in the same project is said once, above the tasks it is about. The order stays. */
function together(items: Attention[]): Attention[][] {
  const groups = new Map<string, Attention[]>();
  for (const a of items) {
    const key = a.taskId && a.kind !== 'command' ? [a.kind, a.projectId, a.reason, a.advice].join('|') : `${a.kind}${a.taskId ?? a.projectId}${a.title}${a.since}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  return [...groups.values()];
}

/** What waits for the owner. Nothing is shown when nothing does. */
export function AttentionPanel({ projectId, className }: { projectId?: string; className?: string }) {
  const { data, error, reload } = useApi<Attention[]>(`/attention${projectId ? `?projectId=${projectId}` : ''}`);
  useLive(reload);
  if (error && !data)
    return (
      <Panel title={tr('À traiter')} className={className}>
        <p role="alert" className="text-body-regular">{tr`Impossible de savoir ce qui t’attend : ${error.message}`}</p>
      </Panel>
    );
  if (!data?.length) return null;
  return (
    <Panel title={tr('À traiter')} className={className}>
      <ul aria-label={tr('À traiter')} className="divide-y divide-separator-border">
        {together(data).map(([a, ...others]) => a && others.length ? (
          <li key={`${a.kind}${a.projectId}${a.reason}`} className="py-3">
            <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
              <div className="min-w-0 flex-1 basis-60">
                <p className="break-words text-body-medium">
                  {!projectId && a.projectName && `${a.projectName} · `}
                  {tr`${others.length + 1} tâches`}
                </p>
                <p className="break-words text-body-2-regular text-text-secondary">{a.reason} {a.advice}</p>
              </div>
              <Chip variant="caption" color={ATTENTION[a.kind].color}>{ATTENTION[a.kind].label}</Chip>
            </div>
            <ul className="mt-1.5">
              {[a, ...others].map((x) => (
                <li key={x.taskId}>
                  <Link href={x.path} className={`${ROW} flex items-center gap-3 py-1.5`}>
                    <span className="min-w-0 flex-1 truncate text-body-regular"><span className="text-text-secondary tabular-nums">T-{x.taskNumber}</span> {x.title}</span>
                    <time dateTime={x.since} className="text-caption-1-regular text-text-secondary tabular-nums max-sm:hidden">{formatDate(x.since)}</time>
                    <RiArrowRightSLine className="size-4 shrink-0 text-text-secondary" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ) : a && (
          <li key={`${a.kind}${a.taskId ?? a.projectId}${a.title}${a.kind === 'command' ? a.since : ''}`}>
            <Link href={a.path} className={`${ROW} flex flex-wrap items-start gap-x-4 gap-y-1 py-3`}>
              <span className="min-w-0 flex-1 basis-60">
                <span className="block break-words text-body-medium">
                  {a.taskNumber && <span className="text-text-secondary">T-{a.taskNumber}</span>} {a.title}
                </span>
                <span className="block break-words text-body-2-regular">{a.reason}</span>
                <span className="block break-words text-caption-1-regular text-text-secondary">
                  {!projectId && a.projectName && `${a.projectName} · `}
                  {a.advice}
                </span>
              </span>
              <time dateTime={a.since} className="text-caption-1-regular text-text-secondary tabular-nums">{a.kind === 'held' && tr('jusqu’au ')}{formatDate(a.since)}</time>
              <Chip variant="caption" color={ATTENTION[a.kind].color}>{ATTENTION[a.kind].label}</Chip>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
