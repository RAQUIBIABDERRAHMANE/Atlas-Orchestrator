'use client';
import type { Attention } from '@atlas/shared';
import Link from 'next/link';
import { Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { useApi } from '@/lib/api';
import { ATTENTION, formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

const target = (a: Attention) => {
  if (a.kind === 'held') return '/agents';
  if (a.kind === 'command') return `/projects/${a.projectId}/chat`;
  if (a.executionId) return `/executions/${a.executionId}`;
  return `/projects/${a.projectId}/tasks/${a.taskId}`;
};

/** What waits for the owner. Nothing is shown when nothing does. */
export function AttentionPanel({ projectId, className }: { projectId?: string; className?: string }) {
  const { data, error, reload } = useApi<Attention[]>(`/attention${projectId ? `?projectId=${projectId}` : ''}`);
  useLive(reload);
  if (error && !data)
    return (
      <Panel title="À traiter" className={className}>
        <p role="alert" className="text-body-regular">Impossible de savoir ce qui t’attend : {error.message}</p>
      </Panel>
    );
  if (!data?.length) return null;
  return (
    <Panel title="À traiter" className={className}>
      <ul aria-label="À traiter" className="divide-y divide-separator-border">
        {data.map((a) => (
          <li key={`${a.kind}${a.taskId ?? a.projectId}${a.title}${a.kind === 'command' ? a.since : ''}`}>
            <Link href={target(a)} className="-mx-3 flex flex-wrap items-start gap-x-4 gap-y-1 rounded-xl px-3 py-3 outline-none hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring">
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
              <time dateTime={a.since} className="text-caption-1-regular text-text-secondary tabular-nums">{a.kind === 'held' && 'jusqu’au '}{formatDate(a.since)}</time>
              <Chip variant="caption" color={ATTENTION[a.kind].color}>{ATTENTION[a.kind].label}</Chip>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
