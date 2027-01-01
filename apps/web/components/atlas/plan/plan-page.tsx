'use client';
import { isActive, type Plan, plural, type Task, tr } from '@atlas/shared';
import { RiAddLine, RiDeleteBinLine, RiEditLine, RiQuillPenLine } from '@remixicon/react';
import Link from 'next/link';
import { useState } from 'react';
import { Glide } from '@/components/atlas/glide';
import { useProject } from '@/components/atlas/project-context';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { RunDetails, RunState } from '@/components/atlas/run';
import { LaunchReady } from '@/components/atlas/runtime/launch';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import { IconButton } from '@/components/atlas/icon-button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { AlertDialog, Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi, usePolling } from '@/lib/api';
import { TASK_STATUS } from '@/lib/labels';
import { useLive } from '@/lib/live';
import { groupByEpic } from '@/lib/plan';
import { cx } from '@/utils/cx';
import { Board } from './board';
import { type Editing, GroupDialogs } from './group-form';
import { StatusSelect, useMove } from './move';
import { ShiftButtons } from './shift';
import { TaskModal } from './task-form';
import { TaskContent, TaskFacts } from './task-parts';


function ProposeForm({ projectId, hasTasks, close, onStarted }: { projectId: string; hasTasks: boolean; close: () => void; onStarted: (p: Plan) => void }) {
  const [instructions, setInstructions] = useState('');
  const save = useSave();
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        onStarted(await api<Plan>('POST', `/projects/${projectId}/plan/propose`, { instructions }));
        close();
      })}
    >
      <ModalHeader title={tr('Faire proposer un plan')} closeLabel={tr('Fermer')} description={hasTasks ? tr('Atlas ajoute ce qui manque. Il ne change aucune tâche existante.') : tr('Atlas lit les documents approuvés et propose les épics, les tâches et leur ordre. Rien ne démarre sans ton approbation.')} />
      <ModalBody>
        <div className="flex flex-col gap-4">
          <Textarea label={tr('Consignes')} rows={4} value={instructions} onChange={(v) => { save.clear('instructions'); setInstructions(v); }} isInvalid={!!save.fields.instructions} hint={save.fields.instructions ?? tr('Facultatif. Par exemple : « seulement la première version ».')} />
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Annuler')}
        </Button>
        <Button type="submit" disabled={save.saving}>
          {tr('Lancer la proposition')}
        </Button>
      </ModalFooter>
    </form>
  );
}

export function PlanPage({ view }: { view: 'list' | 'board' }) {
  const { project } = useProject();
  const base = `/projects/${project.id}`;
  const plan = useApi<Plan>(`${base}/plan`);
  const { reload, setData } = plan;
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<'propose' | 'task' | 'approve' | 'discard' | null>(null);
  const [epicId, setEpicId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const { move, ahead, dialog } = useMove(reload);
  const active = !!plan.data?.run && isActive(plan.data.run.status);
  usePolling(active, reload);
  useLive(reload);
  const readOnly = project.status === 'Archived';
  const toggle = (name: typeof open) => (on: boolean) => setOpen(on ? name : null);
  const act = async (path: string, body: object, done: string, failed: string) => {
    try {
      setData(await api<Plan>('POST', `${base}/plan/${path}`, body));
      setPicked(new Set());
      toast(done, { status: 'success' });
    } catch (e) {
      toast(failed, { status: 'error', description: messageOf(e) });
      await reload();
      throw e;
    }
  };

  return (
    <Loaded {...plan}>
      {(data) => {
        const { tasks, epics, run, proposalBlocker } = data;
        const waiting = tasks.filter((t) => t.status === 'Backlog');
        // The board has no boxes to tick: it approves everything that waits, and the list lets the owner choose.
        const chosen = view === 'board' ? waiting : waiting.filter((t) => picked.has(t.id));
        const fresh = run?.status === 'Completed' ? tasks.filter((t) => t.runId === run.id && t.deletable && t.version === 1) : [];
        const pick = (ids: string[], on: boolean) => setPicked((p) => new Set(on ? [...p, ...ids] : [...p].filter((id) => !ids.includes(id))));
        const row = (t: Task, i: number, all: Task[]) => (
          <li key={t.id} className="py-3" aria-label={`T-${t.number} ${t.title}`}>
            <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
              {!readOnly && t.status === 'Backlog' && <Checkbox className="mt-0.5" aria-label={tr`Choisir T-${t.number}`} isSelected={picked.has(t.id)} onChange={(on) => pick([t.id], on)} />}
              <div className="min-w-0 flex-1 basis-60">
                <Link href={`${base}/tasks/${t.id}`} className="break-words rounded-sm text-body-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                  <span className="text-text-secondary">T-{t.number}</span> {t.title}
                </Link>
                <TaskFacts task={t} plan={data} />
                <details className="mt-1">
                  <summary className="w-fit cursor-pointer rounded-sm text-caption-1-medium text-text-secondary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr('Contenu')}</summary>
                  <div className="mt-3">
                    <TaskContent task={t} plan={data} />
                  </div>
                </details>
              </div>
              {readOnly ? (
                <Chip variant="caption" color={TASK_STATUS[t.status].color}>
                  {TASK_STATUS[t.status].label}
                </Chip>
              ) : (
                <div className="flex items-center gap-1">
                  <StatusSelect task={t} onMove={move} className="w-36" />
                  <ShiftButtons path={`/tasks/${t.id}`} name={`T-${t.number}`} first={i === 0} last={i === all.length - 1} onMoved={reload} />
                </div>
              )}
            </div>
          </li>
        );
        return (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <nav aria-label={tr('Affichage du plan')} className="flex rounded-xl bg-background-secondary-default p-1">
                {([['board', 'Kanban', `${base}/tasks`], ['list', 'Plan', `${base}/tasks/list`]] as const).map(([id, label, href]) => (
                  <Link key={id} href={href} aria-current={view === id ? 'page' : undefined} className={cx('relative rounded-lg px-3 py-1.5 text-body-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-border-focus-ring', view === id ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary')}>
                    {view === id && <Glide id="plan-view" className="inset-0 rounded-lg bg-background-primary-default" />}
                    <span className="relative">{label}</span>
                  </Link>
                ))}
              </nav>
              {!readOnly && (
                <div className="ml-auto flex flex-wrap gap-2">
                  <LaunchReady projectId={project.id} tasks={tasks} onDone={reload} />
                  <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => setEditing({})}>
                    {tr('Épic')}
                  </Button>
                  <Button variant="secondary" leadingIcon={RiAddLine} onClick={() => { setEpicId(null); setOpen('task'); }}>
                    {tr('Tâche')}
                  </Button>
                  {!proposalBlocker && !active && (
                    <Button variant={tasks.length ? 'secondary' : 'primary'} leadingIcon={RiQuillPenLine} onClick={() => setOpen('propose')}>
                      {tasks.length ? tr('Compléter avec Atlas') : tr('Faire proposer un plan')}
                    </Button>
                  )}
                </div>
              )}
            </div>
            {run && run.status !== 'Completed' && (
              <div className="mb-4">
                <RunState run={run} busy={tr('Atlas prépare le plan. Tu peux quitter cette page.')} onChange={reload} />
              </div>
            )}
            {proposalBlocker && !readOnly && (
              <p className="mb-4 text-body-regular text-text-secondary">
                {proposalBlocker}{' '}
                <Link href={`${base}/documents/prd`} className="rounded-sm underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                  {tr('Ouvrir le PRD')}
                </Link>
              </p>
            )}
            {run && fresh.length > 0 && !readOnly && (
              <Panel className="mb-4">
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <p className="min-w-0 flex-1 basis-60 text-body-regular">{fresh.length > 1 ? tr`Atlas a proposé ${fresh.length} tâches que tu n’as pas encore modifiées ni approuvées.` : tr('Atlas a proposé une tâche que tu n’as pas encore modifiée ni approuvée.')}</p>
                  <Button variant="secondary" size="small" onClick={() => setOpen('discard')}>
                    {tr('Retirer la proposition')}
                  </Button>
                </div>
                <RunDetails run={run} />
              </Panel>
            )}
            {!readOnly && view === 'list' && waiting.length > 0 && (
              <div className="sticky top-2 z-10 mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-3">
                <Checkbox isSelected={chosen.length === waiting.length} isIndeterminate={chosen.length > 0 && chosen.length < waiting.length} onChange={(on) => pick(waiting.map((t) => t.id), on)}>
                  {tr`${plural(waiting.length, tr('tâche'))} à approuver`}
                </Checkbox>
                <Button className="ml-auto" size="small" disabled={!chosen.length} onClick={() => setOpen('approve')}>
                  {chosen.length === waiting.length ? tr('Approuver tout le plan') : tr`Approuver la sélection (${chosen.length})`}
                </Button>
              </div>
            )}
            {!readOnly && view === 'board' && waiting.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-3">
                <p className="ps-1 text-body-medium">{tr`${plural(waiting.length, tr('tâche'))} à approuver`}</p>
                <div className="ml-auto flex flex-wrap gap-2">
                  <ButtonLink size="small" variant="secondary" href={`${base}/tasks/list`}>
                    {tr('Lire et choisir')}
                  </ButtonLink>
                  <Button size="small" onClick={() => setOpen('approve')}>
                    {tr('Approuver tout le plan')}
                  </Button>
                </div>
              </div>
            )}
            {!tasks.length && !epics.length ? (
              <Panel>
                <p className="text-body-regular text-text-secondary">{tr('Le plan est vide. Atlas peut le proposer à partir de tes documents approuvés, ou tu peux ajouter tes tâches toi-même.')}</p>
              </Panel>
            ) : view === 'board' ? (
              <Board plan={data} projectId={project.id} readOnly={readOnly} ahead={ahead} onMove={move} />
            ) : (
              <div className="flex flex-col gap-4">
                {groupByEpic(data).map(({ epic, tasks: some }, i) => {
                  if (!epic && !some.length) return null;
                  return (
                    <Panel
                      key={epic?.id ?? 'none'}
                      title={epic?.title ?? tr('Sans épic')}
                      action={
                        epic && !readOnly ? (
                          <span className="flex shrink-0 items-center">
                            <IconButton label={tr`Ajouter une tâche à ${epic.title}`} icon={RiAddLine} onClick={() => { setEpicId(epic.id); setOpen('task'); }} />
                            <IconButton label={tr`Modifier ${epic.title}`} icon={RiEditLine} onClick={() => setEditing({ item: epic })} />
                            {!some.length && <IconButton label={tr`Supprimer ${epic.title}`} icon={RiDeleteBinLine} onClick={() => setEditing({ item: epic, deleting: true })} />}
                            <ShiftButtons path={`/epics/${epic.id}`} name={epic.title} first={i === 0} last={i === epics.length - 1} onMoved={reload} />
                          </span>
                        ) : undefined
                      }
                    >
                      {epic?.objective && <p className="mb-2 break-words text-body-regular text-text-secondary">{epic.objective}</p>}
                      {some.length ? <ul className="divide-y divide-separator-border">{some.map(row)}</ul> : <p className="text-body-regular text-text-secondary">{tr('Aucune tâche.')}</p>}
                    </Panel>
                  );
                })}
              </div>
            )}
            {dialog}
            <GroupDialogs kind="epics" projectId={project.id} editing={editing} setEditing={setEditing} onSaved={reload} />
            <TaskModal isOpen={open === 'task'} onOpenChange={toggle('task')} projectId={project.id} plan={data} epicId={epicId} onSaved={reload} />
            <Modal isOpen={open === 'propose'} onOpenChange={toggle('propose')} size="md">
              {({ close }) => <ProposeForm projectId={project.id} hasTasks={tasks.length > 0} close={close} onStarted={setData} />}
            </Modal>
            <AlertDialog
              isOpen={open === 'approve'}
              onOpenChange={toggle('approve')}
              variant="default"
              title={tr`Approuver ${plural(chosen.length, tr('tâche'))} ?`}
              description={tr('Celles dont les dépendances sont terminées deviennent prêtes. Aucun agent ne démarre sans ton ordre. Changer leur contenu demandera une nouvelle approbation.')}
              confirmLabel={tr('Approuver')}
              cancelLabel={tr('Annuler')}
              pendingLabel={tr('Approbation…')}
              onConfirm={() => act('approve', { tasks: chosen.map(({ id, version }) => ({ id, version })) }, tr('Tâches approuvées'), tr('Approbation impossible'))}
            >
              <ul className="max-h-60 overflow-y-auto text-body-regular">
                {chosen.map((t) => (
                  <li key={t.id} className="break-words">
                    T-{t.number} {t.title}
                  </li>
                ))}
              </ul>
            </AlertDialog>
            <AlertDialog
              isOpen={open === 'discard'}
              onOpenChange={toggle('discard')}
              title={tr`Retirer ${plural(fresh.length, tr('tâche'))} ?`}
              description={tr('Les tâches que tu as modifiées ou approuvées restent.')}
              confirmLabel={tr('Retirer')}
              cancelLabel={tr('Annuler')}
              pendingLabel={tr('Retrait…')}
              onConfirm={() => act('discard', { runId: run!.id }, tr('Proposition retirée'), tr('Retrait impossible'))}
            />
          </>
        );
      }}
    </Loaded>
  );
}
