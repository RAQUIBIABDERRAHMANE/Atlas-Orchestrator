'use client';
import { type ExecutionPage, type Plan, type Review, type Task, type TaskTransition, tr } from '@atlas/shared';
import { RiDeleteBinLine, RiEditLine } from '@remixicon/react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { TaskFiles } from '@/components/atlas/files';
import { StatusSelect, useMove } from '@/components/atlas/plan/move';
import { TaskModal } from '@/components/atlas/plan/task-form';
import { TaskContent, TaskFacts } from '@/components/atlas/plan/task-parts';
import { useProject } from '@/components/atlas/project-context';
import { canAsk, LaunchButton } from '@/components/atlas/runtime/launch';
import { ReviewHistory } from '@/components/atlas/review/history';
import { ExecutionItems } from '@/components/atlas/runtime/list';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { formatDate, TASK_STATUS } from '@/lib/labels';
import { useLive } from '@/lib/live';

export default function TaskPage() {
  const { taskId } = useParams<{ taskId: string }>();
  const { project } = useProject();
  const router = useRouter();
  const detail = useApi<{ task: Task; transitions: TaskTransition[] }>(`/tasks/${encodeURIComponent(taskId)}`);
  const plan = useApi<Plan>(`/projects/${project.id}/plan`);
  const attempts = useApi<ExecutionPage>(`/executions?taskId=${encodeURIComponent(taskId)}&limit=100`);
  const reviews = useApi<Review[]>(`/tasks/${encodeURIComponent(taskId)}/reviews`);
  const [reloadTask, reloadPlan, reloadAttempts, reloadReviews] = [detail.reload, plan.reload, attempts.reload, reviews.reload];
  const reload = useCallback(() => Promise.all([reloadTask(), reloadPlan(), reloadAttempts(), reloadReviews()]), [reloadTask, reloadPlan, reloadAttempts, reloadReviews]);
  // Once deleted, the page is leaving: there is nothing left to load.
  const deleted = useRef(false);
  useLive(useCallback(() => (deleted.current ? undefined : reload()), [reload]));
  const [open, setOpen] = useState<'edit' | 'delete' | null>(null);
  const { move, dialog } = useMove(reload);
  const readOnly = project.status === 'Archived';
  const data = detail.data && plan.data && attempts.data && { ...detail.data, plan: plan.data, tries: attempts.data.executions };
  return (
    <Loaded data={data} error={detail.error ?? plan.error ?? attempts.error} reload={() => void reload()}>
      {({ task, transitions, plan: all, tries }) => (
        <>
          <p className="mb-3">
            <Link href={`/projects/${project.id}/tasks`} className="rounded-sm text-body-medium text-text-secondary outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring">
              {tr('← Toutes les tâches')}
            </Link>
          </p>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h2 className="min-w-0 flex-1 basis-60 break-words text-title-2-semibold">
              <span className="text-text-secondary">T-{task.number}</span> {task.title}
            </h2>
            {readOnly ? (
              <Chip variant="caption" color={TASK_STATUS[task.status].color}>
                {TASK_STATUS[task.status].label}
              </Chip>
            ) : (
              <>
                {(task.status === 'In Review' || task.status === 'Testing') && task.attempts > 0 && <ButtonLink href={`/projects/${project.id}/tasks/${task.id}/review`} size="small">{tr('Relire le travail')}</ButtonLink>}
                {canAsk(task) && !tries.some((e) => !e.endedAt) && <LaunchButton task={task} again={tries.length > 0} />}
                <StatusSelect task={task} onMove={move} className="w-36" />
                <Button variant="secondary" size="small" leadingIcon={RiEditLine} onClick={() => setOpen('edit')}>
                  {tr('Modifier')}
                </Button>
                {task.deletable && (
                  <Button variant="secondary" size="small" leadingIcon={RiDeleteBinLine} onClick={() => setOpen('delete')}>
                    {tr('Supprimer')}
                  </Button>
                )}
              </>
            )}
          </div>
          {tries.length > 0 && (
            <Panel title={tr('Travail des agents')} className="mb-6">
              <ExecutionItems executions={tries} inTask />
              <p className="mt-3">
                <Link href={`/projects/${project.id}/tasks/${task.id}/review`} className={`${TEXT_LINK} text-body-regular`}>
                  {tr('Changements et vérifications')}
                </Link>
              </p>
            </Panel>
          )}
          <TaskFiles projectId={project.id} taskId={task.id} readOnly={readOnly} />
          {!!reviews.data?.length && (
            <Panel title={tr('Revues')} className="mb-6">
              <ReviewHistory reviews={reviews.data} />
            </Panel>
          )}
          <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
            <Panel>
              <div className="mb-4">
                <TaskFacts task={task} plan={all} />
                {task.unblockCondition && <p className="mt-1 break-words text-body-2-regular">{tr`Débloquée quand : ${task.unblockCondition}`}</p>}
              </div>
              <TaskContent task={task} plan={all} />
              <p className="mt-4 border-t border-separator-border pt-4 text-caption-1-regular text-text-secondary">
                {tr`${task.runId ? tr('Proposée par Atlas') : tr('Écrite par toi')} le ${formatDate(task.createdAt)} · ${task.approvedAt ? tr`approuvée le ${formatDate(task.approvedAt)}` : tr('pas encore approuvée')}`}
              </p>
            </Panel>
            <Panel title={tr('Historique des statuts')}>
              {transitions.length ? (
                <ol className="flex flex-col gap-3">
                  {transitions.map((t) => (
                    <li key={t.id} className="text-body-regular">
                      <p>
                        {TASK_STATUS[t.from].label} → <span className="text-body-medium">{TASK_STATUS[t.to].label}</span>
                      </p>
                      {t.evidence && <p className="break-words">{tr`Preuve : ${t.evidence}`}</p>}
                      {t.overridden && <p>{tr('Acceptée sans preuve')}</p>}
                      {t.reason && <p className="break-words">{t.reason}</p>}
                      <p className="text-caption-1-regular text-text-secondary">
                        {t.actor === 'atlas' ? 'Atlas' : tr('Toi')} · <time dateTime={t.at}>{formatDate(t.at)}</time>
                      </p>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-body-regular text-text-secondary">{tr('Aucun changement pour l’instant.')}</p>
              )}
            </Panel>
          </div>
          {dialog}
          <TaskModal isOpen={open === 'edit'} onOpenChange={(on) => setOpen(on ? 'edit' : null)} projectId={project.id} plan={all} task={task} onSaved={reload} />
          <AlertDialog
            isOpen={open === 'delete'}
            onOpenChange={(on) => setOpen(on ? 'delete' : null)}
            title={tr`Supprimer T-${task.number} ?`}
            description={tr('La tâche disparaît du plan. Le journal garde la trace de la suppression.')}
            confirmLabel={tr('Supprimer')}
            cancelLabel={tr('Annuler')}
            pendingLabel={tr('Suppression…')}
            onConfirm={async () => {
              try {
                deleted.current = true;
                await api('DELETE', `/tasks/${task.id}?version=${task.version}`);
              } catch (e) {
                deleted.current = false;
                toast(tr('Suppression impossible'), { status: 'error', description: messageOf(e) });
                throw e;
              }
              router.push(`/projects/${project.id}/tasks`);
            }}
          />
        </>
      )}
    </Loaded>
  );
}
