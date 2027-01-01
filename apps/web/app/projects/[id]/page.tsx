'use client';
import { tr } from '@atlas/shared';
import { ActivityLog } from '@/components/atlas/activity';
import { AttentionPanel } from '@/components/atlas/attention';
import { useProject } from '@/components/atlas/project-context';
import { Health, MilestoneSummary, useDashboard } from '@/components/atlas/dashboard';
import { PlanSummary } from '@/components/atlas/plan/summary';
import { Panel } from '@/components/atlas/ui';
import { formatDate, REPOSITORY } from '@/lib/labels';
import { cx } from '@/utils/cx';

export default function ProjectOverview() {
  const { project } = useProject();
  const dashboard = useDashboard(project.id);
  const repository = REPOSITORY[project.repositoryState];
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
      <div className="flex flex-col gap-6">
      <AttentionPanel projectId={project.id} />
      <PlanSummary projectId={project.id} />
      <Health dashboard={dashboard} />
      <MilestoneSummary dashboard={dashboard} inProject />
      <Panel title={tr('Description')}>
        <p className={cx('whitespace-pre-wrap break-words text-body-regular', !project.description && 'text-text-secondary')}>
          {project.description || tr('Pas encore de description. Ajoute-la dans les réglages du projet.')}
        </p>
        <dl className="mt-6 grid gap-4 border-t border-separator-border pt-4 text-body-regular sm:grid-cols-2">
          <div className="min-w-0 sm:col-span-2">
            <dt className="text-caption-1-medium text-text-secondary">{tr('Dépôt')}</dt>
            {project.repositoryPath && <dd className="break-all font-mono text-body-2-regular">{project.repositoryPath}</dd>}
            <dd className={cx(repository.problem && 'text-text-error-primary')}>{repository.label}</dd>
          </div>
          <div>
            <dt className="text-caption-1-medium text-text-secondary">{tr('Créé')}</dt>
            <dd>{formatDate(project.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-caption-1-medium text-text-secondary">{tr('Dernière modification')}</dt>
            <dd>{formatDate(project.updatedAt)}</dd>
          </div>
        </dl>
      </Panel>
      </div>
      <Panel title={tr('Historique')}>
        <ActivityLog projectId={project.id} />
      </Panel>
    </div>
  );
}
