'use client';
import { type ExecutionSummary, isRunner, type LaunchGroupResult, type LaunchPreview, type Task, tr } from '@atlas/shared';
import { RiPlayLine } from '@remixicon/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Loaded } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { NumberField } from '@/components/base/number-field/number-field';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, useApi } from '@/lib/api';
import { AGENT } from '@/lib/labels';
import { EffortField, keepEffort, ModelField } from './options';

const LAUNCHABLE = ['Ready', 'In Progress', 'Blocked'];
export const canAsk = (task: Task) => isRunner(task.agent) && LAUNCHABLE.includes(task.status);

type Launched = (() => unknown) | undefined;

function LaunchForm({ task, preview, close, onLaunched }: { task: Task; preview: LaunchPreview; close: () => void; onLaunched: Launched }) {
  const router = useRouter();
  const save = useSave();
  const [values, setValues] = useState({ ...preview.defaults, instructions: '', allowUnmerged: false });
  const set = (patch: Partial<typeof values>) => {
    save.clear(...Object.keys(patch));
    setValues({ ...values, ...patch });
  };
  const { agent, blockers, unmerged, warnings, base, workspace, setupCommand } = preview;
  const effort = agent?.capabilities.find((c) => c.label.includes('effort') && c.support !== 'yes');
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        const e = await api<ExecutionSummary>('POST', `/tasks/${task.id}/launch`, { version: task.version, ...values });
        close();
        if (onLaunched) await onLaunched();
        else router.push(`/executions/${e.id}`);
      })}
    >
      <ModalBody>
        <div className="flex flex-col gap-4">
          {blockers.length > 0 && (
            <ul role="alert" className="flex list-disc flex-col gap-1 pl-5 text-body-medium text-text-error-primary">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
          {warnings.map((w) => (
            <p key={w} className="text-body-regular">
              <strong className="text-body-medium">{tr('À savoir :')}</strong> {w}
            </p>
          ))}
          {agent && !blockers.length && (
            <>
              <p className="break-words text-body-regular text-text-secondary">
                {workspace ? tr`Reprend la copie de travail existante, sur la branche ${workspace.branch}.` : base && tr`Crée une copie de travail à partir de ${base.branch ? tr`la branche ${base.branch}` : tr('l’état actuel')} (${base.commit.slice(0, 8)}).`}{' '}{tr('Ton dossier principal ne change pas.')}
                {setupCommand && tr` Lance d’abord « ${setupCommand} ».`}
              </p>
              <p className="text-body-regular text-text-secondary">{agent.containment}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <ModelField agent={agent} label={tr('Modèle demandé')} value={values.model} onChange={(model) => set({ model, effort: keepEffort(agent, model, values.effort) })} error={save.fields.model} />
                <EffortField agent={agent} model={values.model} value={values.effort} onChange={(v) => set({ effort: v })} />
              </div>
              {effort && <p className="text-caption-1-regular text-text-secondary">{tr`Effort : ${effort.detail}`}</p>}
              <NumberField label={tr('Durée maximale (minutes)')} minValue={1} maxValue={480} value={values.timeoutMinutes} onChange={(n) => set({ timeoutMinutes: Number.isNaN(n) ? preview.defaults.timeoutMinutes : n })} isInvalid={!!save.fields.timeoutMinutes} hint={save.fields.timeoutMinutes} />
              <Textarea label={tr('Consignes pour cette tentative')} rows={3} value={values.instructions} onChange={(instructions) => set({ instructions })} isInvalid={!!save.fields.instructions} hint={save.fields.instructions ?? tr('Facultatif. La tâche approuvée est déjà transmise.')} />
              {unmerged.length > 0 && (
                <div>
                  <p className="mb-2 text-body-regular">{tr`Le travail de ${unmerged.join(', ')} n’est pas dans le point de départ. Fusionne-le d’abord si cette tâche en a besoin.`}</p>
                  <Checkbox isSelected={values.allowUnmerged} onChange={(allowUnmerged) => set({ allowUnmerged })}>
                    {tr('Lancer sans ce travail')}
                  </Checkbox>
                </div>
              )}
            </>
          )}
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Annuler')}
        </Button>
        <Button type="submit" disabled={save.saving || blockers.length > 0 || (unmerged.length > 0 && !values.allowUnmerged)}>
          {save.saving ? tr('Lancement…') : tr('Lancer')}
        </Button>
      </ModalFooter>
    </form>
  );
}

function LaunchDialog({ task, close, onLaunched }: { task: Task; close: () => void; onLaunched: Launched }) {
  const preview = useApi<LaunchPreview>(`/tasks/${task.id}/launch`);
  return (
    <>
      <ModalHeader title={tr`Confier T-${task.number} à ${AGENT[task.agent!]}`} description={task.title} closeLabel={tr('Fermer')} />
      {preview.data ? (
        <LaunchForm task={task} preview={preview.data} close={close} onLaunched={onLaunched} />
      ) : (
        <ModalBody>
          <Loaded {...preview}>{() => null}</Loaded>
        </ModalBody>
      )}
    </>
  );
}

/** Opens the log of the new attempt, or calls `onLaunched` to stay here. */
export function LaunchButton({ task, again, onLaunched }: { task: Task; again?: boolean; onLaunched?: () => unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="small" leadingIcon={RiPlayLine} onClick={() => setOpen(true)}>
        {again ? tr('Relancer l’agent') : tr('Lancer l’agent')}
      </Button>
      <Modal isOpen={open} onOpenChange={setOpen} size="md">
        {({ close }) => <LaunchDialog task={task} close={close} onLaunched={onLaunched} />}
      </Modal>
    </>
  );
}

function GroupForm({ projectId, tasks, close, onDone }: { projectId: string; tasks: Task[]; close: () => void; onDone: () => unknown }) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<LaunchGroupResult[]>([]);
  const save = useSave();
  const chosen = tasks.filter((t) => !off.has(t.id));
  const problem = (id: string) => refused.find((r) => r.taskId === id)?.problem;
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        const results = await api<LaunchGroupResult[]>('POST', `/projects/${projectId}/launch`, { tasks: chosen.map(({ id, version }) => ({ id, version })) });
        const started = results.filter((r) => r.executionId).length;
        if (started) toast(started > 1 ? tr`${started} tâches lancées` : tr('Une tâche lancée'), { status: 'success' });
        setRefused(results.filter((r) => r.problem));
        await onDone();
        if (started === results.length) close();
      })}
    >
      <ModalHeader title={tr('Lancer les tâches prêtes')} description={tr('Chacune a sa copie de travail et les réglages par défaut de son agent. Atlas les démarre selon la limite de sessions.')} closeLabel={tr('Fermer')} />
      <ModalBody>
        <ul className="flex flex-col gap-3">
          {tasks.map((t) => (
            <li key={t.id}>
              <Checkbox isSelected={!off.has(t.id)} onChange={(on) => setOff((s) => new Set(on ? [...s].filter((x) => x !== t.id) : [...s, t.id]))}>
                {`T-${t.number} ${t.title} (${AGENT[t.agent!]})`}
              </Checkbox>
              {problem(t.id) && <p className="mt-1 text-body-2-regular text-text-error-primary">{problem(t.id)}</p>}
            </li>
          ))}
          {!tasks.length && <li className="text-body-regular">{tr('Tout est lancé.')}</li>}
        </ul>
        <FormMessage>{save.message}</FormMessage>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Fermer')}
        </Button>
        <Button type="submit" disabled={save.saving || !chosen.length}>
          {save.saving ? tr('Lancement…') : tr`Lancer (${chosen.length})`}
        </Button>
      </ModalFooter>
    </form>
  );
}

export function LaunchReady({ projectId, tasks, onDone }: { projectId: string; tasks: Task[]; onDone: () => unknown }) {
  const ready = tasks.filter((t) => t.status === 'Ready' && isRunner(t.agent) && !t.issues.length);
  const [open, setOpen] = useState(false);
  if (!ready.length && !open) return null;
  return (
    <>
      <Button leadingIcon={RiPlayLine} onClick={() => setOpen(true)}>
        {tr`Lancer les tâches prêtes (${ready.length})`}
      </Button>
      <Modal isOpen={open} onOpenChange={setOpen} size="md">
        {({ close }) => <GroupForm projectId={projectId} tasks={ready} close={close} onDone={onDone} />}
      </Modal>
    </>
  );
}
