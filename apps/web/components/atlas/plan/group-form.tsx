'use client';
import type { Epic, Milestone } from '@atlas/shared';
import { useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { AlertDialog, Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf } from '@/lib/api';

type Item = Partial<Milestone & Epic>;
export type Editing = { item?: Item; deleting?: boolean } | null;

const TEXT = {
  epics: { create: 'Nouvel épic', edit: 'Modifier l’épic', body: 'Objectif', remove: 'Supprimer l’épic', effect: 'Un épic qui contient des tâches ne peut pas être supprimé.' },
  milestones: { create: 'Nouveau jalon', edit: 'Modifier le jalon', body: 'Description', remove: 'Supprimer le jalon', effect: 'Ses tâches restent dans le plan, sans jalon.' },
};

function Form({ kind, projectId, item, close, onSaved }: { kind: keyof typeof TEXT; projectId: string; item?: Item; close: () => void; onSaved: () => unknown }) {
  const bodyKey = kind === 'epics' ? 'objective' : 'description';
  const [title, setTitle] = useState(item?.title ?? '');
  const [text, setText] = useState(item?.[bodyKey] ?? '');
  const [targetDate, setDate] = useState(item?.targetDate ?? '');
  const save = useSave();
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        const body = { title, [bodyKey]: text, ...(kind === 'milestones' && { targetDate: targetDate || null }) };
        await (item ? api('PATCH', `/${kind}/${item.id}`, { version: item.version, ...body }) : api('POST', `/projects/${projectId}/${kind}`, body));
        close();
        await onSaved();
      })}
    >
      <ModalHeader title={item ? TEXT[kind].edit : TEXT[kind].create} closeLabel="Fermer" />
      <ModalBody>
        <div className="flex flex-col gap-4">
          <Input label="Titre" isRequired validationBehavior="aria" maxLength={200} value={title} onChange={(v) => { save.clear('title'); setTitle(v); }} {...save.field('title')} />
          <Textarea label={TEXT[kind].body} rows={3} value={text} onChange={(v) => { save.clear(bodyKey); setText(v); }} isInvalid={!!save.fields[bodyKey]} hint={save.fields[bodyKey]} />
          {kind === 'milestones' && <Input type="date" label="Date cible" hint="Facultative." value={targetDate} onChange={(v) => { save.clear('targetDate'); setDate(v); }} {...save.field('targetDate')} />}
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          Annuler
        </Button>
        <Button type="submit" disabled={save.saving}>
          Enregistrer
        </Button>
      </ModalFooter>
    </form>
  );
}

/** Create, edit and delete dialogs of epics and milestones. */
export function GroupDialogs({ kind, projectId, editing, setEditing, onSaved }: { kind: keyof typeof TEXT; projectId: string; editing: Editing; setEditing: (e: Editing) => void; onSaved: () => unknown }) {
  const item = editing?.item;
  const closed = (open: boolean) => !open && setEditing(null);
  return (
    <>
      <Modal isOpen={!!editing && !editing.deleting} onOpenChange={closed} isDismissable={false} size="md">
        {({ close }) => <Form kind={kind} projectId={projectId} item={item} close={close} onSaved={onSaved} />}
      </Modal>
      <AlertDialog
        isOpen={!!editing?.deleting}
        onOpenChange={closed}
        title={`${TEXT[kind].remove} « ${item?.title ?? ''} » ?`}
        description={TEXT[kind].effect}
        confirmLabel="Supprimer"
        cancelLabel="Annuler"
        pendingLabel="Suppression…"
        onConfirm={async () => {
          try {
            await api('DELETE', `/${kind}/${item!.id}?version=${item!.version}`);
          } catch (e) {
            toast('Suppression impossible', { status: 'error', description: messageOf(e) });
            throw e;
          } finally {
            await onSaved();
          }
        }}
      />
    </>
  );
}
