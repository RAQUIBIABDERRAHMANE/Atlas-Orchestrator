'use client';
import { type ReviewState, tr } from '@atlas/shared';
import { RiPlayLine, RiStopCircleLine } from '@remixicon/react';
import Link from 'next/link';
import { useState } from 'react';
import { Elapsed } from '@/components/atlas/run';
import { Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf } from '@/lib/api';
import { CHECK_STATUS, formatDate, formatDuration } from '@/lib/labels';

export function ChecksPanel({ state: s, projectId, reload }: { state: ReviewState; projectId: string; reload: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const act = async (path: string, body?: object) => {
    setBusy(true);
    try {
      await api('POST', `/tasks/${s.task.id}/checks${path}`, body);
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
    }
    await reload();
    setBusy(false);
  };
  const free = s.checks.some((c) => !c.isolated);
  const canRun = !!s.commit && !s.checkBlocker && !s.uncommitted.length;
  return (
    <Panel
      title={tr('Vérifications')}
      action={
        s.checking ? (
          <Button size="small" variant="secondary" leadingIcon={RiStopCircleLine} disabled={busy} onClick={() => void act('/stop')}>
            {tr('Arrêter')}
          </Button>
        ) : (
          s.checks.length > 0 && (
            <Button size="small" variant="secondary" leadingIcon={RiPlayLine} disabled={busy || !canRun} onClick={() => void act('', { commit: s.commit })}>
              {tr('Lancer les vérifications')}
            </Button>
          )
        )
      }
    >
      {!s.checks.length ? (
        <p className="text-body-regular text-text-secondary">
          {tr('Ce projet n’a aucune vérification. Écris ses commandes de test dans les')}{' '}
          <Link href={`/projects/${projectId}/settings`} className={TEXT_LINK}>
            {tr('réglages du projet')}
          </Link>
          .
        </p>
      ) : (
        <>
          <p className="mb-3 text-body-regular text-text-secondary">
            {free ? tr('Celles marquées « sans isolation » tournent avec tes droits, sur du code écrit par un agent.') : tr('Elles tournent isolées : pas d’accès à tes autres fichiers, ni à Internet.')}
          </p>
          <ul aria-label={tr('Vérifications')} className="divide-y divide-separator-border">
            {s.checks.map(({ name, command, isolated, run }) => (
              <li key={name} aria-label={name} className="py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block break-words text-body-medium">{name}</span>
                    <span className="block break-all font-mono text-caption-1-regular text-text-secondary">{command}</span>
                  </span>
                  {!isolated && <span className="text-caption-1-medium text-text-error-primary">{tr('sans isolation')}</span>}
                  <span className="text-caption-1-regular text-text-secondary tabular-nums">
                    {run?.startedAt && (run.endedAt ? `${formatDuration(Date.parse(run.endedAt) - Date.parse(run.startedAt))} · ${formatDate(run.endedAt)}` : <Elapsed since={run.startedAt} />)}
                  </span>
                  <Chip variant="caption" color={run ? CHECK_STATUS[run.status].color : 'gray'}>
                    {run ? CHECK_STATUS[run.status].label : tr('Pas lancée')}
                  </Chip>
                </div>
                {run?.error && <p className="mt-1 break-words text-body-2-regular">{run.error}</p>}
                {run?.notices.map((n) => (
                  <p key={n} className="mt-1 break-words text-body-2-medium">{n}</p>
                ))}
                {run?.output && (
                  <details className="mt-2" open={run.status === 'Failed'}>
                    <summary className="w-fit cursor-pointer rounded-sm text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr('Résultat affiché par la commande')}</summary>
                    <pre tabIndex={0} className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-background-secondary-default p-3 font-mono text-caption-1-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{run.output}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
          {!s.checking && (s.checkBlocker ?? (!s.commit && tr('Il n’y a aucun changement enregistré à vérifier.'))) && <p className="mt-2 text-body-2-regular text-text-secondary">{s.checkBlocker ?? tr('Il n’y a aucun changement enregistré à vérifier.')}</p>}
        </>
      )}
      {s.uncommitted.length > 0 && s.workspace && !s.checking && (
        <div className="mt-4 border-t border-separator-border pt-4">
          <p className="break-words text-body-regular">
            {tr`La copie contient des modifications qui ne sont dans aucun commit : ${s.uncommitted.slice(0, 5).map((f) => f.path).join(', ')}`}
            {s.uncommitted.length > 5 && tr` et ${s.uncommitted.length - 5} autres`}{tr('. Tu ne les relis pas ici, et elles empêchent de lancer les vérifications.')}
          </p>
          <Button className="mt-3" size="small" variant="secondary" onClick={() => setCleaning(true)}>
            {tr('Annuler ces modifications')}
          </Button>
        </div>
      )}
      <AlertDialog
        isOpen={cleaning}
        onOpenChange={setCleaning}
        title={tr('Annuler ces modifications ?')}
        description={tr`La copie revient à son dernier commit. ${s.uncommitted.length > 1 ? tr`Ces ${s.uncommitted.length} modifications sont perdues` : tr('Cette modification est perdue')} : ${s.uncommitted.slice(0, 8).map((f) => f.path).join(', ')}${s.uncommitted.length > 8 ? '…' : ''}`}
        confirmLabel={tr('Annuler les modifications')}
        cancelLabel={tr('Revenir')}
        pendingLabel={tr('Annulation…')}
        onConfirm={async () => {
          try {
            await api('POST', `/workspaces/${s.workspace!.id}/clean`, { files: s.uncommitted.map((f) => f.path) });
          } catch (e) {
            toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
            throw e;
          }
          await reload();
        }}
      />
    </Panel>
  );
}
