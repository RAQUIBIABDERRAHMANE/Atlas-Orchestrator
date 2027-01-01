'use client';
import { DOCUMENT_LABELS, DOCUMENT_TYPES, type DocumentContent, type DocumentDetail, type DocumentType, isActive, tr } from '@atlas/shared';
import { RiEditLine, RiQuillPenLine } from '@remixicon/react';
import { notFound, useParams } from 'next/navigation';
import { useState } from 'react';
import { DocumentChip } from '@/components/atlas/document-chip';
import { DocumentEditor } from '@/components/atlas/document-editor';
import { Markdown } from '@/components/atlas/markdown';
import { useProject } from '@/components/atlas/project-context';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { RunDetails, RunState } from '@/components/atlas/run';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog, Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi, usePolling } from '@/lib/api';
import { DOCUMENT_STATUS, formatDate } from '@/lib/labels';

function DraftForm({ path, exists, close, onStarted }: { path: string; exists: boolean; close: () => void; onStarted: (d: DocumentDetail) => void }) {
  const [instructions, setInstructions] = useState('');
  const save = useSave();
  return (
    <form
      noValidate
      className="flex min-h-0 flex-col gap-2"
      onSubmit={save.submit(async () => {
        onStarted(await api<DocumentDetail>('POST', `${path}/draft`, { instructions }));
        close();
      })}
    >
      <ModalHeader title={exists ? tr('Faire réviser par Atlas') : tr('Faire rédiger par Atlas')} description={tr('Atlas s’appuie sur ce que tu as confirmé et sur les documents approuvés. Compte environ une à deux minutes.')} closeLabel={tr('Fermer')} />
      <ModalBody>
        <div className="flex flex-col gap-4 pb-2">
          <Textarea label={tr('Consignes')} hint={tr('Facultatif : ce qu’il faut ajouter, corriger ou éviter.')} rows={4} maxLength={5000} value={instructions} onChange={setInstructions} />
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Annuler')}
        </Button>
        <Button type="submit" disabled={save.saving}>
          {tr('Lancer la rédaction')}
        </Button>
      </ModalFooter>
    </form>
  );
}

function Version({ path, number, latest, locked, onEdit, onMoved }: { path: string; number: number; latest: number; locked: boolean; onEdit: (content: string) => void; onMoved: (d: DocumentDetail) => void }) {
  const version = useApi<DocumentContent>(`${path}/versions/${number}`);
  const [approving, setApproving] = useState(false);
  const move = async (action: 'submit' | 'return' | 'approve', done: string) => {
    try {
      const next = await api<DocumentDetail>('POST', `${path}/versions/${number}/${action}`);
      await version.reload();
      onMoved(next);
      toast(done, { status: 'success' });
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
      throw e;
    }
  };
  const quietly = (work: Promise<void>) => void work.catch(() => {});
  return (
    <Loaded {...version}>
      {(v) => (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-3 border-b border-separator-border pb-4">
            <DocumentChip status={v.status} />
            <p className="min-w-0 flex-1 basis-56 text-body-2-regular text-text-secondary">
              {tr`${v.source === 'atlas' ? tr('Rédigé par Atlas') : tr('Écrit par toi')} le ${formatDate(v.createdAt)} : ${v.changeSummary}`}
              {v.approvedAt && tr` · approuvé le ${formatDate(v.approvedAt)}`}
            </p>
            {!locked && (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="small" leadingIcon={RiEditLine} onClick={() => onEdit(v.content)}>
                  {number === latest ? tr('Modifier') : tr('Repartir de cette version')}
                </Button>
                {v.status === 'Draft' && (
                  <Button size="small" onClick={() => quietly(move('submit', tr('Envoyé en relecture')))}>
                    {tr('Envoyer en relecture')}
                  </Button>
                )}
                {v.status === 'In Review' && (
                  <>
                    <Button variant="secondary" size="small" onClick={() => quietly(move('return', tr('Remis en brouillon')))}>
                      {tr('Remettre en brouillon')}
                    </Button>
                    <Button size="small" onClick={() => setApproving(true)}>
                      {tr('Approuver')}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
          <Markdown>{v.content}</Markdown>
          {v.run && (
            <div className="mt-6 border-t border-separator-border pt-4">
              <RunDetails run={v.run} />
            </div>
          )}
          <AlertDialog
            isOpen={approving}
            onOpenChange={setApproving}
            variant="default"
            title={tr`Approuver la version ${number} ?`}
            description={tr('Elle devient la référence d’Atlas et ne pourra plus changer. Toute modification créera une nouvelle version.')}
            confirmLabel={tr('Approuver')}
            cancelLabel={tr('Annuler')}
            pendingLabel={tr('Approbation…')}
            onConfirm={() => move('approve', tr('Document approuvé'))}
          />
        </>
      )}
    </Loaded>
  );
}

export default function DocumentPage() {
  const { type } = useParams<{ type: string }>();
  if (!DOCUMENT_TYPES.includes(type as DocumentType)) notFound();
  const { project } = useProject();
  const path = `/projects/${project.id}/documents/${type}`;
  const detail = useApi<DocumentDetail>(path);
  const [shown, setShown] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ content: string; base: number; restoring: boolean } | null>(null);
  const [drafting, setDrafting] = useState(false);
  const active = !!detail.data?.run && isActive(detail.data.run.status);
  usePolling(active, detail.reload);
  const readOnly = project.status === 'Archived';

  return (
    <Loaded {...detail}>
      {({ versions, run }) => {
        const latest = versions[0]?.number ?? 0;
        const number = shown ?? latest;
        const locked = readOnly || active;
        return (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 className="flex-1 text-title-2-semibold">{DOCUMENT_LABELS[type as DocumentType]}</h2>
              {versions.length > 0 && !editing && (
                <Select className="w-60" aria-label={tr('Version')} selectedKey={String(number)} onSelectionChange={(k) => setShown(Number(k) === latest ? null : Number(k))}>
                  {versions.map((v) => (
                    <SelectItem key={v.number} id={String(v.number)}>
                      {tr`Version ${v.number} · ${DOCUMENT_STATUS[v.status].label}`}
                    </SelectItem>
                  ))}
                </Select>
              )}
              {!locked && !editing && (
                <Button variant={latest ? 'secondary' : 'primary'} leadingIcon={RiQuillPenLine} onClick={() => setDrafting(true)}>
                  {latest ? tr('Faire réviser par Atlas') : tr('Faire rédiger par Atlas')}
                </Button>
              )}
            </div>
            {run && !editing && (
              <div className="mb-4">
                <RunState run={run} busy={tr('Atlas rédige. Tu peux quitter cette page.')} onChange={detail.reload} />
              </div>
            )}
            <Panel>
              {editing ? (
                <DocumentEditor
                  path={path}
                  base={editing.base}
                  initial={editing.content}
                  restoring={editing.restoring}
                  onClose={(saved) => {
                    setEditing(null);
                    if (saved) {
                      setShown(null);
                      void detail.reload();
                    }
                  }}
                />
              ) : latest ? (
                <Version key={number} path={path} number={number} latest={latest} locked={locked} onEdit={(content) => setEditing({ content, base: latest, restoring: number !== latest })} onMoved={detail.setData} />
              ) : (
                <div className="flex flex-col items-start gap-4">
                  <p className="text-body-regular text-text-secondary">{tr('Ce document n’existe pas encore. Atlas peut le rédiger à partir de tes décisions confirmées, ou tu peux l’écrire toi-même.')}</p>
                  {!locked && (
                    <Button variant="secondary" leadingIcon={RiEditLine} onClick={() => setEditing({ content: '', base: 0, restoring: false })}>
                      {tr('Écrire moi-même')}
                    </Button>
                  )}
                </div>
              )}
            </Panel>
            <Modal isOpen={drafting} onOpenChange={setDrafting} size="md">
              {({ close }) => (
                <DraftForm
                  path={path}
                  exists={latest > 0}
                  close={close}
                  onStarted={(d) => {
                    setShown(null);
                    detail.setData(d);
                  }}
                />
              )}
            </Modal>
          </>
        );
      }}
    </Loaded>
  );
}
