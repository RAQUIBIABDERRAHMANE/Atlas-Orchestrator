'use client';
import { type AuditPage, type ExecutionPage, type Overview, PROJECT_STATUSES } from '@atlas/shared';
import Link from 'next/link';
import { Health, MilestoneSummary, ProjectProgress, useDashboard } from '@/components/atlas/dashboard';
import { AttentionPanel } from '@/components/atlas/attention';
import { EventList } from '@/components/atlas/activity';
import { ExecutionItems } from '@/components/atlas/runtime/list';
import { Loaded, PageHeader, Panel } from '@/components/atlas/ui';
import { ButtonLink } from '@/components/base/buttons/button';
import { useApi } from '@/lib/api';
import { STATUS } from '@/lib/labels';
import { useLive } from '@/lib/live';

export default function Home() {
  const overview = useApi<Overview>('/overview');
  const audit = useApi<AuditPage>('/audit?limit=6');
  const working = useApi<ExecutionPage>('/executions?active=true');
  const dashboard = useDashboard();
  useLive(working.reload);
  useLive(audit.reload);
  useLive(overview.reload);
  return (
    <>
      <PageHeader title="Accueil">
        <ButtonLink href="/metrics" variant="secondary" size="small">Mesures</ButtonLink>
      </PageHeader>
      {overview.data && (
          <dl className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-border-button-default bg-separator-border sm:grid-cols-4 lg:grid-cols-7">
            {PROJECT_STATUSES.map((s) => (
              <div key={s} className="flex flex-col-reverse bg-background-primary-default px-4 py-3 last:max-lg:col-span-2">
                <dt className="text-caption-1-medium text-text-secondary">{STATUS[s].label}</dt>
                <dd className="text-title-2-semibold tabular-nums">
                  <Link href={`/projects?status=${s}`} className="rounded-sm outline-none hover:text-accent-500 focus-visible:ring-2 focus-visible:ring-border-focus-ring" aria-label={`${overview.data!.projectsByStatus[s]} projets : ${STATUS[s].label}`}>
                    {overview.data!.projectsByStatus[s]}
                  </Link>
                </dd>
              </div>
            ))}
          </dl>
      )}
      <AttentionPanel className="mb-6" />
      {!!working.data?.executions.length && (
        <Panel title="Agents au travail" className="mb-6">
          <ExecutionItems executions={working.data.executions} />
        </Panel>
      )}
      <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <div className="flex min-w-0 flex-col gap-6">
        <Panel title="Projets récents" action={<ButtonLink href="/projects" variant="secondary" size="small">Tous les projets</ButtonLink>}>
          <ProjectProgress dashboard={dashboard} />
        </Panel>
        <Health dashboard={dashboard} />
        <MilestoneSummary dashboard={dashboard} />
        </div>
        <Panel title="Activité récente" action={<ButtonLink href="/journal" variant="secondary" size="small">Journal</ButtonLink>}>
          <Loaded {...audit}>{({ events }) => <EventList events={events} />}</Loaded>
        </Panel>
      </div>
    </>
  );
}
