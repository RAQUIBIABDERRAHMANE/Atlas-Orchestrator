'use client';
import { AGENTS, isDefinitionOpen, type Plan, PRIORITIES, RISKS, SIZES, type Task, tr } from '@atlas/shared';
import { useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api } from '@/lib/api';
import { AGENT, parseList, PRIORITY, RISK, SIZE } from '@/lib/labels';

const NONE = 'none';

function Choice({ label, value, options, onChange, isDisabled }: { label: string; value: string | null; options: [string, string][]; onChange: (v: string | null) => void; isDisabled?: boolean }) {
  return (
    <Select label={label} isDisabled={isDisabled} selectedKey={value ?? NONE} onSelectionChange={(k) => onChange(k === NONE ? null : String(k))}>
      {[[NONE, tr('Non précisé')] as [string, string], ...options].map(([id, text]) => (
        <SelectItem key={id} id={id}>
          {text}
        </SelectItem>
      ))}
    </Select>
  );
}

function Form({ projectId, plan, task, epicId, close, onSaved }: { projectId: string; plan: Plan; task?: Task; epicId: string | null; close: () => void; onSaved: () => unknown }) {
  const [v, setV] = useState({
    title: task?.title ?? '',
    description: task?.description ?? '',
    criteria: task?.acceptanceCriteria.join('\n') ?? '',
    priority: task?.priority ?? 'P1',
    agent: task?.agent ?? null,
    epicId: task ? task.epicId : epicId,
    milestoneId: task?.milestoneId ?? null,
    size: task?.size ?? null,
    risk: task?.risk ?? null,
    labels: task?.labels.join(', ') ?? '',
    dependsOn: task?.dependsOn ?? [],
  });
  const [filter, setFilter] = useState('');
  const save = useSave();
  const set = (key: string) => (value: unknown) => {
    save.clear(key === 'criteria' ? 'acceptanceCriteria' : key);
    setV((c) => ({ ...c, [key]: value }));
  };
  const locked = !!task && !isDefinitionOpen(task.status);
  const others = plan.tasks.filter((t) => t.id !== task?.id && (t.status !== 'Cancelled' || v.dependsOn.includes(t.id)));
  const shown = others.filter((t) => `T-${t.number} ${t.title}`.toLocaleLowerCase('fr').includes(filter.trim().toLocaleLowerCase('fr')));
  const pairs = <K extends string>(keys: readonly K[], labels: Record<K, string>) => keys.map((k): [string, string] => [k, labels[k]]);
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        const { criteria, labels, ...rest } = v;
        const body = { ...rest, labels: parseList(labels), acceptanceCriteria: criteria.split('\n').map((c) => c.trim()).filter(Boolean) };
        const saved = task ? await api<Task>('PATCH', `/tasks/${task.id}`, { version: task.version, ...body }) : await api<Task>('POST', `/projects/${projectId}/tasks`, body);
        close();
        toast(task?.approvedAt && !saved.approvedAt ? tr('Tâche modifiée : approuve-la de nouveau') : tr('Tâche enregistrée'), { status: 'success' });
        await onSaved();
      })}
    >
      <ModalHeader
        title={task ? tr`Modifier T-${task.number}` : tr('Nouvelle tâche')}
        closeLabel={tr('Fermer')}
        description={locked ? tr('La tâche a commencé : son contenu approuvé ne change plus. Le reste peut changer.') : task?.approvedAt ? tr('Changer le titre, la description, les critères, l’attribution ou les dépendances demandera une nouvelle approbation.') : undefined}
      />
      <ModalBody>
        <div className="flex flex-col gap-4">
          <Input label={tr('Titre')} isRequired validationBehavior="aria" maxLength={200} isDisabled={locked} value={v.title} onChange={set('title')} {...save.field('title')} />
          <Textarea label={tr('Description')} rows={5} isDisabled={locked} value={v.description} onChange={set('description')} isInvalid={!!save.fields.description} hint={save.fields.description} />
          <Textarea label={tr('Critères d’acceptation')} rows={4} isDisabled={locked} value={v.criteria} onChange={set('criteria')} isInvalid={!!save.fields.acceptanceCriteria} hint={save.fields.acceptanceCriteria ?? tr('Un critère par ligne. Il en faut au moins un pour approuver la tâche.')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label={tr('Priorité')} selectedKey={v.priority} onSelectionChange={set('priority')}>
              {PRIORITIES.map((p) => (
                <SelectItem key={p} id={p}>
                  {PRIORITY[p]}
                </SelectItem>
              ))}
            </Select>
            <Choice label={tr('Confiée à')} isDisabled={locked} value={v.agent} options={pairs(AGENTS, AGENT)} onChange={set('agent')} />
            <Choice label={tr('Épic')} value={v.epicId} options={plan.epics.map((e) => [e.id, e.title])} onChange={set('epicId')} />
            <Choice label={tr('Jalon')} value={v.milestoneId} options={plan.milestones.map((m) => [m.id, m.title])} onChange={set('milestoneId')} />
            <Choice label={tr('Taille')} value={v.size} options={pairs(SIZES, SIZE)} onChange={set('size')} />
            <Choice label={tr('Risque')} value={v.risk} options={pairs(RISKS, RISK)} onChange={set('risk')} />
          </div>
          <Input label={tr('Étiquettes')} hint={tr('Séparées par des virgules.')} value={v.labels} onChange={set('labels')} {...save.field('labels')} />
          {others.length > 0 && (
            <fieldset disabled={locked} className="flex flex-col gap-2">
              <legend className="mb-2 text-body-medium text-text-primary">{tr('Commence après')}</legend>
              {others.length > 8 && <Input aria-label={tr('Filtrer les tâches')} placeholder={tr('Filtrer')} size="small" value={filter} onChange={setFilter} />}
              <div className="flex max-h-48 flex-col gap-2 overflow-y-auto rounded-xl border border-border-button-default p-3">
                {shown.map((t) => (
                  <Checkbox key={t.id} isDisabled={locked} isSelected={v.dependsOn.includes(t.id)} onChange={(on) => set('dependsOn')(on ? [...v.dependsOn, t.id] : v.dependsOn.filter((d) => d !== t.id))}>
                    {`T-${t.number} ${t.title}`}
                  </Checkbox>
                ))}
              </div>
              {save.fields.dependsOn && <FormMessage>{save.fields.dependsOn}</FormMessage>}
            </fieldset>
          )}
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Annuler')}
        </Button>
        <Button type="submit" disabled={save.saving}>
          {tr('Enregistrer')}
        </Button>
      </ModalFooter>
    </form>
  );
}

/** A click beside the form must not lose what was typed. */
export function TaskModal({ isOpen, onOpenChange, ...form }: { isOpen: boolean; onOpenChange: (open: boolean) => void; projectId: string; plan: Plan; task?: Task; epicId?: string | null; onSaved: () => unknown }) {
  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} isDismissable={false} size="lg">
      {({ close }) => <Form {...form} epicId={form.epicId ?? null} close={close} />}
    </Modal>
  );
}
