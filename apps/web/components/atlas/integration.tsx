'use client';
import { type Integration, later, plural, tr } from '@atlas/shared';
import { RiExternalLinkLine, RiGitMergeLine, RiGitPullRequestLine } from '@remixicon/react';
import { useCallback, useEffect, useState } from 'react';
import { DeskCard } from '@/components/atlas/desk/parts';
import { FileList } from '@/components/atlas/runtime/files';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { CHECK_STATUS, formatDate } from '@/lib/labels';

const TITLE = later('Travail accepté, à intégrer');
const SUMMARY = 'w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring';
const names = (numbers: number[]) => numbers.map((n) => `T-${n}`).join(', ');
/** How long the chat offers to take a merge back. The Git page keeps the offer. */
const RECENT_MS = 60 * 60_000;

/** Git tells nobody when the owner works in their folder: look again when they come back to this window. */
function useIntegration(projectId: string, changed: string) {
  const found = useApi<Integration>(`/projects/${projectId}/integration`);
  const { reload } = found;
  useEffect(() => {
    void reload();
    const look = () => void reload();
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, [reload, changed]);
  return found;
}

function Content({ projectId, state: s, onState, reload }: { projectId: string; state: Integration; onState: (s: Integration) => void; reload: () => unknown }) {
  const [asking, setAsking] = useState<'merge' | 'pull' | 'undo' | null>(null);
  const act = useCallback(
    async (what: 'merge' | 'pull' | 'undo', body: object, done: string) => {
      try {
        const result = await api<Integration | { url: string; state: Integration }>('POST', `/projects/${projectId}/integration/${what}`, body);
        if ('url' in result) {
          onState(result.state);
          // The browser may refuse a page that opens by itself: the card keeps the link.
          open(result.url, '_blank', 'noopener');
        } else onState(result);
        toast(done, { status: 'success' });
      } catch (e) {
        toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
        await reload();
      }
    },
    [projectId, onState, reload],
  );
  const seen = { base: s.base, seal: s.seal };
  const work = names(s.tasks.map((t) => t.number));
  const partly = s.tasks.some((t) => t.checks.some((c) => c.status !== 'Passed'));
  const hasChecks = s.tasks.some((t) => t.checks.length > 0);
  const doubt = partly && hasChecks ? tr(' Attention : certaines vérifications n’ont pas réussi ou n’ont pas été lancées.') : '';
  const pull = s.github && (
    <Button key="pull" variant="primary" size="small" leadingIcon={RiGitPullRequestLine} disabled={s.sent?.current} onClick={() => setAsking('pull')}>
      {s.sent ? tr('Mettre à jour la demande') : tr('Ouvrir une demande sur GitHub')}
    </Button>
  );
  const merge = (
    <Button key="merge" variant={pull ? 'secondary' : 'primary'} size="small" leadingIcon={RiGitMergeLine} disabled={!!s.blocker} onClick={() => setAsking('merge')}>
      {tr`Fusionner dans ${s.branch ?? tr('ma branche')}`}
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      {s.tasks.length > 0 && (
        <>
          <ul aria-label={tr('Travail prêt')} className="divide-y divide-separator-border">
            {s.tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1 basis-60 break-words text-body-medium"><span className="text-text-secondary">T-{t.number}</span> {t.title}</span>
                {t.checks.map((c) => (
                  <Chip key={c.name} variant="caption" color={c.status ? CHECK_STATUS[c.status].color : 'yellow'}>{`${c.name} : ${(c.status ? CHECK_STATUS[c.status].label : tr('Non lancée')).toLowerCase()}`}</Chip>
                ))}
              </li>
            ))}
          </ul>
          <details>
            <summary className={SUMMARY}>{plural(s.files.length, tr('fichier modifié'), tr('fichiers modifiés'))}</summary>
            <div className="mt-2"><FileList files={s.files} label={tr('Fichiers modifiés')} /></div>
          </details>
          {hasChecks && !partly && (
            <p className="text-body-2-regular text-text-secondary">
              {s.verified ? tr('Les vérifications ont réussi sur cet ensemble exact.') : tr('Les vérifications ont réussi sur chaque tâche, mais pas encore sur tout réuni. Lance-les après la fusion.')}
            </p>
          )}
          {!hasChecks && <p className="text-body-2-regular text-text-secondary">{tr('Ce projet n’a aucune vérification automatique.')}</p>}
          {s.blocker && <p role="alert" className="break-words text-body-regular">{s.blocker}</p>}
          <div className="flex flex-wrap items-center gap-2">{pull}{merge}</div>
          {s.github && s.sent && (
            <p className="break-words text-body-2-regular text-text-secondary">
              {tr`Envoyé sur GitHub le ${formatDate(s.sent.at)}, dans ${s.sent.branch}. `}{' '}
              <a href={s.sent.url} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-flex items-center gap-1`}>
                {tr('Ouvrir la demande')}{' '}<RiExternalLinkLine className="size-4" aria-hidden />
              </a>
              {s.sent.current ? tr` Une fois acceptée là-bas, récupère ${s.branch} avec « git pull ».` : tr(' Du travail a été accepté depuis.')}
            </p>
          )}
        </>
      )}
      {s.aside.length > 0 && (
        <div>
          <p className="text-body-medium">{tr('Accepté, mais pas prêt')}</p>
          <ul aria-label={tr('Travail pas prêt')} className="mt-1 flex flex-col gap-1">
            {s.aside.map((a) => (
              <li key={a.number} className="break-words text-body-2-regular"><span className="text-text-secondary">T-{a.number}</span> {a.reason}</li>
            ))}
          </ul>
        </div>
      )}
      {s.tasks.length > 0 && s.waiting.length > 0 && <p className="text-body-2-regular text-text-secondary">{tr`Pas compris, car tu ne l’as pas encore accepté : ${names(s.waiting)}.`}</p>}
      {s.undo && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 basis-60 break-words text-body-2-regular text-text-secondary">
            {tr`Fusionné dans ${s.undo.branch} le ${formatDate(s.undo.at)} : ${names(s.undo.tasks)}. ${s.undo.blocker ? tr`Pour l’annuler : ${s.undo.blocker}` : ''}`}
          </p>
          <Button variant="secondary" size="xs" disabled={!!s.undo.blocker} onClick={() => setAsking('undo')}>{tr('Annuler cette fusion')}</Button>
        </div>
      )}

      <AlertDialog
        isOpen={asking === 'merge'}
        onOpenChange={(on) => !on && setAsking(null)}
        variant="default"
        icon={RiGitMergeLine}
        title={tr`Fusionner dans ${s.branch} ?`}
        description={tr`${work} : ${plural(s.files.length, tr('fichier change'), tr('fichiers changent'))} dans ton dossier. Rien n’est envoyé sur Internet, et tu pourras annuler tant que tu n’ajoutes rien après.${doubt}`}
        confirmLabel={tr('Fusionner')}
        cancelLabel={tr('Annuler')}
        pendingLabel={tr('Fusion…')}
        onConfirm={() => act('merge', seen, tr`Travail fusionné dans ${s.branch}`)}
      />
      <AlertDialog
        isOpen={asking === 'pull'}
        onOpenChange={(on) => !on && setAsking(null)}
        variant="default"
        icon={RiGitPullRequestLine}
        title={tr('Envoyer ce travail sur GitHub ?')}
        description={
          s.github && (
            <>
              {tr`${work} part dans une branche à part de ${s.github.repository}. Les personnes qui ont accès à ce dépôt pourront le voir. Ta branche ${s.branch} ne bouge pas. La page de la demande s’ouvre ensuite, déjà remplie : c’est toi qui la crées.`}
              {!!s.github.ahead && tr` Elle contiendra aussi ${plural(s.github.ahead, tr('commit'))} de ${s.branch} que GitHub n’a pas encore.`}
              {doubt}
            </>
          )
        }
        confirmLabel={tr('Envoyer')}
        cancelLabel={tr('Annuler')}
        pendingLabel={tr('Envoi…')}
        onConfirm={() => act('pull', seen, tr('Travail envoyé sur GitHub'))}
      />
      <AlertDialog
        isOpen={asking === 'undo'}
        onOpenChange={(on) => !on && setAsking(null)}
        title={tr('Annuler cette fusion ?')}
        description={s.undo && tr`${s.undo.branch} revient comme avant la fusion de ${names(s.undo.tasks)}. Leur travail reste intact et attendra de nouveau.`}
        confirmLabel={tr('Annuler la fusion')}
        cancelLabel={tr('Garder')}
        pendingLabel={tr('Annulation…')}
        onConfirm={() => act('undo', { id: s.undo!.id }, tr('Fusion annulée'))}
      />
    </div>
  );
}

/** In the chat: only what waits for the owner, or what they just did. */
export function MergeCard({ projectId, changed }: { projectId: string; changed: string }) {
  const { data: s, setData, reload } = useIntegration(projectId, changed);
  if (!s) return null;
  const recent = !!s.undo && Date.now() - Date.parse(s.undo.at) < RECENT_MS;
  const shown = recent ? s : { ...s, undo: null };
  if (!s.tasks.length && !s.aside.length && !recent) return null;
  return (
    <DeskCard title={s.tasks.length || s.aside.length ? tr(TITLE) : tr('Travail intégré')} detail={s.tasks.length ? plural(s.tasks.length, tr('tâche')) : undefined} open={s.tasks.length > 0 || recent}>
      <Content projectId={projectId} state={shown} onState={setData} reload={reload} />
    </DeskCard>
  );
}

/** On the project's Git page. */
export function IntegrationPanel({ projectId }: { projectId: string }) {
  const found = useIntegration(projectId, '');
  return (
    <Loaded {...found}>
      {(s) => (
        <Panel title={tr(TITLE)} className="mb-6">
          {s.tasks.length || s.aside.length || s.undo ? (
            <Content projectId={projectId} state={s} onState={found.setData} reload={found.reload} />
          ) : (
            <p className="break-words text-body-regular text-text-secondary">{s.branch || !s.blocker ? tr`Rien n’attend. Le travail que tu acceptes apparaît ici, et n’entre dans ${s.branch ?? tr('ta branche')} que si tu le demandes.` : s.blocker}</p>
          )}
        </Panel>
      )}
    </Loaded>
  );
}
