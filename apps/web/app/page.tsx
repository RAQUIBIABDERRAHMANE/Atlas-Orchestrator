'use client';
import { type AuditPage, type ExecutionPage, type Overview, tr } from '@atlas/shared';
import { Health, MilestoneSummary, ProjectProgress, useDashboard } from '@/components/atlas/dashboard';
import { AttentionPanel } from '@/components/atlas/attention';
import { EventList } from '@/components/atlas/activity';
import { ExecutionItems } from '@/components/atlas/runtime/list';
import { ReleaseNotice } from '@/components/atlas/releases';
import { Loaded, PageHeader, Panel } from '@/components/atlas/ui';
import { ButtonLink } from '@/components/base/buttons/button';
import { useApi } from '@/lib/api';
import { useLive } from '@/lib/live';

export default function Home() {
  const overview = useApi<Overview>('/overview');
  const audit = useApi<AuditPage>('/audit?limit=6');
  const working = useApi<ExecutionPage>('/executions?active=true');
  const dashboard = useDashboard();
  useLive(working.reload);
  useLive(audit.reload);
  useLive(overview.reload);
  const active = overview.data?.projectsByStatus.Active ?? 0;
  const busy = working.data?.executions.filter((e) => e.status !== 'Queued').length ?? 0;
  return (
    <>
      <PageHeader title={tr('Accueil')} detail={overview.data && working.data && [tr`${active} {0|projet|projets} en cours`, busy ? tr`${busy} {0|agent|agents} au travail` : tr('aucun agent au travail')].join(' · ')}>
        <ButtonLink href="/metrics" variant="secondary" size="small">{tr('Mesures')}</ButtonLink>
      </PageHeader>
      <AttentionPanel className="mb-6" />
      <ReleaseNotice className="mb-6" />
      {!!working.data?.executions.length && (
        <Panel title={tr('Agents au travail')} className="mb-6">
          <ExecutionItems executions={working.data.executions} />
        </Panel>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-6">
        <Panel title={tr('Projets récents')} action={<ButtonLink href="/projects" variant="secondary" size="small">{tr('Tous les projets')}</ButtonLink>}>
          <ProjectProgress dashboard={dashboard} />
        </Panel>
        <Health dashboard={dashboard} />
        <MilestoneSummary dashboard={dashboard} />
        </div>
        <Panel title={tr('Activité récente')} action={<ButtonLink href="/journal" variant="secondary" size="small">{tr('Journal')}</ButtonLink>}>
          <Loaded {...audit}>{({ events }) => <EventList events={events} />}</Loaded>
        </Panel>
      </div>
    </>
  );
}
