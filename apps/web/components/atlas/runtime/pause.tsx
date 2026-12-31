'use client';
import type { RuntimeState } from '@atlas/shared';
import { RiPauseLine, RiPlayLine } from '@remixicon/react';
import Link from 'next/link';
import { useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

const useRuntime = () => {
  const runtime = useApi<RuntimeState>('/runtime');
  useLive(runtime.reload);
  return runtime;
};

/** Atlas's capsule, always in the menu: is something running, is Atlas paused? On Windows, the same one floats above the screen. */
export function RuntimeStatus({ onOpen }: { onOpen: () => void }) {
  const { data } = useRuntime();
  if (!data) return null;
  const parts = [data.globalPause && 'En pause', data.running > 0 && `${data.running} agent${data.running > 1 ? 's' : ''} au travail`, data.queued > 0 && `${data.queued} en attente`].filter(Boolean);
  const light = data.globalPause ? 'bg-amber-400' : data.running ? 'at-work bg-accent-400' : 'bg-ink-soft/60';
  return (
    <Link href="/executions" onClick={onOpen} className="mt-4 flex items-center gap-2.5 rounded-full bg-ink px-4 py-2.5 text-caption-1-medium text-ink-text outline-none transition-colors duration-150 hover:bg-ink-raised focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background-full lg:mt-auto">
      <span aria-hidden className={`size-2 shrink-0 rounded-full ${light}`} />
      {parts.join(' · ') || 'Aucun agent actif'}
    </Link>
  );
}

function PauseForm({ projectId, close, onDone }: { projectId: string | null; close: () => void; onDone: (r: RuntimeState) => void }) {
  const [reason, setReason] = useState('');
  const [stopRunning, setStop] = useState(false);
  const save = useSave();
  return (
    <form
      noValidate
      className="contents"
      onSubmit={save.submit(async () => {
        onDone(await api<RuntimeState>('POST', '/runtime/pause', { projectId, paused: true, reason, stopRunning }));
        close();
      })}
    >
      <ModalHeader title={projectId ? 'Mettre ce projet en pause' : 'Tout mettre en pause'} closeLabel="Fermer" description="Plus aucun agent ne démarre jusqu’à la reprise. Ce qui attend garde sa place." />
      <ModalBody>
        <div className="flex flex-col gap-4">
          <Input label="Raison" hint="Facultatif" value={reason} onChange={setReason} {...save.field('reason')} />
          <Checkbox isSelected={stopRunning} onChange={setStop}>
            Arrêter aussi les agents qui travaillent
          </Checkbox>
          <p className="text-body-2-regular text-text-secondary">{stopRunning ? 'Ils s’arrêtent maintenant. Leurs fichiers sont gardés dans leur copie de travail.' : 'Ils finiront leur tâche en cours.'}</p>
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          Annuler
        </Button>
        <Button type="submit" disabled={save.saving}>
          Mettre en pause
        </Button>
      </ModalFooter>
    </form>
  );
}

/** Pause and resume for one project, or for everything when `projectId` is null. */
export function PauseControl({ projectId }: { projectId: string | null }) {
  const { data, setData } = useRuntime();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const pause = projectId ? data.projectPauses.find((p) => p.projectId === projectId) : data.globalPause;
  const resume = async () => {
    setBusy(true);
    try {
      setData(await api<RuntimeState>('POST', '/runtime/pause', { projectId, paused: false }));
    } catch (e) {
      toast('Reprise impossible', { status: 'error', description: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };
  const names = data.projectPauses.map((p) => p.projectName).join(', ');
  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-4">
      <div className="min-w-0 flex-1 basis-60 text-body-regular" role="status">
        <p className="text-body-medium">
          {pause ? `${projectId ? 'Projet en pause' : 'Tout est en pause'} depuis le ${formatDate(pause.at)}` : `${data.busySessions} session${data.busySessions > 1 ? 's' : ''} occupée${data.busySessions > 1 ? 's' : ''} sur ${data.maxSessions}, ${data.queued} tâche${data.queued > 1 ? 's' : ''} en attente`}
        </p>
        {pause?.reason && <p className="break-words text-text-secondary">{pause.reason}</p>}
        {projectId && data.globalPause && <p className="text-text-secondary">Atlas entier est en pause.</p>}
        {!projectId && names && <p className="break-words text-text-secondary">Projets en pause : {names}</p>}
      </div>
      {pause ? (
        <Button leadingIcon={RiPlayLine} disabled={busy} onClick={() => void resume()}>
          Reprendre
        </Button>
      ) : (
        <Button variant="secondary" leadingIcon={RiPauseLine} onClick={() => setAsking(true)}>
          {projectId ? 'Mettre ce projet en pause' : 'Tout mettre en pause'}
        </Button>
      )}
      <Modal isOpen={asking} onOpenChange={setAsking} size="md">
        {({ close }) => <PauseForm projectId={projectId} close={close} onDone={setData} />}
      </Modal>
    </div>
  );
}
