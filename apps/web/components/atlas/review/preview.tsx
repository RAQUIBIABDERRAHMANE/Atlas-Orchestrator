'use client';
import { type PreviewState, tr } from '@atlas/shared';
import { RiComputerLine, RiExternalLinkLine, RiRefreshLine, RiSmartphoneLine, RiStopCircleLine } from '@remixicon/react';
import Link from 'next/link';
import { useState } from 'react';
import { Elapsed } from '@/components/atlas/run';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { useLive } from '@/lib/live';
import { cx } from '@/utils/cx';

/** The website as the agent left it, before the work is accepted. Nothing for a project that is not a website. */
export function PreviewPanel({ taskId, projectId, reload }: { taskId: string; projectId: string; reload: () => unknown }) {
  const preview = useApi<PreviewState>(`/tasks/${taskId}/preview`);
  useLive(preview.reload);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState(false);
  const [turn, setTurn] = useState(0);
  const s = preview.data;
  if (s && !s.possible) return null;
  const act = async (path: string, body?: object) => {
    setBusy(true);
    try {
      preview.setData(await api<PreviewState>('POST', `/tasks/${taskId}/preview${path}`, body));
    } catch (e) {
      toast(tr('Aperçu impossible'), { status: 'error', description: messageOf(e) });
      await preview.reload();
    }
    await reload();
    setBusy(false);
  };
  const building = !!s?.build && !s.build.endedAt;
  const failed = s?.build?.endedAt && s.build.status !== 'Passed' ? s.build : null;
  const settings = (
    <Link href={`/projects/${projectId}/settings`} className={TEXT_LINK}>
      {tr('Réglages du projet')}
    </Link>
  );
  return (
    <Panel
      title={tr('Aperçu du site')}
      action={
        s &&
        (s.url || building ? (
          <Button size="small" variant="secondary" leadingIcon={RiStopCircleLine} disabled={busy} onClick={() => void act('/stop')}>
            {building ? tr('Arrêter') : tr('Fermer l’aperçu')}
          </Button>
        ) : (
          <Button size="small" variant="secondary" leadingIcon={RiComputerLine} disabled={busy || !!s.blocker || !s.commit || (!s.command && !s.folder)} onClick={() => void act('', { commit: s.commit })}>
            {tr('Voir le site')}
          </Button>
        ))
      }
    >
      <Loaded {...preview}>
        {(s) =>
          s.url ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <Button size="small" variant="secondary" aria-pressed={!phone} leadingIcon={RiComputerLine} className={cx(!phone && 'ring-1 ring-border-focus-ring')} onClick={() => setPhone(false)}>{tr('Ordinateur')}</Button>
                <Button size="small" variant="secondary" aria-pressed={phone} leadingIcon={RiSmartphoneLine} className={cx(phone && 'ring-1 ring-border-focus-ring')} onClick={() => setPhone(true)}>{tr('Téléphone')}</Button>
                <Button size="small" variant="secondary" leadingIcon={RiRefreshLine} onClick={() => setTurn(turn + 1)}>{tr('Recharger')}</Button>
                <ButtonLink size="small" variant="secondary" trailingIcon={RiExternalLinkLine} href={s.url} target="_blank" rel="noreferrer">{tr('Ouvrir dans le navigateur')}</ButtonLink>
              </div>
              {/* Written by an agent: it has its own address, so it can reach nothing of Atlas, and cannot replace this page. */}
              <iframe
                key={`${s.url}${turn}`}
                src={s.url}
                title={tr('Aperçu du site')}
                sandbox="allow-scripts allow-same-origin allow-forms allow-modals"
                referrerPolicy="no-referrer"
                className={cx('mx-auto block h-[70vh] min-h-96 rounded-2xl border border-separator-border bg-white', phone ? 'w-[390px] max-w-full' : 'w-full')}
              />
              <p className="mt-3 text-body-2-regular text-text-secondary">
                {tr`Le site tel que l’agent l’a laissé, au commit ${s.commit!.slice(0, 8)}. Comme dans un navigateur, ses pages peuvent charger des choses depuis Internet.`}
              </p>
            </>
          ) : (
            <div className="flex flex-col gap-2 text-body-regular">
              <p className="text-text-secondary">
                {s.command ? (
                  <>
                    {s.isolated ? tr('Atlas construit le site dans la copie de travail, isolé : sans accès à tes autres fichiers, ni à Internet.') : tr('Atlas construit le site dans la copie de travail, sans isolation : avec tes droits et Internet, sur du code écrit par un agent.')}{' '}
                    <code className="break-all font-mono text-body-2-regular">{s.command}</code>
                  </>
                ) : (
                  tr('Regarde le site de l’agent ici, avant d’accepter son travail.')
                )}
              </p>
              {building && (
                <p role="status">
                  {s.build!.startedAt ? <>{tr('Construction en cours')} · <Elapsed since={s.build!.startedAt} /></> : tr('En attente d’une place libre…')}
                </p>
              )}
              {s.blocker && !building && <p>{s.blocker}</p>}
              {failed && <p role="alert" className="break-words">{tr('La construction n’a pas abouti.')} {failed.error}</p>}
              {failed?.output && (
                <pre tabIndex={0} className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-background-secondary-default p-3 font-mono text-caption-1-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{failed.output}</pre>
              )}
              {s.problem && <p role="alert" className="break-words">{s.problem}</p>}
              {(failed || s.problem) && <p>{settings}</p>}
            </div>
          )
        }
      </Loaded>
      {s?.build?.notices.map((n) => <p key={n} className="mt-2 break-words text-body-2-medium">{n}</p>)}
    </Panel>
  );
}
