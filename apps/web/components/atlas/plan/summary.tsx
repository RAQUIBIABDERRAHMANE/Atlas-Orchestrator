'use client';
import { type Plan, TASK_STATUSES, tr } from '@atlas/shared';
import Link from 'next/link';
import { Loaded, Panel, TEXT_LINK as LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { useApi } from '@/lib/api';
import { useLive } from '@/lib/live';
import { TASK_STATUS } from '@/lib/labels';
import { Progress } from './progress';

export function PlanSummary({ projectId }: { projectId: string }) {
  const plan = useApi<Plan>(`/projects/${projectId}/plan`);
  useLive(plan.reload);
  return (
    <Panel title={tr('Avancement')}>
      <Loaded {...plan}>
        {({ tasks }) => {
          if (!tasks.length)
            return (
              <p className="text-body-regular text-text-secondary">
                {tr('Pas encore de tâches.')}{' '}
                <Link href={`/projects/${projectId}/tasks`} className={LINK}>
                  {tr('Préparer le plan')}
                </Link>
              </p>
            );
          const blocked = tasks.filter((t) => t.status === 'Blocked');
          return (
            <>
              <Progress tasks={tasks} label={tr('Avancement du projet')} />
              <ul className="mt-4 flex flex-wrap gap-2" aria-label={tr('Tâches par statut')}>
                {TASK_STATUSES.map((s) => {
                  const n = tasks.filter((t) => t.status === s).length;
                  return n > 0 && (
                    <li key={s}>
                      <Link href={`/projects/${projectId}/tasks`} className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                        <Chip variant="caption" color={TASK_STATUS[s].color}>{`${TASK_STATUS[s].label}${tr(' : ')}${n}`}</Chip>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {blocked.length > 0 && (
                <ul className="mt-4 flex flex-col gap-2 border-t border-separator-border pt-4 text-body-regular" aria-label={tr('Tâches bloquées')}>
                  {blocked.map((t) => (
                    <li key={t.id} className="break-words">
                      <Link href={`/projects/${projectId}/tasks/${t.id}`} className={LINK}>
                        T-{t.number} {t.title}
                      </Link>{' '}
                      : {t.blockedReason}
                    </li>
                  ))}
                </ul>
              )}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}
