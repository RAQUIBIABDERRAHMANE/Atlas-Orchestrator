'use client';
import { type AgentInfo, type Plan, type Support, tr } from '@atlas/shared';
import { RiCheckLine, RiCloseLine, RiQuestionLine } from '@remixicon/react';
import { useState } from 'react';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { EFFORT, formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

const SUPPORT: Record<Support, { label: string; icon: typeof RiCheckLine }> = { yes: { get label() { return tr('Oui'); }, icon: RiCheckLine }, no: { get label() { return tr('Non'); }, icon: RiCloseLine }, unknown: { get label() { return tr('Non vérifiable'); }, icon: RiQuestionLine } };

function AgentPanel({ agent: a, tasks, onChange }: { agent: AgentInfo; tasks?: string; onChange: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const act = async (action: 'check' | 'lift') => {
    setBusy(true);
    try {
      await api('POST', `/agents/${a.id}/${action}`);
      await onChange();
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };
  const state = !a.available ? ([tr('Pas encore intégré'), 'gray'] as const) : a.heldUntil ? ([tr('En attente'), 'yellow'] as const) : a.ready ? ([tr('Disponible'), 'lime'] as const) : a.checkedAt ? ([tr('Indisponible'), 'rose'] as const) : ([tr('Pas encore vérifié'), 'gray'] as const);
  return (
    <Panel
      title={a.name}
      action={
        <span className="flex items-center gap-3">
          <Chip variant="caption" color={state[1]}>
            {state[0]}
          </Chip>
          {a.available && (
            <Button variant="secondary" size="small" disabled={busy} onClick={() => void act('check')}>
              {busy ? tr('Vérification…') : tr('Vérifier')}
            </Button>
          )}
        </span>
      }
    >
      {tasks && <p className="mb-3 text-body-regular">{tasks}</p>}
      {!a.available ? (
        <p className="text-body-regular text-text-secondary">{a.unavailableReason}</p>
      ) : (
        <>
          {a.heldUntil && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border-button-default p-3 text-body-regular">
              <p className="min-w-0 flex-1 basis-60 break-words">
                {tr`Aucun lancement avant le ${formatDate(a.heldUntil)}.`}{' '}{a.heldReason}
              </p>
              <Button variant="secondary" size="small" disabled={busy} onClick={() => void act('lift')}>
                {tr('Ne plus attendre')}
              </Button>
            </div>
          )}
          <ul className="mb-4 flex flex-col gap-1.5 text-body-regular" aria-label={tr('Vérifications')}>
            {a.diagnostics.map((d) => (
              <li key={d.label} className="flex items-start gap-2">
                {d.ok ? <RiCheckLine aria-label={tr('Bon')} className="mt-0.5 size-4 shrink-0 text-accent-500" /> : <RiCloseLine aria-label={tr('Problème')} className="mt-0.5 size-4 shrink-0 text-foreground-icon-error" />}
                <span className="min-w-0 break-words">
                  {d.label}{tr(' : ')}{d.detail}
                </span>
              </li>
            ))}
          </ul>
          <p className="mb-4 text-body-regular">{a.containment}</p>
          <dl className="grid gap-x-6 gap-y-3 text-body-regular sm:grid-cols-2">
            <div>
              <dt className="text-caption-1-medium text-text-secondary">{tr('Par défaut')}</dt>
              <dd>
                {tr`Modèle ${a.defaults.model ?? tr('au choix de l’agent')}, effort ${a.defaults.effort ? (EFFORT[a.defaults.effort] ?? a.defaults.effort) : tr('au choix de l’agent')}`}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-caption-1-medium text-text-secondary">{tr('Modèles connus')}</dt>
              <dd className="break-words">{a.models.map((m) => m.name ?? m.id).join(', ') || tr('Liste non fournie')}</dd>
            </div>
            <div>
              <dt className="text-caption-1-medium text-text-secondary">{tr('Essayé avec')}</dt>
              <dd>
                {tr('Version')}{' '}{a.testedVersion}{' '}{tr('(minimum')}{' '}{a.minimumVersion})
              </dd>
            </div>
            <div>
              <dt className="text-caption-1-medium text-text-secondary">{tr('Dernière vérification')}</dt>
              <dd>{a.checkedAt ? formatDate(a.checkedAt) : tr('Jamais')}</dd>
            </div>
            {a.executable && (
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-caption-1-medium text-text-secondary">{tr('Programme')}</dt>
                <dd className="break-all font-mono text-body-2-regular">{a.executable}</dd>
              </div>
            )}
          </dl>
          <details className="mt-4">
            <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr('Ce qu’Atlas sait en faire')}</summary>
            <ul className="mt-3 flex flex-col gap-2 text-body-2-regular">
              {a.capabilities.map((c) => {
                const { icon: Icon, label } = SUPPORT[c.support];
                return (
                  <li key={c.label} className="flex items-start gap-2">
                    <Icon aria-label={label} className="mt-0.5 size-4 shrink-0 text-foreground-icon-secondary" />
                    <span className="min-w-0 break-words">
                      <span className="text-body-2-medium">{c.label}.</span> {c.detail}
                    </span>
                  </li>
                );
              })}
            </ul>
          </details>
        </>
      )}
    </Panel>
  );
}

export function AgentList({ plan }: { plan?: Plan }) {
  const agents = useApi<AgentInfo[]>('/agents');
  useLive(agents.reload);
  return (
    <Loaded {...agents}>
      {(list) => (
        <div className="flex flex-col gap-6">
          {list.map((a) => {
            const mine = plan?.tasks.filter((t) => t.agent === a.id);
            return <AgentPanel key={a.id} agent={a} onChange={agents.reload} tasks={mine && (mine.length ? tr`${mine.length} {0|tâche|tâches} de ce projet, dont ${mine.filter((t) => t.status === 'Done').length} {1|terminée|terminées}.` : tr('Aucune tâche de ce projet.'))} />;
          })}
        </div>
      )}
    </Loaded>
  );
}
