'use client';
import { type Attention, type AutopilotState, type ExecutionSummary, ownerMoves, type Plan, type ReviewState, type Task, type Workspace } from '@atlas/shared';
import { RiFileCopyLine, RiPlayLine, RiStopCircleLine } from '@remixicon/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Arrive } from '@/components/atlas/arrive';
import { TaskModal } from '@/components/atlas/plan/task-form';
import { TaskContent } from '@/components/atlas/plan/task-parts';
import { useProject } from '@/components/atlas/project-context';
import { ReviewBody } from '@/components/atlas/review/body';
import { canAsk, LaunchButton, LaunchReady } from '@/components/atlas/runtime/launch';
import { agentLine, ExecutionChip, ExecutionTime } from '@/components/atlas/runtime/list';
import { AttemptLog } from '@/components/atlas/runtime/log';
import { Loaded, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog, Modal, ModalBody, ModalHeader } from '@/components/base/modal/modal';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, useApi } from '@/lib/api';
import { AGENT, ATTENTION, formatDate, TASK_STATUS } from '@/lib/labels';
import { useLive } from '@/lib/live';
import { DeskCard, plural, useAct } from './parts';

const SUMMARY = 'w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring';
const ROW = 'flex flex-wrap items-center gap-x-4 gap-y-2 py-3';

function OwnerTask({ task, plan, refresh }: { task: Task; plan: Plan; refresh: () => unknown }) {
  const [answer, setAnswer] = useState('');
  const { busy, act } = useAct(refresh);
  const next = plan.tasks.filter((t) => t.dependsOn.includes(task.id) && t.status !== 'Done' && t.status !== 'Cancelled');
  return (
    <li aria-label={`T-${task.number} ${task.title}`} className="py-4">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api('POST', `/tasks/${task.id}/answer`, { version: task.version, answer }), `T-${task.number} terminée`);
        }}
      >
        <p className="break-words text-body-medium">
          <span className="text-text-secondary">T-{task.number}</span> {task.title}
        </p>
        {task.description && <p className="mt-1 whitespace-pre-wrap break-words text-body-regular">{task.description}</p>}
        <details className="mt-1">
          <summary className={SUMMARY}>Détails</summary>
          <div className="mt-3">
            <TaskContent task={{ ...task, description: '' }} plan={plan} />
          </div>
        </details>
        <Textarea className="mt-3" aria-label={`Ta réponse pour T-${task.number}`} placeholder="Ta réponse ou ta décision" rows={2} maxLength={5000} value={answer} onChange={setAnswer} />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button type="submit" size="small" disabled={busy || !answer.trim()}>
            Répondre et terminer
          </Button>
          {next.length > 0 && <p className="min-w-0 flex-1 basis-52 text-caption-1-regular text-text-secondary">Transmise aux agents. {next.length > 1 ? 'L’attendent' : 'L’attend'} : {next.map((t) => `T-${t.number}`).join(', ')}.</p>}
        </div>
      </form>
    </li>
  );
}

export function AnswersCard({ tasks, plan, refresh }: { tasks: Task[]; plan: Plan; refresh: () => unknown }) {
  return (
    <DeskCard title="Tes décisions pour avancer" detail={plural(tasks.length, 'tâche')}>
      <ul className="divide-y divide-separator-border">
        {tasks.map((t) => (
          <OwnerTask key={t.id} task={t} plan={plan} refresh={refresh} />
        ))}
      </ul>
    </DeskCard>
  );
}

/** A click beside the window must not lose what was typed in it. */
export function ReviewWindow({ task, refresh, onClose }: { task: Task; refresh: () => unknown; onClose: () => void }) {
  const review = useApi<ReviewState>(`/tasks/${task.id}/review`);
  useLive(review.reload);
  return (
    <Modal isOpen onOpenChange={(on) => !on && onClose()} isDismissable={false} size="xl">
      <ModalHeader title={`Travail de T-${task.number}`} closeLabel="Fermer" />
      <ModalBody className="text-text-primary">
        <Loaded {...review}>
          {(s) => (
            <ReviewBody
              state={s}
              reload={review.reload}
              onDecided={(next) => {
                review.setData(next);
                void refresh();
              }}
              onLaunched={() => {
                onClose();
                return refresh();
              }}
            />
          )}
        </Loaded>
      </ModalBody>
    </Modal>
  );
}

/** Work to review, or a task that cannot go on by itself. */
export function AttentionCard({ attention: a, task, plan, projectId, refresh, onReview }: { attention: Attention; task: Task | null; plan: Plan; projectId: string; refresh: () => unknown; onReview: (task: Task) => void }) {
  const [editing, setEditing] = useState(false);
  const { busy, act } = useAct(refresh);
  const back = task?.status === 'Blocked' ? ownerMoves(task)[0] : undefined;
  return (
    <Arrive aria-label={a.taskNumber ? `T-${a.taskNumber} ${a.title}` : a.title} data-surface="raised" className="rounded-3xl border border-border-button-default bg-background-primary-default p-5">
      <div className="flex flex-wrap items-start gap-3">
        <p className="min-w-0 flex-1 basis-60 break-words text-headline-semibold">
          {a.taskNumber && <span className="text-text-secondary">T-{a.taskNumber}</span>} {a.title}
        </p>
        <Chip variant="caption" color={ATTENTION[a.kind].color}>{ATTENTION[a.kind].label}</Chip>
      </div>
      <p className="mt-2 break-words text-body-regular">{a.reason}</p>
      <p className="mt-1 break-words text-body-2-regular text-text-secondary">{a.kind === 'held' ? `Jusqu’au ${formatDate(a.since)}. ` : ''}{a.advice}</p>
      {task && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {a.kind === 'review' && task.attempts > 0 && (
            <Button size="small" onClick={() => onReview(task)}>
              Relire et décider
            </Button>
          )}
          {(a.kind === 'blocked' || a.kind === 'idle') && canAsk(task) && <LaunchButton task={task} again={task.attempts > 0} onLaunched={refresh} />}
          {a.kind !== 'review' && task.attempts > 0 && (
            <Button variant="secondary" size="small" onClick={() => onReview(task)}>
              Voir son travail
            </Button>
          )}
          {back && (
            <Button variant="secondary" size="small" disabled={busy} onClick={() => void act(() => api('POST', `/tasks/${task.id}/move`, { version: task.version, to: back }), 'Tâche débloquée')}>
              {`Débloquer (${TASK_STATUS[back].label})`}
            </Button>
          )}
          {a.kind === 'prerequisite' && (
            <Button size="small" onClick={() => setEditing(true)}>
              Modifier la tâche
            </Button>
          )}
          {a.kind === 'review' && !task.attempts && (
            <Link href={`/projects/${projectId}/tasks/${task.id}`} className={`${TEXT_LINK} text-body-regular`}>
              Ouvrir la tâche
            </Link>
          )}
        </div>
      )}
      {task && <TaskModal isOpen={editing} onOpenChange={setEditing} projectId={projectId} plan={plan} task={task} onSaved={refresh} />}
    </Arrive>
  );
}

export function ExecutionCard({ execution: e, refresh }: { execution: ExecutionSummary; refresh: () => unknown }) {
  const [asking, setAsking] = useState(false);
  const { act } = useAct(refresh);
  return (
    <Arrive aria-label={`Agent sur T-${e.taskNumber}`} data-surface="raised" className="rounded-3xl border border-border-button-default bg-background-primary-default p-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-60 break-words text-headline-semibold">
          <span className="text-text-secondary">T-{e.taskNumber}</span> {e.taskTitle}
        </p>
        <span role="status"><ExecutionChip execution={e} /></span>
        <span className="text-body-2-regular"><ExecutionTime execution={e} /></span>
        <Button variant="secondary" size="xs" leadingIcon={RiStopCircleLine} disabled={e.stopping} onClick={() => setAsking(true)}>
          Arrêter
        </Button>
      </div>
      <p className="mt-1 break-words text-body-2-regular text-text-secondary">{agentLine(e)}</p>
      {e.waitingFor && <p className="mt-1 break-words text-body-regular">{e.waitingFor}</p>}
      {e.silentSince && <p className="mt-1 break-words text-body-regular">Aucun signe de l’agent depuis le {formatDate(e.silentSince)}. Une longue commande peut l’expliquer.</p>}
      <AttemptLog id={e.id} active />
      <AlertDialog
        isOpen={asking}
        onOpenChange={setAsking}
        title="Arrêter cet agent ?"
        description="Le programme et ce qu’il a lancé s’arrêtent. Les fichiers déjà écrits restent dans sa copie de travail, et la tâche peut être relancée."
        confirmLabel="Arrêter"
        cancelLabel="Laisser travailler"
        pendingLabel="Arrêt…"
        onConfirm={async () => void (await act(() => api('POST', `/executions/${e.id}/cancel`)))}
      />
    </Arrive>
  );
}

export function LaunchCard({ tasks, pilot, projectId, refresh }: { tasks: Task[]; pilot: boolean; projectId: string; refresh: () => unknown }) {
  const { busy, act } = useAct(refresh);
  return (
    <DeskCard title="Prêt à démarrer" detail={plural(tasks.length, 'tâche')}>
      <ul className="divide-y divide-separator-border">
        {tasks.map((t) => (
          <li key={t.id} aria-label={`T-${t.number} ${t.title}`} className={ROW}>
            <span className="min-w-0 flex-1 basis-60 break-words text-body-medium">
              <span className="text-text-secondary">T-{t.number}</span> {t.title}
              <span className="block text-caption-1-regular text-text-secondary">{AGENT[t.agent!]}</span>
            </span>
            <LaunchButton task={t} again={t.attempts > 0} onLaunched={refresh} />
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {tasks.length > 1 && <LaunchReady projectId={projectId} tasks={tasks} onDone={refresh} />}
        {!pilot && (
          <Button variant="secondary" leadingIcon={RiPlayLine} disabled={busy} onClick={() => void act(() => api('POST', `/projects/${projectId}/autopilot`, { on: true }), 'Atlas mène le projet')}>
            Laisser Atlas mener le plan
          </Button>
        )}
      </div>
      {!pilot && <p className="mt-2 text-caption-1-regular text-text-secondary">Atlas lance alors chaque tâche dès qu’elle peut commencer, vérifie le travail et passe à la suite.</p>}
    </DeskCard>
  );
}

/** Accepted work that is not in the owner's branch yet. Atlas never merges: it gives the command. */
export function MergeCard({ projectId, done, autopilot, plan }: { projectId: string; done: string; autopilot: AutopilotState; plan: Plan }) {
  const { data, reload } = useApi<Workspace[]>(`/workspaces?projectId=${projectId}`);
  // Git tells nobody when the owner merges: look again when they come back to this window.
  useEffect(() => {
    void reload();
    const look = () => void reload();
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, [reload, done]);
  const accepted = (data ?? []).filter((w) => w.taskStatus === 'Done' && !w.merged && w.commits.length > 0);
  if (!accepted.length) return null;
  const together = autopilot.work.filter((w) => !w.problem);
  const open = together.filter((w) => plan.tasks.find((t) => t.id === w.taskId)?.status !== 'Done');
  // One command for everything combined, once all of it is accepted: the branch cannot be taken in parts.
  const combined = accepted.filter((w) => together.some((t) => t.taskId === w.taskId));
  const left: { key: string; name: string; title: string; branch: string }[] = [
    ...(autopilot.branch && combined.length && !open.length ? [{ key: 'all', name: '', title: `Tout le travail accepté (${combined.map((w) => `T-${w.taskNumber}`).toReversed().join(', ')})`, branch: autopilot.branch }] : []),
    ...accepted.filter((w) => !combined.includes(w) && !w.carries.length).toReversed().map((w) => ({ key: w.id, name: `T-${w.taskNumber}`, title: w.taskTitle, branch: w.branch })),
  ];
  if (!left.length)
    return open.length ? (
      <DeskCard title="Travail accepté, à intégrer" open={false}>
        <p className="break-words text-body-regular">Le travail réuni contient encore {open.map((w) => `T-${w.taskNumber}`).join(', ')}, que tu n’as pas accepté. Quand tout sera accepté, Atlas te donnera une seule commande.</p>
      </DeskCard>
    ) : null;
  return (
    <DeskCard title="Travail accepté, à intégrer" detail={plural(left.length, 'branche')}>
      <p className="mb-2 text-body-regular">Atlas ne fusionne rien. Lance ces commandes toi-même dans ton dossier principal, quand tu veux ce travail dans ta branche.</p>
      <ul className="divide-y divide-separator-border">
        {left.map((w) => (
          <li key={w.key} className={ROW}>
            <span className="min-w-0 flex-1 basis-60">
              <span className="block break-words text-body-medium"><span className="text-text-secondary">{w.name}</span> {w.title}</span>
              <code className="break-all font-mono text-body-2-regular">git merge {w.branch}</code>
            </span>
            <Button variant="secondary" size="xs" leadingIcon={RiFileCopyLine} aria-label={`Copier la commande : git merge ${w.branch}`} onClick={() => navigator.clipboard.writeText(`git merge ${w.branch}`).then(() => toast('Commande copiée', { status: 'success' }), () => toast('Copie impossible', { status: 'error', description: 'Sélectionne la commande à la main.' }))}>
              Copier
            </Button>
          </li>
        ))}
      </ul>
    </DeskCard>
  );
}
