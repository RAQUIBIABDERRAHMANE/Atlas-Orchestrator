'use client';
import { type Attention, type DeskExtras, type DiscoveryItem, type DocumentSummary, type ExecutionPage, isActive, type Message, type Plan, type Task, tr } from '@atlas/shared';
import { useCallback, useMemo, useState } from 'react';
import { Arrivals, Arrive } from '@/components/atlas/arrive';
import { Loaded } from '@/components/atlas/ui';
import { useApi, usePolling } from '@/lib/api';
import { type Card, cardsOf, type DeskState } from '@/lib/cards';
import { useLive } from '@/lib/live';
import { Conflict } from '@/components/atlas/conflict';
import { MergeCard } from '@/components/atlas/integration';
import { CommandCard, PilotCard } from './pilot';
import { ItemsCard, QuestionsCard, RecapCard, type Talk } from './questions';
import { AnswersCard, AttentionCard, ExecutionCard, LaunchCard, ReviewWindow } from './work';
import { DocumentCard, DocumentsCard, PlanCard, StartCard, WritingCard } from './writing';

/** Everything the cards are made from. They follow the project's state, wherever a change comes from. */
export function useDesk(projectId: string) {
  const items = useApi<DiscoveryItem[]>(`/projects/${projectId}/items`);
  const documents = useApi<DocumentSummary[]>(`/projects/${projectId}/documents`);
  const plan = useApi<Plan>(`/projects/${projectId}/plan`);
  const attention = useApi<Attention[]>(`/attention?projectId=${projectId}`);
  const executions = useApi<ExecutionPage>(`/executions?projectId=${projectId}&active=true&limit=50`);
  const extras = useApi<DeskExtras>(`/projects/${projectId}/desk`);
  const [a, b, c, d, e, f] = [items.reload, documents.reload, plan.reload, attention.reload, executions.reload, extras.reload];
  const reload = useCallback(async () => void (await Promise.all([a(), b(), c(), d(), e(), f()])), [a, b, c, d, e, f]);
  const writing = !!documents.data?.some((x) => x.run && isActive(x.run.status)) || (!!extras.data?.batch && !documents.data?.some((x) => x.run?.status === 'Failed')) || !!(plan.data?.run && isActive(plan.data.run.status));
  usePolling(writing, reload);
  useLive(reload);
  const data = useMemo(
    () => (items.data && documents.data && plan.data && attention.data && executions.data && extras.data ? { items: items.data, documents: documents.data, plan: plan.data, attention: attention.data, executions: executions.data.executions, extras: extras.data } : undefined),
    [items.data, documents.data, plan.data, attention.data, executions.data, extras.data],
  );
  return { data, error: items.error ?? documents.error ?? plan.error ?? attention.error ?? executions.error ?? extras.error, reload };
}

function Cards({ projectId, state, refresh, messages, talk, replying }: { projectId: string; state: Omit<DeskState, 'suggestion' | 'spokenAt'>; refresh: () => unknown; messages: Message[]; talk: Talk; replying: boolean }) {
  // Held here and not in a card: the card goes away as soon as the work is accepted, while the owner still reads what comes next.
  const [review, setReview] = useState<Task | null>(null);
  const answer = messages.findLast((m) => m.role === 'atlas' && m.run); // not the news that Atlas posts by itself
  const cards = cardsOf({
    ...state,
    suggestion: answer?.suggestedDocument ? { document: answer.suggestedDocument, at: answer.createdAt } : null,
    spokenAt: messages.findLast((m) => m.role === 'owner')?.createdAt ?? null,
  });
  const changed = JSON.stringify([state.plan.tasks.filter((t) => t.status === 'Done').map((t) => t.number), state.extras.autopilot.work]);
  const draw = (c: Card) => {
    switch (c.kind) {
      case 'command': return <CommandCard key={c.key} request={c.request} refresh={refresh} />;
      case 'pilot': return <PilotCard key={c.key} extras={state.extras} plan={state.plan} executions={state.executions} projectId={projectId} refresh={refresh} />;
      case 'recap': return <RecapCard key={c.key} recap={c.recap} items={c.items} talk={talk} waiting={replying} refresh={refresh} />;
      case 'documents': return <DocumentsCard key={c.key} suggested={c.suggested} documents={state.documents} projectId={projectId} refresh={refresh} />;
      case 'writing': return <WritingCard key={c.key} what={c.what} run={c.run} next={c.next} projectId={projectId} refresh={refresh} />;
      case 'execution': return <ExecutionCard key={c.key} execution={c.execution} refresh={refresh} />;
      case 'conflict': return (
        <Arrive key={c.key} aria-label={tr`Conflit de T-${c.task.number}`} data-surface="raised" className="rounded-3xl border border-border-button-default bg-background-primary-default p-5">
          <Conflict conflict={c.conflict} version={c.task.version} pilot={state.extras.autopilot.on} refresh={refresh} onReview={() => setReview(c.task)} />
        </Arrive>
      );
      case 'questions': return <QuestionsCard key={c.key} items={c.items} talk={talk} waiting={replying} refresh={refresh} />;
      case 'items': return <ItemsCard key={c.key} items={c.items} projectId={projectId} refresh={refresh} />;
      case 'document': return <DocumentCard key={c.key} type={c.type} number={c.number} outdated={state.documents.find((d) => d.type === c.type)!.outdated} projectId={projectId} refresh={refresh} />;
      case 'plan': return <PlanCard key={c.key} tasks={c.tasks} plan={state.plan} replaceRunId={c.replaceRunId} projectId={projectId} refresh={refresh} />;
      case 'answers': return <AnswersCard key={c.key} tasks={c.tasks} plan={state.plan} refresh={refresh} />;
      case 'attention': return <AttentionCard key={c.key} attention={c.attention} task={c.task} plan={state.plan} projectId={projectId} refresh={refresh} onReview={setReview} />;
      case 'merge': return <MergeCard key={c.key} projectId={projectId} changed={changed} />;
      case 'launch': return <LaunchCard key={c.key} tasks={c.tasks} pilot={state.extras.autopilot.on} projectId={projectId} refresh={refresh} />;
      case 'start': return <StartCard key={c.key} what={c.what} exists={c.exists} blocker={c.blocker} projectId={projectId} refresh={refresh} />;
    }
  };
  return (
    <>
      {cards.length > 0 && (
        <section aria-label={tr('À toi de jouer')}>
          <ul className="flex flex-col gap-4">
            <Arrivals>{cards.map(draw)}</Arrivals>
          </ul>
        </section>
      )}
      {review && <ReviewWindow task={review} refresh={refresh} onClose={() => setReview(null)} />}
    </>
  );
}

export function Desk({ projectId, desk, messages, talk, replying }: { projectId: string; desk: ReturnType<typeof useDesk>; messages: Message[]; talk: Talk; replying: boolean }) {
  return (
    <Loaded data={desk.data} error={desk.error} reload={desk.reload}>
      {(data) => <Cards projectId={projectId} state={data} refresh={desk.reload} messages={messages} talk={talk} replying={replying} />}
    </Loaded>
  );
}
