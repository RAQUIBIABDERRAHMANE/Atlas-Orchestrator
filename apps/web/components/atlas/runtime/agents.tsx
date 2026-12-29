'use client';
import { type AgentInfo, type Plan, type Support } from '@atlas/shared';
import { RiCheckLine, RiCloseLine, RiQuestionLine } from '@remixicon/react';
import { useState } from 'react';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { EFFORT, formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

const SUPPORT: Record<Support, { label: string; icon: typeof RiCheckLine }> = { yes: { label: 'Oui', icon: RiCheckLine }, no: { label: 'Non', icon: RiCloseLine }, unknown: { label: 'Non vérifiable', icon: RiQuestionLine } };

function AgentPanel({ agent: a, tasks, onChange }: { agent: AgentInfo; tasks?: string; onChange: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const act = async (action: 'check' | 'lift') => {
    setBusy(true);
    try {
      await api('POST', `/agents/${a.id}/${action}`);
      await onChange();
    } catch (e) {
      toast('Action impossible', { status: 'error', description: messageOf(e) });
    } finally {
      setBusy(false);
    }
  };
  const state = !a.available ? (['Pas encore intégré', 'gray'] as const) : a.heldUntil ? (['En attente', 'yellow'] as const) : a.ready ? (['Disponible', 'lime'] as const) : a.checkedAt ? (['Indisponible', 'rose'] as const) : (['Pas encore vérifié', 'gray'] as const);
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
              {busy ? 'Vérification…' : 'Vérifier'}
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
                Aucun lancement avant le {formatDate(a.heldUntil)}. {a.heldReason}
              </p>
              <Button variant="secondary" size="small" disabled={busy} onClick={() => void act('lift')}>
                Ne plus attendre
              </Button>
            </div>
          )}
          <ul className="mb-4 flex flex-col gap-1.5 text-body-regular" aria-label="Vérifications">
            {a.diagnostics.map((d) => (
              <li key={d.label} className="flex items-start gap-2">
                {d.ok ? <RiCheckLine aria-label="Bon" className="mt-0.5 size-4 shrink-0 text-accent-500" /> : <RiCloseLine aria-label="Problème" className="mt-0.5 size-4 shrink-0 text-foreground-icon-error" />}
                <span className="min-w-0 break-words">
                  {d.label} : {d.detail}
                </span>
              </li>
            ))}
          </ul>
          <p className="mb-4 text-body-regular">{a.containment}</p>
          <dl className="grid gap-x-6 gap-y-3 text-body-regular sm:grid-cols-2">
            <div>
              <dt className="text-caption-1-medium text-text-secondary">Par défaut</dt>
              <dd>
                Modèle {a.defaults.model ?? 'au choix de l’agent'}, effort {a.defaults.effort ? (EFFORT[a.defaults.effort] ?? a.defaults.effort) : 'au choix de l’agent'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-caption-1-medium text-text-secondary">Modèles connus</dt>
              <dd className="break-words">{a.models.map((m) => m.name ?? m.id).join(', ') || 'Liste non fournie'}</dd>
            </div>
            <div>
              <dt className="text-caption-1-medium text-text-secondary">Essayé avec</dt>
              <dd>
                Version {a.testedVersion} (minimum {a.minimumVersion})
              </dd>
            </div>
            <div>
              <dt className="text-caption-1-medium text-text-secondary">Dernière vérification</dt>
              <dd>{a.checkedAt ? formatDate(a.checkedAt) : 'Jamais'}</dd>
            </div>
            {a.executable && (
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-caption-1-medium text-text-secondary">Programme</dt>
                <dd className="break-all font-mono text-body-2-regular">{a.executable}</dd>
              </div>
            )}
          </dl>
          <details className="mt-4">
            <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">Ce qu’Atlas sait en faire</summary>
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
            return <AgentPanel key={a.id} agent={a} onChange={agents.reload} tasks={mine && (mine.length ? `${mine.length} tâche${mine.length > 1 ? 's' : ''} de ce projet, dont ${mine.filter((t) => t.status === 'Done').length} terminée${mine.filter((t) => t.status === 'Done').length > 1 ? 's' : ''}.` : 'Aucune tâche de ce projet.')} />;
          })}
        </div>
      )}
    </Loaded>
  );
}
