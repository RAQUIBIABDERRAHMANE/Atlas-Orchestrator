'use client';
import { tr, type Workspace } from '@atlas/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { TASK_STATUS } from '@/lib/labels';
import { useLive } from '@/lib/live';
import { CommitList, FileList } from './files';

function WorkspacePanel({ workspace: w, onRemove, inProject }: { workspace: Workspace; onRemove: () => void; inProject: boolean }) {
  return (
    <Panel>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 flex-1 basis-60 break-words text-headline-semibold">
          <Link href={`/projects/${w.projectId}/tasks/${w.taskId}`} className={TEXT_LINK}>
            T-{w.taskNumber} {w.taskTitle}
          </Link>
        </h2>
        <Chip variant="caption" color={TASK_STATUS[w.taskStatus].color}>
          {TASK_STATUS[w.taskStatus].label}
        </Chip>
        {w.busy ? (
          <Chip variant="caption" color="blue">{tr('Agent au travail')}</Chip>
        ) : (
          <Button variant="secondary" size="small" onClick={onRemove}>
            {tr('Retirer la copie')}
          </Button>
        )}
      </div>
      {!inProject && <p className="mb-2 text-body-regular text-text-secondary">{w.projectName}</p>}
      {w.problem && <p role="alert" className="mb-3 break-words text-body-medium text-text-error-primary">{w.problem}</p>}
      {w.overlaps.map((o) => (
        <p key={o.taskNumber} className="mb-3 break-words text-body-regular">
          <strong className="text-body-medium text-text-error-primary">{tr`Conflit possible avec T-${o.taskNumber} :`}</strong> {o.files.slice(0, 5).join(', ')}
          {o.files.length > 5 && tr` et ${o.files.length - 5} autres`}
        </p>
      ))}
      <dl className="mb-4 grid gap-3 text-body-regular sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-caption-1-medium text-text-secondary">{tr('Branche')}</dt>
          <dd className="break-all font-mono text-body-2-regular">{w.branch}</dd>
          <dd className="text-text-secondary">
            {tr`Partie de ${w.baseBranch ?? tr('l’état du dépôt')} (${w.baseCommit.slice(0, 8)})`}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-caption-1-medium text-text-secondary">{tr('Copie de travail')}</dt>
          <dd className="break-all font-mono text-body-2-regular">{w.path}</dd>
          {!w.exists && <dd className="text-text-error-primary">{tr('Ce dossier a disparu du disque.')}</dd>}
        </div>
      </dl>
      {w.commits.length > 0 && <CommitList commits={w.commits} />}
      {w.files.length > 0 ? (
        <details className="mt-3">
          <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
            {w.files.length > 1 ? tr`${w.files.length} fichiers modifiés` : tr('Un fichier modifié')}
          </summary>
          <div className="mt-2">
            <FileList files={w.files} label={tr('Fichiers modifiés')} />
          </div>
        </details>
      ) : (
        !w.problem && <p className="text-body-regular text-text-secondary">{tr('Aucun changement enregistré.')}</p>
      )}
      {w.uncommitted.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-body-medium">{w.busy ? tr('En cours d’écriture') : tr('Pas encore enregistré dans un commit')}</p>
          <FileList files={w.uncommitted} label={tr('Fichiers pas encore enregistrés')} />
        </div>
      )}
      {w.commits.length > 0 && (
        <p className="mt-3 break-words text-body-2-regular text-text-secondary">
          {w.merged ? (
            tr('Ce travail est déjà dans ta branche actuelle.')
          ) : w.carries.length > 0 ? (
            tr`Cette branche contient aussi ${w.carries.map((n) => `T-${n}`).join(', ')}, que tu n’as pas encore accepté. Décide d’abord pour ce travail, puis tu pourras la fusionner.`
          ) : (
            <>
              {tr`${w.taskStatus === 'Done' ? tr('Accepté : intègre-le') : tr('Quand tu l’auras accepté, tu pourras l’intégrer')} depuis`}{' '}{inProject ? tr('« Travail accepté, à intégrer », en haut de cette page') : <Link href={`/projects/${w.projectId}/git`} className={TEXT_LINK}>{tr('la page Git du projet')}</Link>}.
            </>
          )}
        </p>
      )}
    </Panel>
  );
}

export function WorkspaceList({ projectId }: { projectId?: string }) {
  const list = useApi<Workspace[]>(`/workspaces${projectId ? `?projectId=${projectId}` : ''}`);
  useLive(list.reload);
  const [removing, setRemoving] = useState<Workspace | null>(null);
  return (
    <Loaded {...list}>
      {(all) => (
        <>
          <div className="flex flex-col gap-6">
            {all.map((w) => (
              <WorkspacePanel key={w.id} workspace={w} inProject={!!projectId} onRemove={() => setRemoving(w)} />
            ))}
            {!all.length && (
              <Panel>
                <p className="text-body-regular text-text-secondary">{tr('Aucune copie de travail. Atlas en crée une par tâche au premier lancement d’un agent, sans toucher à ton dossier principal.')}</p>
              </Panel>
            )}
          </div>
          <AlertDialog
            isOpen={!!removing}
            onOpenChange={(on) => !on && setRemoving(null)}
            title={removing ? tr`Retirer la copie de T-${removing.taskNumber} ?` : ''}
            description={removing && tr`Le dossier de travail est supprimé du disque, avec les fichiers que Git ignore. La branche ${removing.branch} et ses commits restent dans ton dépôt.`}
            confirmLabel={tr('Retirer')}
            cancelLabel={tr('Annuler')}
            pendingLabel={tr('Retrait…')}
            onConfirm={async () => {
              try {
                await api('POST', `/workspaces/${removing!.id}/remove`);
                toast(tr('Copie de travail retirée'), { status: 'success' });
                await list.reload();
              } catch (e) {
                toast(tr('Retrait impossible'), { status: 'error', description: messageOf(e) });
                throw e;
              }
            }}
          />
        </>
      )}
    </Loaded>
  );
}
