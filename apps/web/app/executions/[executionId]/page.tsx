'use client';
import { type Execution, isExecutionActive, locale, type Task, tr } from '@atlas/shared';
import { RiStopCircleLine } from '@remixicon/react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { Markdown } from '@/components/atlas/markdown';
import { CommitList, FileList } from '@/components/atlas/runtime/files';
import { canAsk, LaunchButton } from '@/components/atlas/runtime/launch';
import { agentLine, ExecutionChip, ExecutionTime } from '@/components/atlas/runtime/list';
import { ExecutionLog } from '@/components/atlas/runtime/log';
import { SOURCE } from '@/components/atlas/run';
import { Loaded, Panel, TEXT_LINK } from '@/components/atlas/ui';
import { Breadcrumb, BreadcrumbItem } from '@/components/base/breadcrumb/breadcrumb';
import { Button } from '@/components/base/buttons/button';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { formatDate } from '@/lib/labels';
import { useLive } from '@/lib/live';

function Fact({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
      <dt className="text-caption-1-medium text-text-secondary">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

const USAGE: Record<string, string> = { get inputTokens() { return tr('jetons lus'); }, get cachedTokens() { return tr('d’entre eux relus depuis le cache'); }, get outputTokens() { return tr('jetons écrits'); }, get turns() { return tr('tours'); } };

function Details({ execution: e }: { execution: Execution }) {
  const usage = Object.entries(e.usage ?? {}).filter(([k, v]) => k in USAGE && typeof v === 'number');
  return (
    <Panel title={tr('Détails')}>
      <dl className="grid gap-x-6 gap-y-3 text-body-regular sm:grid-cols-2">
        <Fact label={tr('Demandée le')}>{formatDate(e.createdAt)}</Fact>
        <Fact label={tr('Durée maximale')}>{e.timeoutMinutes} min</Fact>
        <Fact label={tr('Version de l’agent')}>{e.cliVersion ?? tr('inconnue')}</Fact>
        <Fact label={tr('Code de sortie')}>{e.exitCode ?? tr('aucun')}</Fact>
        {usage.length > 0 && <Fact label={tr('Consommation déclarée')} wide>{usage.map(([k, v]) => `${(v as number).toLocaleString(locale())} ${USAGE[k]}`).join(', ')}</Fact>}
        {e.branch && <Fact label={tr('Branche')} wide><span className="break-all font-mono text-body-2-regular">{e.branch}</span></Fact>}
        {e.workspacePath && <Fact label={tr('Copie de travail')} wide><span className="break-all font-mono text-body-2-regular">{e.workspacePath}</span></Fact>}
        <Fact label={tr('Tâche approuvée')} wide><span className="font-mono text-body-2-regular">{e.definitionChecksum.slice(0, 12)}</span></Fact>
        <Fact label={tr('Identifiant')} wide><span className="break-all font-mono text-body-2-regular">{e.id}</span></Fact>
      </dl>
      {e.sources.length > 0 && (
        <details className="mt-4">
          <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr`Sources transmises (${e.sources.length})`}</summary>
          <ul className="mt-2 flex flex-col gap-1 text-body-2-regular">
            {e.sources.map((s) => (
              <li key={s.origin + s.label} className="break-words">
                {SOURCE[s.origin]}{tr(' : ')}{s.label}
              </li>
            ))}
          </ul>
        </details>
      )}
      {[[tr('Consigne complète'), e.prompt] as const, [tr('Commande lancée'), e.command?.join('\n')] as const].map(
        ([label, text]) =>
          text && (
            <details key={label} className="mt-3">
              <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{label}</summary>
              <pre tabIndex={0} className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-background-secondary-default p-3 font-mono text-caption-1-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{text}</pre>
            </details>
          ),
      )}
    </Panel>
  );
}

export default function ExecutionPage() {
  const { executionId } = useParams<{ executionId: string }>();
  const { data, error, reload: reloadOne } = useApi<Execution>(`/executions/${encodeURIComponent(executionId)}`);
  return (
    <Loaded data={data} error={error} reload={reloadOne}>
      {(e) => <Detail execution={e} reloadOne={reloadOne} />}
    </Loaded>
  );
}

function Detail({ execution: e, reloadOne }: { execution: Execution; reloadOne: () => Promise<void> }) {
  const task = useApi<{ task: Task }>(`/tasks/${e.taskId}`);
  const reloadTask = task.reload;
  const reload = useCallback(() => Promise.all([reloadOne(), reloadTask()]), [reloadOne, reloadTask]);
  useLive(reload);
  const [asking, setAsking] = useState(false);
  const active = isExecutionActive(e.status);
  const taskUrl = `/projects/${e.projectId}/tasks/${e.taskId}`;
  return (
    <>
      <Breadcrumb aria-label={tr('Fil d’Ariane')} className="mb-3">
        <BreadcrumbItem href="/projects">{tr('Projets')}</BreadcrumbItem>
        <BreadcrumbItem href={`/projects/${e.projectId}`}>{e.projectName}</BreadcrumbItem>
        <BreadcrumbItem href={`/projects/${e.projectId}/executions`}>{tr('Exécutions')}</BreadcrumbItem>
        <BreadcrumbItem current>{tr`T-${e.taskNumber}, tentative ${e.attempt}`}</BreadcrumbItem>
      </Breadcrumb>
      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 flex-1 basis-72 break-words text-title-2-semibold">
            <span className="text-text-secondary">T-{e.taskNumber}</span> {e.taskTitle}
          </h1>
          <span role="status">
            <ExecutionChip execution={e} />
          </span>
          {active && (
            <Button variant="secondary" size="small" leadingIcon={RiStopCircleLine} disabled={e.stopping} onClick={() => setAsking(true)}>
              {tr('Arrêter')}
            </Button>
          )}
          {!active && task.data && canAsk(task.data.task) && <LaunchButton task={task.data.task} again />}
        </div>
        <p className="mt-2 text-body-regular text-text-secondary">
          {agentLine(e)} {e.startedAt && <>· <ExecutionTime execution={e} /></>}
        </p>
        <p className="mt-1">
          <Link href={taskUrl} className={`${TEXT_LINK} text-body-regular`}>
            {tr('Ouvrir la tâche')}
          </Link>
          {!active && (
            <Link href={`${taskUrl}/review`} className={`${TEXT_LINK} ms-4 text-body-regular`}>
              {tr('Relire le travail')}
            </Link>
          )}
        </p>
      </header>
      <div className="flex flex-col gap-6">
        {e.silentSince && (
          <p role="status" className="break-words rounded-2xl border border-border-button-default bg-background-primary-default p-4 text-body-regular">
            {tr`Aucun signe de l’agent depuis le ${formatDate(e.silentSince)}. Une longue commande peut l’expliquer. Atlas ne l’arrête pas tout seul avant la durée maximale.`}
          </p>
        )}
        {(e.error ?? e.waitingFor) && (
          <p role={e.error ? 'alert' : 'status'} className="break-words rounded-2xl border border-border-button-default bg-background-primary-default p-4 text-body-regular">
            {e.error ?? e.waitingFor}
          </p>
        )}
        {(e.notices.length > 0 || e.refusals.length > 0) && (
          <Panel title={tr('À vérifier')}>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-body-regular">
              {e.notices.map((n) => (
                <li key={n} className="break-words">{n}</li>
              ))}
              {e.refusals.map((r, i) => (
                <li key={i} className="whitespace-pre-wrap break-words">{tr`Action refusée : ${r}`}</li>
              ))}
            </ul>
          </Panel>
        )}
        {e.summary && (
          <Panel title={tr('Compte rendu de l’agent')}>
            <p className="mb-3 text-caption-1-medium text-text-secondary">{tr('Écrit par l’agent. Atlas ne l’a pas vérifié.')}</p>
            <Markdown>{e.summary}</Markdown>
          </Panel>
        )}
        {!active && e.headAfter && (
          <Panel title={tr('Fichiers modifiés')}>
            {e.files.length ? <FileList files={e.files} label={tr('Fichiers modifiés')} /> : <p className="text-body-regular text-text-secondary">{tr('Aucun.')}</p>}
            {e.commits.length > 0 && (
              <div className="mt-4 border-t border-separator-border pt-4">
                <CommitList commits={e.commits} />
              </div>
            )}
          </Panel>
        )}
        <ExecutionLog id={e.id} active={active} />
        <Details execution={e} />
      </div>
      <AlertDialog
        isOpen={asking}
        onOpenChange={setAsking}
        title={tr('Arrêter cet agent ?')}
        description={tr('Le programme et ce qu’il a lancé s’arrêtent. Les fichiers déjà écrits restent dans sa copie de travail, et la tâche peut être relancée.')}
        confirmLabel={tr('Arrêter')}
        cancelLabel={tr('Laisser travailler')}
        pendingLabel={tr('Arrêt…')}
        onConfirm={async () => {
          try {
            await api('POST', `/executions/${e.id}/cancel`);
            await reload();
          } catch (error) {
            toast(tr('Arrêt impossible'), { status: 'error', description: messageOf(error) });
            await reload();
            throw error;
          }
        }}
      />
    </>
  );
}
