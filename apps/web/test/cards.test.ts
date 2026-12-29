import type { Attention, CommandRequest, DeskExtras, DiscoveryItem, DocumentSummary, DocumentVersion, ExecutionSummary, Plan, Recap, Run, Task } from '@atlas/shared';
import { DOCUMENT_TYPES } from '@atlas/shared';
import { expect, it } from 'vitest';
import { type Card, cardsOf, type DeskState } from '../lib/cards';

const run = (extra: Partial<Run>) => ({ status: 'Completed', createdAt: '2026-01-01T10:00', replacesRunId: null, ...extra }) as Run;
const version = (status: DocumentVersion['status'], createdAt = '2026-01-01T10:00') => ({ number: 1, status, createdAt }) as DocumentVersion;
const item = (id: number, kind: DiscoveryItem['kind'], status: DiscoveryItem['status'] = 'proposed') => ({ id, kind, status, text: `i${id}`, options: [] }) as unknown as DiscoveryItem;
const task = (number: number, status: Task['status'], extra: Partial<Task> = {}) => ({ id: `t${number}`, number, status, agent: 'claude', attempts: 0, issues: [], runId: null, deletable: status === 'Backlog', version: 1, ...extra }) as Task;
const documents = (prd: Partial<DocumentSummary> = {}): DocumentSummary[] => DOCUMENT_TYPES.map((type) => ({ type, latest: null, approvedNumber: null, run: null, outdated: null, ...(type === 'prd' && prd) }));
const plan = (extra: Partial<Plan> = {}): Plan => ({ milestones: [], epics: [], tasks: [], run: null, proposalBlocker: 'Approuve d’abord le PRD.', proposedChecks: null, ...extra });
const extras = (extra: Partial<DeskExtras> = {}): DeskExtras => ({ recap: null, batch: null, commands: [], paused: null, autopilot: { on: false, branch: null, work: [], conflicts: [], problems: [] }, ...extra });
const cards = (extra: Partial<DeskState> = {}) => cardsOf({ items: [], documents: documents(), plan: plan(), attention: [], executions: [], extras: extras(), suggestion: null, spokenAt: null, ...extra });
const kinds = (list: Card[]) => list.map((c) => c.kind);
const offered = { document: 'prd' as const, at: '2026-01-01T11:00' };

it('shows nothing when nothing waits', () => {
  expect(cards()).toEqual([]);
  expect(cards({ items: [item(1, 'decision', 'confirmed')], documents: documents({ latest: version('Approved'), approvedNumber: 1 }) })).toEqual([]);
});

it('separates questions from what only needs a yes', () => {
  expect(cards({ items: [item(1, 'question'), item(2, 'decision'), item(3, 'assumption')] })).toMatchObject([{ kind: 'questions', items: [{ id: 1 }] }, { kind: 'items', items: [{ id: 2 }, { id: 3 }] }]);
});

it('offers a document once, then follows it to its approval', () => {
  const decided = [item(1, 'decision', 'confirmed')];
  expect(cards({ suggestion: offered })).toMatchObject([{ kind: 'start', what: 'prd', blocker: expect.stringContaining('Confirme') }]);
  expect(cards({ suggestion: offered, items: decided })).toMatchObject([{ kind: 'start', exists: false, blocker: null }]);
  const later = '2026-01-01T12:00';
  expect(kinds(cards({ suggestion: offered, items: decided, documents: documents({ run: run({ status: 'Running', createdAt: later }) }) }))).toEqual(['writing']);
  expect(cards({ suggestion: offered, items: decided, documents: documents({ run: run({ createdAt: later }), latest: version('Draft', later) }) })).toMatchObject([{ kind: 'document', type: 'prd', number: 1 }]);
  // Approved: the same offer does not come back, and the plan is next.
  expect(cards({ suggestion: offered, items: decided, documents: documents({ run: run({ createdAt: later }), latest: version('Approved', later), approvedNumber: 1 }), plan: plan({ proposalBlocker: null }) })).toMatchObject([{ kind: 'start', what: 'plan' }]);
  // Offered again after the last version: an update.
  expect(cards({ suggestion: offered, items: decided, documents: documents({ run: run({}), latest: version('Approved'), approvedNumber: 1 }) })).toMatchObject([{ kind: 'start', what: 'prd', exists: true }]);
});

it('offers the PRD without waiting for Atlas, once the questions are answered', () => {
  const items = [item(1, 'decision', 'confirmed')];
  expect(cards({ items })).toMatchObject([{ kind: 'start', what: 'prd', exists: false, blocker: null }]);
  expect(kinds(cards({ items: [...items, item(2, 'question')] }))).toEqual(['questions']);
  expect(cards({ items, documents: documents({ latest: version('Superseded') }) })).toMatchObject([{ kind: 'start', what: 'prd', exists: true }]);
});

it('offers again after a stop, and forgets an old failure', () => {
  const later = '2026-01-01T12:00';
  const items = [item(1, 'decision', 'confirmed')];
  expect(kinds(cards({ suggestion: offered, items, documents: documents({ run: run({ status: 'Cancelled', createdAt: later }) }) }))).toEqual(['start']);
  const failed = documents({ run: run({ status: 'Failed', createdAt: later }) });
  expect(kinds(cards({ suggestion: offered, items, documents: failed, spokenAt: '2026-01-01T10:59' }))).toEqual(['writing']);
  expect(kinds(cards({ items, documents: failed, spokenAt: '2026-01-01T13:00' }))).toEqual(['start']);
});

it('hides a proposal that is being rewritten, and only that one', () => {
  const tasks = [task(1, 'Backlog', { runId: 'r1' }), task(2, 'Backlog', { version: 2, runId: 'r1' })];
  expect(cards({ plan: plan({ tasks }) })).toMatchObject([{ kind: 'plan', replaceRunId: 'r1' }]);
  expect(cards({ plan: plan({ tasks: [tasks[1]!] }) })).toMatchObject([{ kind: 'plan', replaceRunId: null }]);
  expect(kinds(cards({ plan: plan({ tasks, run: run({ status: 'Running', replacesRunId: 'r1' }) }) }))).toEqual(['writing']);
  expect(kinds(cards({ plan: plan({ tasks, run: run({ status: 'Running' }) }) }))).toEqual(['writing', 'plan']);
});

it('gives each task one card', () => {
  const tasks = [task(1, 'Ready', { agent: 'owner' }), task(2, 'In Review', { agent: 'owner' }), task(3, 'In Review', { attempts: 1 }), task(4, 'In Progress', { attempts: 1 }), task(5, 'Ready'), task(6, 'Todo'), task(7, 'Done', { attempts: 1 })];
  const wait = (n: number, kind: Attention['kind'], executionId: string | null = null) => ({ kind, taskId: `t${n}`, executionId, title: '' }) as Attention;
  const list = cards({
    plan: plan({ tasks }),
    attention: [wait(4, 'silent', 'e4'), wait(2, 'review'), wait(3, 'review')],
    executions: [{ id: 'e4', taskId: 't4' } as ExecutionSummary],
  });
  expect(kinds(list)).toEqual(['execution', 'attention', 'answers', 'merge', 'launch']);
  expect(list).toMatchObject([{}, { task: { number: 3 } }, { tasks: [{ number: 1 }, { number: 2 }] }, {}, { tasks: [{ number: 5 }] }]);
  expect(new Set(list.map((c) => c.key)).size).toBe(list.length);
});

const recap = (status: Recap['status']): Recap => ({ id: 1, content: 'x', documents: ['prd', 'architecture'], status, createdAt: '2026-01-01T11:00' });
const pilot = { on: true, branch: null, work: [], conflicts: [], problems: [] };

it('asks about the recap as a whole, then offers its documents once', () => {
  const items = [item(1, 'decision'), item(2, 'question')];
  expect(cards({ items, suggestion: offered, extras: extras({ recap: recap('proposed') }) })).toMatchObject([{ kind: 'questions' }, { kind: 'recap', items: [{ id: 1 }] }]);
  const decided = [item(1, 'decision', 'confirmed')];
  expect(cards({ items: decided, suggestion: offered, extras: extras({ recap: recap('confirmed') }) })).toMatchObject([{ kind: 'documents', suggested: ['prd', 'architecture'] }]);
  // Something was written since: the usual offers are back.
  expect(kinds(cards({ items: decided, documents: documents({ latest: version('Approved', '2026-01-01T12:00'), approvedNumber: 1 }), plan: plan({ proposalBlocker: null }), extras: extras({ recap: recap('confirmed') }) }))).toEqual(['start']);
});

it('keeps the document that holds a series in view, and says what follows', () => {
  const failed = documents({ run: run({ status: 'Failed', createdAt: '2026-01-01T12:00' }) });
  const batch = { types: ['prd', 'architecture'], left: ['prd', 'architecture'] } as DeskExtras['batch'];
  expect(cards({ documents: failed, spokenAt: '2026-01-01T13:00', extras: extras({ batch }) })).toMatchObject([{ kind: 'writing', what: 'prd', next: ['architecture'] }]);
});

it('puts a command first, and leaves to Atlas what it starts by itself', () => {
  const tasks = [task(1, 'Ready'), task(2, 'Ready', { attempts: 1 })];
  const commands = [{ id: 'c1' } as CommandRequest];
  const attention = [{ kind: 'command', taskId: 't1', executionId: 'gone' } as Attention];
  expect(cards({ plan: plan({ tasks }), attention, extras: extras({ commands, autopilot: pilot }) })).toMatchObject([{ kind: 'command' }, { kind: 'pilot' }, { kind: 'launch', tasks: [{ number: 2 }] }]);
  expect(cards({ plan: plan({ tasks }) })).toMatchObject([{ kind: 'launch', tasks: [{ number: 1 }, { number: 2 }] }]);
});
