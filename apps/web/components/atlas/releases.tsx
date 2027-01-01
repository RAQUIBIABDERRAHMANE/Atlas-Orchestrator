'use client';
import { type Releases, type SettingsDocument, tr } from '@atlas/shared';
import { useEffect, useState } from 'react';
import { Panel } from '@/components/atlas/ui';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import { Switch } from '@/components/base/switch/switch';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

const LATER = 'atlas:later-version';
const open = (r: Releases) => (
  <ButtonLink href={r.latest!.url} target="_blank" rel="noreferrer" size="small">
    {tr('Voir et télécharger')}
  </ButtonLink>
);

function useReleases(onChange?: () => unknown) {
  const releases = useApi<Releases>('/releases');
  const settings = useApi<SettingsDocument>('/settings');
  useLive(releases.reload);
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast(messageOf(error), { status: 'error' });
    }
    await Promise.all([releases.reload(), settings.reload(), onChange?.()]);
    setBusy(false);
  };
  const allow = (checkReleases: boolean) =>
    act(async () => {
      // Read again: another page may have changed the settings since.
      const { version } = await api<SettingsDocument>('GET', '/settings');
      await api('PATCH', '/settings', { version, checkReleases });
      if (checkReleases) await api('POST', '/releases/check');
    });
  return { releases: releases.data, allowed: settings.data?.values.checkReleases, busy, allow, check: () => act(() => api('POST', '/releases/check')) };
}

/** On the home page: asks once if Atlas may look for new versions, then speaks only when one is out. */
export function ReleaseNotice({ className }: { className?: string }) {
  const { releases, allowed, busy, allow } = useReleases();
  const [later, setLater] = useState<string | null>('');
  useEffect(() => setLater(localStorage.getItem(LATER)), []);
  if (!releases?.repository || allowed === undefined) return null;
  if (allowed === null)
    return (
      <Panel title={tr('Être prévenu des nouvelles versions ?')} className={className}>
        <p className="mb-4 text-body-regular text-text-secondary">{tr('Une fois par jour, Atlas demanderait à GitHub le numéro de la dernière version. Il n’envoie rien sur toi ni sur tes projets, et n’installe rien tout seul.')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="small" disabled={busy} onClick={() => void allow(true)}>{tr('Oui, me prévenir')}</Button>
          <Button size="small" variant="secondary" disabled={busy} onClick={() => void allow(false)}>{tr('Non merci')}</Button>
        </div>
      </Panel>
    );
  const { latest } = releases;
  if (!latest || later === '' || later === latest.version) return null;
  return (
    <Panel title={tr`Atlas ${latest.version} est disponible`} className={className}>
      <p className="mb-4 text-body-regular text-text-secondary">{tr`Tu utilises la version ${releases.version}. Télécharge l’installeur et lance-le : tes projets et tes réglages restent.`}</p>
      <div className="flex flex-wrap gap-2">
        {open(releases)}
        <Button
          size="small"
          variant="secondary"
          onClick={() => {
            localStorage.setItem(LATER, latest.version);
            setLater(latest.version);
          }}
        >
          {tr('Plus tard')}
        </Button>
      </div>
    </Panel>
  );
}

/** In the settings. Nothing for a copy that is published nowhere. */
export function ReleasePanel({ onChange }: { onChange: () => unknown }) {
  const { releases, allowed, busy, allow, check } = useReleases(onChange);
  if (!releases?.repository || allowed === undefined) return null;
  return (
    <Panel title={tr('Nouvelles versions')}>
      <p className="mb-4 text-body-regular text-text-secondary">{tr`Tu utilises Atlas ${releases.version}. Une fois par jour, Atlas peut demander à GitHub s’il y en a une plus récente. Il n’envoie rien sur toi ni sur tes projets, et n’installe rien tout seul.`}</p>
      <div className="flex max-w-xl flex-col items-start gap-4">
        <Switch isSelected={allowed === true} isDisabled={busy} onChange={(on) => void allow(on)}>
          {tr('Me prévenir quand une nouvelle version est disponible')}
        </Switch>
        {allowed && (
          <>
            <p role="status" className="text-body-regular">
              {releases.latest ? tr`Atlas ${releases.latest.version} est disponible.` : (releases.error ?? (releases.checkedAt ? tr`Tu as la dernière version. Vérifié le ${formatDate(releases.checkedAt)}.` : tr('Pas encore vérifié.')))}
            </p>
            <div className="flex flex-wrap gap-2">
              {releases.latest && open(releases)}
              <Button size="small" variant="secondary" disabled={busy} onClick={() => void check()}>{tr('Vérifier maintenant')}</Button>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
