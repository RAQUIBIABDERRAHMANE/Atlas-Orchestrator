'use client';
import { ownerMoves, type Task, type TaskStatus, tr } from '@atlas/shared';
import { useParams, useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf } from '@/lib/api';
import { TASK_STATUS } from '@/lib/labels';

type Asking = 'Blocked' | 'Done' | 'Cancelled';
const TITLE: Record<Asking, string> = { get Blocked() { return tr('Bloquer'); }, get Done() { return tr('Terminer'); }, get Cancelled() { return tr('Annuler'); } };

function MoveForm({ task, to, close, onMoved }: { task: Task; to: Asking; close: () => void; onMoved: () => unknown }) {
  const [reason, setReason] = useState('');
  const [unblockCondition, setCondition] = useState('');
  const [evidence, setEvidence] = useState('');
  const [override, setOverride] = useState(false);
  const save = useSave();
  const area = (name: string, label: string, value: string, set: (v: string) => void, hint?: string) => (
    <Textarea label={label} rows={3} value={value} onChange={(v) => { save.clear(name); set(v); }} isInvalid={!!save.fields[name]} hint={save.fields[name] ?? hint} />
  );
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        await api('POST', `/tasks/${task.id}/move`, { version: task.version, to, reason, ...(to === 'Blocked' && { unblockCondition }), ...(to === 'Done' && (override ? { override } : { evidence, reason: '' })) });
        close();
        await onMoved();
      })}
    >
      <ModalHeader title={`${TITLE[to]} T-${task.number}`} description={task.title} closeLabel={tr('Fermer')} />
      <ModalBody>
        <div className="flex flex-col gap-4">
          {to === 'Blocked' && (
            <>
              {area('reason', tr('Ce qui bloque'), reason, setReason)}
              {area('unblockCondition', tr('Ce qui débloquerait'), unblockCondition, setCondition, tr('Facultatif'))}
            </>
          )}
          {to === 'Cancelled' && area('reason', tr('Raison'), reason, setReason, tr('Facultatif. Les tâches qui en dépendent resteront en attente.'))}
          {to === 'Done' && (
            <>
              {!override && area('evidence', tr('Preuve'), evidence, setEvidence, tr('Test réussi, résultat observé, lien ou commit.'))}
              <Checkbox isSelected={override} onChange={(on) => { save.clear('evidence', 'reason'); setOverride(on); }}>
                {tr('Accepter sans preuve')}
              </Checkbox>
              {override && area('reason', tr('Pourquoi tu l’acceptes sans preuve'), reason, setReason, tr('Cette raison reste dans le journal.'))}
            </>
          )}
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Revenir')}
        </Button>
        <Button type="submit" disabled={save.saving}>
          {{ Blocked: tr('Bloquer la tâche'), Done: tr('Terminer la tâche'), Cancelled: tr('Annuler la tâche') }[to]}
        </Button>
      </ModalFooter>
    </form>
  );
}

/** A move the server has not confirmed yet. */
export interface Ahead {
  id: string;
  to: TaskStatus;
}

/** Asks for what a move needs, then lets the server decide. `ahead` is shown meanwhile, and dropped at once if it refuses. */
export function useMove(onMoved: () => unknown): { move: (task: Task, to: TaskStatus) => void; ahead: Ahead | null; dialog: ReactNode } {
  const [asking, setAsking] = useState<{ task: Task; to: Asking } | null>(null);
  const [ahead, setAhead] = useState<Ahead | null>(null);
  const router = useRouter();
  const { id: projectId } = useParams<{ id: string }>();
  const move = (task: Task, to: TaskStatus) => {
    // An agent's work is accepted on its review page, next to its changes and checks.
    if (to === 'Done' && task.attempts && ownerMoves(task).includes(to)) return router.push(`/projects/${projectId}/tasks/${task.id}/review`);
    if ((to === 'Blocked' || to === 'Done' || to === 'Cancelled') && ownerMoves(task).includes(to)) return setAsking({ task, to });
    const mine = { id: task.id, to };
    const settle = () => setAhead((a) => (a === mine ? null : a));
    if (ownerMoves(task).includes(to)) setAhead(mine);
    api('POST', `/tasks/${task.id}/move`, { version: task.version, to, ...(to === 'Blocked' && { reason: '-' }), ...(to === 'Done' && { evidence: '-' }) })
      .catch((e: unknown) => {
        settle();
        toast(tr('Déplacement refusé'), { status: 'error', description: messageOf(e) });
      })
      .then(onMoved)
      .finally(settle);
  };
  const dialog = (
    <Modal isOpen={!!asking} onOpenChange={(open) => !open && setAsking(null)} size="md">
      {({ close }) => asking && <MoveForm {...asking} close={close} onMoved={onMoved} />}
    </Modal>
  );
  return { move, ahead, dialog };
}

/** The current status, and only the moves that are possible from it. */
export function StatusSelect({ task, onMove, className }: { task: Task; onMove: (task: Task, to: TaskStatus) => void; className?: string }) {
  return (
    <Select
      aria-label={tr`Statut de T-${task.number}`}
      size="sm"
      className={className}
      triggerClassName="border-transparent bg-background-secondary-default shadow-none"
      selectedKey={task.status}
      onSelectionChange={(k) => k && k !== task.status && onMove(task, k as TaskStatus)}
    >
      {[task.status, ...ownerMoves(task)].map((s) => (
        <SelectItem key={s} id={s}>
          {TASK_STATUS[s].label}
        </SelectItem>
      ))}
    </Select>
  );
}
