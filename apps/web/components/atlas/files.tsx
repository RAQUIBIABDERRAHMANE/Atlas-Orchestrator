'use client';
import { type Attachment, locale, MAX_FILES, type Plan, type Task, tr } from '@atlas/shared';
import { RiAttachment2, RiCloseLine, RiErrorWarningLine, RiFilePdf2Line, RiFileTextLine } from '@remixicon/react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/atlas/icon-button';
import { FormMessage } from '@/components/atlas/project-form';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { SpinnerGlyph } from '@/components/base/spinner/spinner';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, upload, useApi } from '@/lib/api';
import { useLive } from '@/lib/live';
import { cx } from '@/utils/cx';

const isImage = (f: Attachment) => f.type.startsWith('image/');
const urlOf = (f: Attachment) => `/api/files/${f.id}`;
const sizeOf = (bytes: number) => (bytes < 1024 ? tr`${bytes} o` : bytes < 1024 * 1024 ? tr`${Math.round(bytes / 1024)} Ko` : tr`${(bytes / 1024 / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })} Mo`);

/** One file. A press opens it in a new tab. The picture keeps its place while it loads. */
function Tile({ file, small, children }: { file: Attachment; small?: boolean; children?: ReactNode }) {
  const Icon = file.type === 'application/pdf' ? RiFilePdf2Line : RiFileTextLine;
  const frame = 'rounded-xl border border-border-button-default bg-background-primary-default outline-none hover:border-border-checkbox-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring';
  if (isImage(file) && !small)
    return (
      <a href={urlOf(file)} target="_blank" rel="noreferrer" title={file.name} className={cx(frame, 'block overflow-hidden')}>
        <img src={urlOf(file)} alt={file.name} loading="lazy" className="h-36 w-48 max-w-full object-cover object-top" />
      </a>
    );
  return (
    <div className={cx(frame, 'flex max-w-full items-center gap-2 p-1.5')}>
      <a href={urlOf(file)} target="_blank" rel="noreferrer" title={file.name} className="flex min-w-0 items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
        {isImage(file) ? <img src={urlOf(file)} alt="" className="size-10 shrink-0 rounded-lg object-cover object-top" /> : <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background-secondary-default"><Icon aria-hidden className="size-5 text-text-secondary" /></span>}
        <span className="min-w-0 pe-1.5">
          <span className="block max-w-48 truncate text-body-2-medium">{file.name}</span>
          <span className="block text-caption-1-regular text-text-secondary">{sizeOf(file.size)}</span>
        </span>
      </a>
      {children}
    </div>
  );
}

const Secrets = ({ files }: { files: Attachment[] }) => {
  const risky = files.filter((f) => f.secret).map((f) => tr`« ${f.name} »`);
  if (!risky.length) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 text-caption-1-medium text-text-error-primary">
      <RiErrorWarningLine aria-hidden className="size-4 shrink-0" />
      {tr`${risky.join(', ')} semble${risky.length > 1 ? 'nt' : ''} contenir un mot de passe ou une clé. Atlas n’en masque qu’une partie : retire ce fichier si tu n’es pas sûr.`}
    </p>
  );
};

/** A button that opens the PC's own window to choose files. */
export function PickFiles({ label, disabled, onPick, iconOnly }: { label: string; disabled?: boolean; onPick: (files: File[]) => void; iconOnly?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={tr`${label} (fenêtre du PC)`}
        onChange={(e) => {
          onPick([...(e.target.files ?? [])]);
          e.target.value = ''; // the same file can be chosen again
        }}
      />
      <Button type="button" variant="secondary" size={iconOnly ? undefined : 'small'} iconOnly={iconOnly} aria-label={label} title={label} leadingIcon={RiAttachment2} disabled={disabled} onClick={() => input.current?.click()}>
        {iconOnly ? undefined : label}
      </Button>
    </>
  );
}

interface Draft {
  key: number;
  name: string;
  file?: Attachment;
  error?: string;
}

/** The files of a message being written. They are sent to Atlas at once, so that the owner sees them and hears of a problem before the message goes. */
export function useDrafts(projectId: string) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [notice, setNotice] = useState('');
  const next = useRef(0);
  const taken = useRef(0);
  taken.current = drafts.filter((d) => !d.error).length;
  const add = useCallback(
    (files: File[]) => {
      const room = Math.max(0, MAX_FILES - taken.current);
      setNotice(files.length > room ? tr`${MAX_FILES} fichiers au maximum par message.` : '');
      for (const file of files.slice(0, room)) {
        const key = next.current++;
        taken.current++;
        setDrafts((all) => [...all, { key, name: file.name }]);
        const settle = (result: Partial<Draft>) => setDrafts((all) => all.map((d) => (d.key === key ? { ...d, ...result } : d)));
        upload(projectId, file).then((sent) => settle({ file: sent }), (error: unknown) => settle({ error: messageOf(error) }));
      }
    },
    [projectId],
  );
  const remove = ({ key, file }: Draft) => {
    setNotice('');
    setDrafts((all) => all.filter((d) => d.key !== key));
    // What stays behind is forgotten after a day.
    if (file) void api('DELETE', `/files/${file.id}`).catch(() => {});
  };
  const ready = drafts.flatMap((d) => (d.file ? [d.file] : []));
  return { drafts, notice, add, remove, ready, waiting: drafts.some((d) => !d.file && !d.error), clear: () => setDrafts([]) };
}

export function Drafts({ drafts, notice, remove, ready }: ReturnType<typeof useDrafts>) {
  if (!drafts.length && !notice) return null;
  return (
    <div className="flex flex-col gap-2">
      {drafts.length > 0 && (
        <ul aria-label={tr('Fichiers à envoyer')} className="flex flex-wrap gap-2">
          {drafts.map((d) => {
            const cross = <IconButton label={tr`Retirer ${d.name}`} icon={RiCloseLine} onClick={() => remove(d)} />;
            return (
              <li key={d.key} className="enter-item max-w-full">
                {d.file ? (
                  <Tile file={d.file} small>
                    {cross}
                  </Tile>
                ) : (
                  <div role={d.error ? 'alert' : 'status'} className={cx('flex max-w-full items-center gap-2 rounded-xl border p-1.5', d.error ? 'border-border-error-default' : 'border-border-button-default')}>
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background-secondary-default">{d.error ? <RiErrorWarningLine aria-hidden className="size-5 text-foreground-icon-error" /> : <SpinnerGlyph className="size-5" />}</span>
                    <span className="min-w-0">
                      <span className="block max-w-64 truncate text-body-2-medium">{d.name}</span>
                      <span className={cx('block max-w-72 text-caption-1-regular', d.error ? 'text-text-error-primary' : 'text-text-secondary')}>{d.error ?? tr('Ajout…')}</span>
                    </span>
                    {cross}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Secrets files={ready} />
      <FormMessage>{notice}</FormMessage>
    </div>
  );
}

/** Files dropped anywhere on the page. Without this, the browser would leave Atlas to open them. */
export function useDrop(enabled: boolean, onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  latest.current = onFiles;
  useEffect(() => {
    const holds = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
    const move = (e: DragEvent) => {
      if (!holds(e)) return;
      e.preventDefault();
      if (!enabled) e.dataTransfer!.dropEffect = 'none';
      setOver(enabled);
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const drop = (e: DragEvent) => {
      setOver(false);
      if (!holds(e)) return;
      e.preventDefault();
      if (enabled) latest.current([...e.dataTransfer!.files]);
    };
    window.addEventListener('dragover', move);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', move);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [enabled]);
  return over;
}

/** Files pasted as such. Word and Excel add a picture to copied text: there, the text is what the owner wants. */
export const pasted = (data: DataTransfer): File[] =>
  data.types.includes('text/plain') ? [] : [...data.files].map((f) => (f.name === 'image.png' ? new File([f], `capture-${new Date().toTimeString().slice(0, 8).replaceAll(':', '')}.png`, { type: f.type }) : f));

const toggled = (all: string[], id: string, on: boolean) => (on ? [...all, id] : all.filter((x) => x !== id));

function AttachDialog({ projectId, files, onClose }: { projectId: string; files: Attachment[]; onClose: () => void }) {
  const plan = useApi<Plan>(`/projects/${projectId}/plan`);
  const [chosen, setChosen] = useState(files.map((f) => f.id));
  const [tasks, setTasks] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api('POST', `/projects/${projectId}/files/attach`, { files: chosen, tasks });
      toast(tasks.length > 1 ? tr`Joint à ${tasks.length} tâches` : tr('Joint à la tâche'), { status: 'success' });
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setSaving(false);
    }
  };
  return (
    <Modal isOpen onOpenChange={(on) => !on && onClose()}>
      <ModalHeader title={tr('Joindre à une tâche')} description={tr('L’agent reçoit ces fichiers à sa prochaine exécution. Ils n’entrent pas dans le projet.')} closeLabel={tr('Fermer')} />
      <ModalBody>
        <div className="flex flex-col gap-5 pb-2">
          {files.length > 1 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-body-medium">{tr('Fichiers')}</legend>
              {files.map((f) => (
                <Checkbox key={f.id} isSelected={chosen.includes(f.id)} onChange={(on) => setChosen((c) => toggled(c, f.id, on))}>
                  {f.name}
                </Checkbox>
              ))}
            </fieldset>
          )}
          <Loaded {...plan}>
            {({ tasks: all }) => {
              const open = all.filter((t: Task) => t.status !== 'Done' && t.status !== 'Cancelled');
              if (!open.length) return <p className="text-body-regular text-text-secondary">{tr('Aucune tâche ouverte dans ce projet pour l’instant.')}</p>;
              return (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-2 text-body-medium">{tr('Tâches')}</legend>
                  {open.map((t) => (
                    <Checkbox key={t.id} isSelected={tasks.includes(t.id)} onChange={(on) => setTasks((c) => toggled(c, t.id, on))}>
                      T-{t.number} {t.title}
                    </Checkbox>
                  ))}
                </fieldset>
              );
            }}
          </Loaded>
          <FormMessage>{error}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={onClose}>
          {tr('Annuler')}
        </Button>
        <Button disabled={saving || !tasks.length || !chosen.length} onClick={() => void save()}>
          {tr('Joindre')}
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/** Under a message that was sent. */
export function MessageFiles({ projectId, files, readOnly }: { projectId: string; files: Attachment[]; readOnly: boolean }) {
  const [open, setOpen] = useState(false);
  if (!files.length) return null;
  return (
    <div className="mt-2 flex max-w-[85%] flex-col items-end gap-1.5">
      <ul aria-label={tr('Fichiers joints')} className="flex flex-wrap justify-end gap-2">
        {files.map((f) => (
          <li key={f.id} className="max-w-full">
            <Tile file={f} />
          </li>
        ))}
      </ul>
      {!readOnly && (
        <button type="button" onClick={() => setOpen(true)} className={`${TEXT_LINK} text-caption-1-medium text-text-secondary`}>
          {tr('Joindre à une tâche')}
        </button>
      )}
      {open && <AttachDialog projectId={projectId} files={files} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** What the agent of a task gets with it. */
export function TaskFiles({ projectId, taskId, readOnly }: { projectId: string; taskId: string; readOnly: boolean }) {
  const files = useApi<Attachment[]>(`/tasks/${taskId}/files`);
  useLive(files.reload);
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast(tr('Fichiers non modifiés'), { status: 'error', description: messageOf(e) });
    }
    setBusy(false);
    await files.reload();
  };
  const add = (chosen: File[]) =>
    void act(async () => {
      const sent = await Promise.all(chosen.slice(0, MAX_FILES).map((f) => upload(projectId, f)));
      if (sent.length) await api('POST', `/projects/${projectId}/files/attach`, { files: sent.map((f) => f.id), tasks: [taskId] });
    });
  if (readOnly && !files.data?.length) return null;
  return (
    <Panel title={tr('Fichiers joints')} className="mb-6" action={readOnly ? undefined : <PickFiles label={tr('Ajouter un fichier')} disabled={busy} onPick={add} />}>
      <Loaded {...files}>
        {(all) => (
          <div className="flex flex-col gap-3">
            {all.length > 0 && (
              <ul aria-label={tr('Fichiers de la tâche')} className="flex flex-wrap gap-2">
                {all.map((f) => (
                  <li key={f.id} className="max-w-full">
                    <Tile file={f} small>
                      {!readOnly && <IconButton label={tr`Retirer ${f.name}`} icon={RiCloseLine} disabled={busy} onClick={() => void act(() => api('DELETE', `/tasks/${taskId}/files/${f.id}`))} />}
                    </Tile>
                  </li>
                ))}
              </ul>
            )}
            <Secrets files={all} />
            <p className="text-body-2-regular text-text-secondary">{all.length ? tr('L’agent les reçoit à chaque nouvelle exécution. Ils n’entrent pas dans le projet.') : tr('Une maquette, une erreur, un document : l’agent les verra en même temps que la tâche.')}</p>
          </div>
        )}
      </Loaded>
    </Panel>
  );
}
