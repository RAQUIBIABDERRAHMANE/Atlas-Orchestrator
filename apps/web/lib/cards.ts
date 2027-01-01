import { type Attention, type CommandRequest, type ConflictState, type DeskExtras, type DiscoveryItem, type DocumentSummary, type DocumentType, type ExecutionSummary, isActive, isOwnerAnswer, isRunner, type Plan, type Recap, type Run, type RunStatus, type Task, tr } from '@atlas/shared';

export interface DeskState {
  items: DiscoveryItem[];
  documents: DocumentSummary[];
  plan: Plan;
  attention: Attention[];
  /** The ones that have not ended. */
  executions: ExecutionSummary[];
  extras: DeskExtras;
  /** What Atlas offers to write in its latest answer. */
  suggestion: { document: DocumentType | 'plan'; at: string } | null;
  /** Date of the owner's latest message: an older failure is no longer news. */
  spokenAt: string | null;
}

export type Card =
  | { kind: 'command'; key: string; request: CommandRequest }
  | { kind: 'pilot'; key: string }
  | { kind: 'recap'; key: string; recap: Recap; items: DiscoveryItem[] }
  | { kind: 'documents'; key: string; suggested: DocumentType[] }
  | { kind: 'writing'; key: string; what: DocumentType | 'plan'; run: Run; next: DocumentType[] }
  | { kind: 'execution'; key: string; execution: ExecutionSummary }
  | { kind: 'conflict'; key: string; conflict: ConflictState; task: Task }
  | { kind: 'questions'; key: string; items: DiscoveryItem[] }
  | { kind: 'items'; key: string; items: DiscoveryItem[] }
  | { kind: 'document'; key: string; type: DocumentType; number: number }
  | { kind: 'plan'; key: string; tasks: Task[]; replaceRunId: string | null }
  | { kind: 'answers'; key: string; tasks: Task[] }
  | { kind: 'attention'; key: string; attention: Attention; task: Task | null }
  | { kind: 'merge'; key: string }
  | { kind: 'launch'; key: string; tasks: Task[] }
  | { kind: 'start'; key: string; what: DocumentType | 'plan'; exists: boolean; blocker: string | null };

const FAILED: RunStatus[] = ['Failed', 'Timed Out', 'Interrupted', 'Unknown'];

/** What the owner can do now, read from the project itself and never decided by the model. Work under way comes first, then what blocks the rest. */
export function cardsOf({ items, documents, plan, attention, executions, extras, suggestion, spokenAt }: DeskState): Card[] {
  const cards: Card[] = [];
  const { recap, batch, autopilot } = extras;
  for (const c of extras.commands) cards.push({ kind: 'command', key: `command-${c.id}`, request: c });
  if (autopilot.on) cards.push({ kind: 'pilot', key: 'pilot' });
  const shown = (run: Run | null): run is Run => !!run && (isActive(run.status) || (FAILED.includes(run.status) && (!spokenAt || run.createdAt > spokenAt)));
  for (const d of documents) {
    // A failure inside a series holds the next documents: it stays until the owner answers.
    const holds = !!batch?.left.includes(d.type) && !!d.run && FAILED.includes(d.run.status) && d.type === batch.left[0];
    if (d.run && (shown(d.run) || holds)) cards.push({ kind: 'writing', key: `writing-${d.type}`, what: d.type, run: d.run, next: batch?.left.filter((t) => t !== d.type) ?? [] });
  }
  if (shown(plan.run)) cards.push({ kind: 'writing', key: 'writing-plan', what: 'plan', run: plan.run, next: [] });
  for (const e of executions) cards.push({ kind: 'execution', key: `execution-${e.id}`, execution: e });

  for (const c of autopilot.conflicts) cards.push({ kind: 'conflict', key: `conflict-${c.taskId}`, conflict: c, task: plan.tasks.find((t) => t.id === c.taskId)! });

  const proposed = items.filter((i) => i.status === 'proposed');
  const questions = proposed.filter((i) => i.kind === 'question');
  const facts = proposed.filter((i) => i.kind !== 'question');
  if (questions.length) cards.push({ kind: 'questions', key: 'questions', items: questions });
  if (recap?.status === 'proposed') cards.push({ kind: 'recap', key: `recap-${recap.id}`, recap, items: facts });
  else if (facts.length) cards.push({ kind: 'items', key: 'items', items: facts });

  for (const { type, latest, run } of documents) {
    if (latest && (latest.status === 'Draft' || latest.status === 'In Review') && !(run && isActive(run.status))) cards.push({ kind: 'document', key: `document-${type}-${latest.number}`, type, number: latest.number });
  }

  const waiting = plan.tasks.filter((t) => t.status === 'Backlog');
  const planning = !!plan.run && isActive(plan.run.status);
  if (waiting.length && !(planning && plan.run!.replacesRunId)) {
    cards.push({ kind: 'plan', key: 'plan', tasks: waiting, replaceRunId: waiting.findLast((t) => t.runId && t.deletable && t.version === 1)?.runId ?? null });
  }

  const mine = plan.tasks.filter(isOwnerAnswer);
  for (const a of attention) {
    if (a.kind === 'command' || a.kind === 'question' || a.kind === 'approval') continue; // their own cards
    if (a.executionId && executions.some((e) => e.id === a.executionId)) continue; // its own card says it
    if (a.kind === 'review' && autopilot.conflicts.some((c) => c.taskId === a.taskId)) continue; // the conflict comes first
    const task = plan.tasks.find((t) => t.id === a.taskId) ?? null;
    if (task && mine.includes(task)) continue;
    cards.push({ kind: 'attention', key: `${a.kind}-${a.taskId ?? a.title}`, attention: a, task });
  }
  if (mine.length) cards.push({ kind: 'answers', key: 'answers', tasks: mine }); // long forms: below what takes one click
  if (plan.tasks.some((t) => t.status === 'Done' && t.attempts)) cards.push({ kind: 'merge', key: 'merge' });

  const ready = plan.tasks.filter((t) => t.status === 'Ready' && isRunner(t.agent) && !t.issues.length && !executions.some((e) => e.taskId === t.id) && (!autopilot.on || t.attempts > 0));
  if (ready.length) cards.push({ kind: 'launch', key: 'launch', tasks: ready });

  if (recap?.status === 'confirmed' && !batch && !documents.some((d) => (d.run && d.run.createdAt > recap.createdAt) || (d.latest && d.latest.createdAt > recap.createdAt))) {
    const suggested = recap.documents.filter((t) => !documents.find((d) => d.type === t)!.latest);
    if (suggested.length) cards.push({ kind: 'documents', key: 'documents', suggested });
  }

  // The recap comes first, then its documents; a series under way needs no other offer.
  const start = recap?.status === 'proposed' || batch || cards.some((c) => c.kind === 'documents') ? null : startOf({ items, documents, plan, suggestion });
  if (start && !cards.some((c) => c.kind === 'writing' && c.what === start.what)) cards.push(start);
  return cards;
}

/** What can be written next: what Atlas just offered, or the plan as soon as the PRD is approved. */
function startOf({ items, documents, plan, suggestion }: Pick<DeskState, 'items' | 'documents' | 'plan' | 'suggestion'>): Extract<Card, { kind: 'start' }> | null {
  // Offered before the last attempt: already used, unless that attempt was stopped.
  const used = (run: Run | null) => !!suggestion && !!run && run.createdAt > suggestion.at && run.status !== 'Cancelled';
  if (suggestion && suggestion.document !== 'plan') {
    const { type, latest, run } = documents.find((d) => d.type === suggestion.document)!;
    const open = latest?.status === 'Draft' || latest?.status === 'In Review';
    if (!open && !used(run) && !(latest && latest.createdAt > suggestion.at)) {
      const enough = items.some((i) => i.status === 'confirmed' && i.kind !== 'question') || documents.some((d) => d.type === 'prd' && d.approvedNumber);
      return { kind: 'start', key: `start-${type}`, what: type, exists: !!latest, blocker: enough ? null : tr('Confirme d’abord au moins une décision : Atlas ne rédige qu’à partir de ce que tu as validé.') };
    }
  }
  // No PRD yet: the button is there as soon as there is something to write from, whatever Atlas says.
  const prd = documents.find((d) => d.type === 'prd')!;
  const draftable = !prd.approvedNumber && (!prd.latest || prd.latest.status === 'Superseded');
  if (draftable && items.some((i) => i.status === 'confirmed' && i.kind !== 'question') && !items.some((i) => i.status === 'proposed' && i.kind === 'question')) {
    return { kind: 'start', key: 'start-prd', what: 'prd', exists: !!prd.latest, blocker: null };
  }
  const offered = suggestion?.document === 'plan' && !used(plan.run);
  if (offered || (!plan.tasks.length && !plan.proposalBlocker)) return { kind: 'start', key: 'start-plan', what: 'plan', exists: plan.tasks.length > 0, blocker: plan.proposalBlocker };
  return null;
}
