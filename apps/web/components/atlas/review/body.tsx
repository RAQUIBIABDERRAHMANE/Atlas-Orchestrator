'use client';
import { type ChangedFile, type ReviewState, tr } from '@atlas/shared';
import Link from 'next/link';
import { useState } from 'react';
import { Conflict, SolutionPanel } from '@/components/atlas/conflict';
import { Markdown } from '@/components/atlas/markdown';
import { useProject } from '@/components/atlas/project-context';
import { ChecksPanel } from '@/components/atlas/review/checks';
import { DecisionPanel } from '@/components/atlas/review/decision';
import { Changes } from '@/components/atlas/review/diff';
import { PreviewPanel } from '@/components/atlas/review/preview';
import { ReviewHistory } from '@/components/atlas/review/history';
import { canAsk, LaunchButton } from '@/components/atlas/runtime/launch';
import { AttemptLog } from '@/components/atlas/runtime/log';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Select, SelectItem } from '@/components/base/select/select';
import { useApi } from '@/lib/api';
import { TASK_STATUS } from '@/lib/labels';

const ALL = 'all';

function SinceReview({ taskId, from, to }: { taskId: string; from: string; to: string }) {
  const files = useApi<ChangedFile[]>(`/tasks/${taskId}/changes?${new URLSearchParams({ from, to })}`);
  return <Loaded {...files}>{(f) => <Changes taskId={taskId} files={f} from={from} to={to} />}</Loaded>;
}

function ChangesPanel({ state: s }: { state: ReviewState }) {
  const last = s.reviews.find((r) => r.result === 'Changes Requested' && r.commit && r.commit !== s.commit);
  const [range, setRange] = useState(ALL);
  if (!s.commit || !s.base) return null;
  return (
    <Panel
      title={tr('Changements')}
      action={
        last && (
          <Select aria-label={tr('Changements à afficher')} size="sm" className="w-52" selectedKey={range} onSelectionChange={(k) => setRange(String(k))}>
            <SelectItem id={ALL}>{tr('Tout le travail')}</SelectItem>
            <SelectItem id="since">{tr`Depuis la revue ${last.number}`}</SelectItem>
          </Select>
        )
      }
    >
      {last && range === 'since' ? <SinceReview taskId={s.task.id} from={last.commit!} to={s.commit} /> : <Changes taskId={s.task.id} files={s.files} from={s.base} to={s.commit} />}
    </Panel>
  );
}

/** Everything needed to decide on a task's work. With `onLaunched`, it stays where it is shown: nothing leads to another page. */
export function ReviewBody({ state: s, reload, onDecided, onLaunched }: { state: ReviewState; reload: () => unknown; onDecided: (next: ReviewState) => void; onLaunched?: () => unknown }) {
  const { project } = useProject();
  return (
    <>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 flex-1 basis-60 break-words text-title-2-semibold">
          {tr('Relire')}{' '}<span className="text-text-secondary">T-{s.task.number}</span> {s.task.title}
        </h2>
        <span role="status">
          <Chip variant="caption" color={TASK_STATUS[s.task.status].color}>{TASK_STATUS[s.task.status].label}</Chip>
        </span>
        {canAsk(s.task) && !s.attempts.some((e) => !e.endedAt) && project.status !== 'Archived' && <LaunchButton task={s.task} again onLaunched={onLaunched} />}
      </div>
      {s.branch && (
        <p className="mb-6 break-words text-body-2-regular text-text-secondary">
          {tr('Branche')}{' '}<span className="font-mono">{s.branch}</span>{tr`, partie de ${s.baseBranch ?? tr('l’état du dépôt')}`}
          {s.commit && <> {tr('· commit')} <span className="font-mono">{s.commit.slice(0, 8)}</span></>}
        </p>
      )}
      <div className="flex flex-col gap-6">
        {s.problem && <p role="alert" className="break-words rounded-2xl border border-border-error-default p-4 text-body-regular">{s.problem}</p>}
        {s.conflict && (
          <Panel title={tr('Conflit avec un autre travail')}>
            <Conflict conflict={s.conflict} version={s.task.version} pilot={project.autopilot} refresh={reload} />
          </Panel>
        )}
        {s.task.status === 'Done' && s.commit && !s.conflict && (
          <Panel title={s.merged ? tr('Travail intégré') : tr('Il reste à intégrer ce travail')}>
            <p className="break-words text-body-regular">
              {s.merged ? (
                tr('Ce travail est dans ta branche actuelle.')
              ) : s.carries.length > 0 ? (
                tr`Sa branche contient aussi ${s.carries.map((n) => `T-${n}`).join(', ')}, que tu n’as pas encore accepté. Décide d’abord pour ce travail : tu intégreras tout ensuite, en une fois.`
              ) : (
                <>
                  {tr('Fusionne-le ou envoie-le sur GitHub depuis la conversation ou la')}{' '}<Link href={`/projects/${project.id}/git`} className={TEXT_LINK}>{tr('page Git du projet')}</Link>{tr('. D’ici là, les tâches qui en dépendent te demanderont confirmation avant de partir sans ce travail.')}
                </>
              )}
            </p>
          </Panel>
        )}
        {s.summary && (
          <Panel title={tr('Compte rendu de l’agent')}>
            <p className="mb-3 text-caption-1-medium text-text-secondary">{tr('Écrit par l’agent. Atlas ne l’a pas vérifié.')}</p>
            <Markdown>{s.summary}</Markdown>
            {onLaunched ? (
              <AttemptLog id={s.attempts[0]!.id} />
            ) : (
              <p className="mt-3">
                <Link href={`/executions/${s.attempts[0]!.id}`} className={`${TEXT_LINK} text-body-regular`}>
                  {tr('Voir son journal')}
                </Link>
              </p>
            )}
          </Panel>
        )}
        {s.workspace && s.task.status !== 'Done' && s.task.status !== 'Cancelled' && <PreviewPanel taskId={s.task.id} projectId={project.id} reload={reload} />}
        {s.solution && <SolutionPanel key={s.solution.commit} taskId={s.task.id} number={s.task.number} solution={s.solution} />}
        {s.commit ? <ChangesPanel key={s.commit} state={s} /> : !s.problem && s.attempts.length > 0 && <Panel title={tr('Changements')}><p className="text-body-regular text-text-secondary">{tr('L’agent n’a laissé aucun changement enregistré.')}</p></Panel>}
        <ChecksPanel state={s} projectId={project.id} reload={reload} />
        {s.blocker ? (
          <Panel title={tr('Ta décision')}>
            <p className="text-body-regular text-text-secondary">{s.task.status === 'Done' ? tr('Tu as déjà accepté ce travail.') : s.blocker}</p>
          </Panel>
        ) : (
          <DecisionPanel key={`${s.commit}${s.reviews.length}`} state={s} onDecided={onDecided} />
        )}
        {s.reviews.length > 0 && (
          <Panel title={tr('Revues')}>
            <ReviewHistory reviews={s.reviews} />
          </Panel>
        )}
      </div>
    </>
  );
}
