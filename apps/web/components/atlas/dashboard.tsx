'use client';
import { type Dashboard, tr } from '@atlas/shared';
import Link from 'next/link';
import { Loaded, Panel, StatusChip, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { useApi } from '@/lib/api';
import { formatDay, SIGNAL } from '@/lib/labels';
import { useLive } from '@/lib/live';
import { today } from '@/lib/plan';
import { sourceHref } from './metrics';
import { ProgressBar } from './plan/progress';

export function useDashboard(projectId?: string) {
  const dashboard = useApi<Dashboard>(`/dashboard${projectId ? `?projectId=${projectId}` : ''}`);
  useLive(dashboard.reload);
  return dashboard;
}
type Loading = ReturnType<typeof useDashboard>;

/** Facts with their source, not a score: the owner judges how the project is doing. */
export function Health({ dashboard }: { dashboard: Loading }) {
  return (
    <Panel title={tr('Santé')}>
      <Loaded {...dashboard}>
        {({ signals }) =>
          signals.length ? (
            <ul aria-label={tr('Signaux')} className="divide-y divide-separator-border">
              {signals.map((s, i) => (
                <li key={i} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-2.5">
                  <div className="min-w-0 flex-1 basis-48">
                    <Link href={sourceHref(s.source)} className={`break-words text-body-medium ${TEXT_LINK}`}>{s.source.label}</Link>
                    <p className="break-words text-body-2-regular">{s.text}</p>
                    {s.source.detail && <p className="text-caption-1-regular text-text-secondary">{s.source.detail}</p>}
                  </div>
                  <Chip variant="caption" color={SIGNAL[s.kind].color}>{SIGNAL[s.kind].label}</Chip>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-regular text-text-secondary">{tr('Rien à signaler : pas de blocage, de vérification en échec, de reprise demandée ni de date dépassée.')}</p>
          )
        }
      </Loaded>
    </Panel>
  );
}

export function MilestoneSummary({ dashboard, inProject }: { dashboard: Loading; inProject?: boolean }) {
  const all = dashboard.data?.milestones ?? [];
  // On the home page, only what is left to reach.
  const milestones = inProject ? all : all.filter((m) => !m.total || m.done < m.total).slice(0, 6);
  if (!milestones.length) return null;
  return (
    <Panel title={inProject ? tr('Jalons') : tr('Prochains jalons')}>
      <ul aria-label={tr('Jalons')} className="flex flex-col gap-4">
        {milestones.map((m) => (
          <li key={m.id}>
            <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <Link href={`/projects/${m.projectId}/milestones`} className={`min-w-0 break-words text-body-medium ${TEXT_LINK}`}>{m.title}</Link>
              {m.total > 0 && m.done === m.total ? <Chip variant="caption" color="lime">{tr('Atteint')}</Chip> : m.targetDate && m.targetDate < today() && <Chip variant="caption" color="rose">{tr('Date dépassée')}</Chip>}
            </div>
            <p className="mb-1.5 text-body-2-regular text-text-secondary">{[!inProject && m.projectName, m.targetDate ? formatDay(m.targetDate) : tr('Pas de date cible')].filter(Boolean).join(' · ')}</p>
            <ProgressBar {...m} label={tr`Avancement de ${m.title}`} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function ProjectProgress({ dashboard }: { dashboard: Loading }) {
  return (
    <Loaded {...dashboard}>
      {({ projects }) =>
        projects.length ? (
          <ul aria-label={tr('Avancement des projets')} className="divide-y divide-separator-border">
            {projects.slice(0, 6).map((p) => (
              <li key={p.id} className="py-3 first:pt-0 last:pb-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-3">
                  <Link href={`/projects/${p.id}`} className={`min-w-0 flex-1 break-words text-body-medium ${TEXT_LINK}`}>{p.name}</Link>
                  <StatusChip status={p.status} />
                </div>
                <ProgressBar {...p} label={tr`Avancement de ${p.name}`} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-regular text-text-secondary">{tr('Crée ton premier projet depuis la page Projets.')}</p>
        )
      }
    </Loaded>
  );
}
