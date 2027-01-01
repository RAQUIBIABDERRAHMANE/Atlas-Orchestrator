'use client';
import { type Backup, type BackupState, locale, type Project, type ProjectExport, tr } from '@atlas/shared';
import { RiFileCopyLine } from '@remixicon/react';
import { useState } from 'react';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { formatDate } from '@/lib/labels';

const KIND: Record<Backup['kind'], string> = { get auto() { return tr('Automatique'); }, get manual() { return tr('Faite par toi'); }, get 'before-restore'() { return tr('Avant une restauration'); }, get update() { return tr('Avant une mise à jour d’Atlas'); }, get other() { return tr('Ajoutée au dossier'); } };
const size = (bytes: number) => tr`${(bytes / 1_048_576).toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mo`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function Folder({ path }: { path: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-body-2-regular">
      <code className="min-w-0 break-all font-mono">{path}</code>
      <Button variant="secondary" size="xs" leadingIcon={RiFileCopyLine} aria-label={tr`Copier le chemin : ${path}`} onClick={() => navigator.clipboard.writeText(path).then(() => toast(tr('Chemin copié'), { status: 'success' }), () => toast(tr('Copie impossible'), { status: 'error', description: tr('Sélectionne le chemin à la main.') }))}>
        {tr('Copier')}
      </Button>
    </p>
  );
}

/** Whole copies of Atlas's data: made on demand or once a day, and put back from here. */
export function Backups() {
  const state = useApi<BackupState>('/backups');
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<Backup | null>(null);
  const [restarting, setRestarting] = useState<'no' | 'yes' | 'late'>('no');

  const save = async () => {
    setBusy(true);
    try {
      state.setData(await api<BackupState>('POST', '/backups'));
      toast(tr('Sauvegarde faite'), { status: 'success' });
    } catch (e) {
      toast(tr('Sauvegarde impossible'), { status: 'error', description: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };
  const restore = async (b: Backup) => {
    try {
      const before = await api<BackupState>('POST', `/backups/${encodeURIComponent(b.name)}/restore`);
      setRestarting('yes');
      void (async () => {
        for (let i = 0; i < 60; i++) {
          await sleep(1000);
          const now = await api<BackupState>('GET', '/backups').catch(() => null);
          // Everything on screen belongs to the old data.
          if (now && now.startedAt !== before.startedAt) return window.location.assign('/');
        }
        setRestarting('late');
      })();
    } catch (e) {
      toast(tr('Restauration impossible'), { status: 'error', description: messageOf(e) });
      throw e;
    }
  };

  return (
    <Panel title={tr('Sauvegardes')}>
      <p className="mb-4 text-body-regular text-text-secondary">
        {tr('Atlas copie toutes ses données une fois par jour quand il est ouvert, et garde les 7 derniers jours. Les copies restent sur ce PC. Elles contiennent tes conversations et tes documents, mais pas le code : il est dans le dossier Git de chaque projet.')}
      </p>
      {restarting !== 'no' && (
        <p role="status" className="mb-4 rounded-2xl border border-border-button-default p-4 text-body-medium">
          {restarting === 'yes' ? tr('Atlas redémarre avec les données choisies…') : tr('Atlas n’a pas redémarré. Ferme-le dans son terminal, puis relance « npm start » : la restauration se terminera au démarrage.')}
        </p>
      )}
      <Loaded {...state}>
        {({ folder, backups, problem }) => (
          <div className="flex flex-col gap-4">
            {problem && <p role="alert" className="text-body-medium text-text-error-primary">{problem}</p>}
            <Button className="self-start" disabled={busy || !folder || restarting !== 'no'} onClick={() => void save()}>
              {busy ? tr('Sauvegarde…') : tr('Sauvegarder maintenant')}
            </Button>
            {backups.length > 0 ? (
              <ul aria-label={tr('Sauvegardes')} className="max-h-96 divide-y divide-separator-border overflow-y-auto">
                {backups.map((b) => (
                  <li key={b.name} className="flex flex-wrap items-center gap-3 py-3">
                    <span className="min-w-0 flex-1 basis-60">
                      <span className="block text-body-medium">{formatDate(b.createdAt)}</span>
                      <span className="block break-all text-body-2-regular text-text-secondary">
                        {KIND[b.kind]} · {size(b.bytes)}
                        {b.kind === 'other' && ` · ${b.name}`}
                      </span>
                    </span>
                    <Button variant="secondary" size="small" disabled={restarting !== 'no'} aria-label={tr`Restaurer la sauvegarde du ${formatDate(b.createdAt)} (${KIND[b.kind]})`} onClick={() => setChosen(b)}>
                      {tr('Restaurer')}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-regular">{tr('Aucune sauvegarde pour le moment.')}</p>
            )}
            {folder && <Folder path={folder} />}
          </div>
        )}
      </Loaded>
      <AlertDialog
        isOpen={!!chosen}
        onOpenChange={(open) => !open && setChosen(null)}
        title={chosen ? tr`Revenir au ${formatDate(chosen.createdAt)} ?` : ''}
        description={tr('Tout ce que tu as fait dans Atlas depuis disparaît de l’écran : conversations, documents, tâches, réglages. Atlas garde d’abord une copie des données actuelles, que tu pourras restaurer aussi. Ton code et tes branches ne changent pas. Atlas redémarre en pause : aucun agent ne part avant que tu reprennes.')}
        confirmLabel={tr('Restaurer')}
        cancelLabel={tr('Annuler')}
        pendingLabel={tr('Préparation…')}
        onConfirm={() => restore(chosen!)}
      />
    </Panel>
  );
}

/** The project as files that can be read without Atlas. */
export function ExportPanel({ project }: { project: Project }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ProjectExport | null>(null);
  const run = async () => {
    setBusy(true);
    try {
      setDone(await api<ProjectExport>('POST', `/projects/${project.id}/export`));
      toast(tr('Projet exporté'), { status: 'success' });
    } catch (e) {
      toast(tr('Export impossible'), { status: 'error', description: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={tr('Exporter le projet')}>
      <p className="mb-4 text-body-regular text-text-secondary">{tr('Atlas écrit les documents, les décisions, les tâches, les revues et l’historique dans des fichiers lisibles sans lui. Le code n’est pas copié : il est dans le dossier Git du projet.')}</p>
      <div className="flex flex-col gap-4">
        <Button variant="secondary" className="self-start" disabled={busy} onClick={() => void run()}>
          {busy ? tr('Export…') : tr('Exporter')}
        </Button>
        {done && (
          <div role="status">
            <p className="mb-1 text-body-medium">{tr`${done.files} fichiers écrits. Commence par LISEZ-MOI.md.`}</p>
            <Folder path={done.folder} />
          </div>
        )}
      </div>
    </Panel>
  );
}
