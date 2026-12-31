import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type Attention, ownerMoves, TASK_STATUSES, type Plan, type Task } from '@atlas/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Database } from '../src/database.js';
import { definitionChecksum, findCycle } from '../src/planning.js';
import { startApp, tempDir } from './helpers.js';

type App = Awaited<ReturnType<typeof startApp>>;

async function project(app: App) {
  const { id } = (await app.call('POST', '/api/projects', { name: 'Recettes' })).body;
  const post = (url: string, body: unknown = {}) => app.call('POST', `/api/projects/${id}/${url}`, body);
  const add = async (title: string, dependsOn: string[] = [], extra = {}): Promise<Task> => {
    const r = await post('tasks', { title, dependsOn, acceptanceCriteria: ['ok'], ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };
  const plan = async (): Promise<Plan> => (await app.call('GET', `/api/projects/${id}/plan`)).body;
  const task = async (t: Task) => (await plan()).tasks.find((x) => x.id === t.id)!;
  const approve = async (...tasks: Task[]) => post('plan/approve', { tasks: await Promise.all(tasks.map(async (t) => ({ id: t.id, version: (await task(t)).version }))) });
  const move = async (t: Task, to: string, extra = {}) => app.call('POST', `/api/tasks/${t.id}/move`, { version: (await task(t)).version, to, ...extra });
  const patch = async (t: Task, body: object) => app.call('PATCH', `/api/tasks/${t.id}`, { version: (await task(t)).version, ...body });
  const finish = async (t: Task) => {
    for (const [to, extra] of [['In Progress'], ['Testing'], ['Done', { evidence: 'tests verts' }]] as [string, object?][]) expect((await move(t, to, extra)).status).toBe(200);
  };
  const approvePrd = async (content = '# PRD\n\nGérer des recettes.') => {
    const url = `/api/projects/${id}/documents/prd`;
    const steps: [string, object][] = [['versions', { baseNumber: 0, content, changeSummary: 'v1' }], ['versions/1/submit', {}], ['versions/1/approve', {}]];
    for (const [step, body] of steps) {
      const r = await app.call('POST', `${url}/${step}`, body);
      expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    }
  };
  const propose = async (instructions = '') => {
    const r = await post('plan/propose', { instructions });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return (await app.until(`/api/projects/${id}/plan`, (p) => !['Queued', 'Running'].includes(p.run.status))) as Plan;
  };
  return { id, post, add, plan, task, approve, move, patch, finish, approvePrd, propose };
}

it('finds a cycle and names its nodes', () => {
  expect(findCycle(new Map([['a', ['b']], ['b', ['c']], ['c', ['b']]]))).toEqual(['b', 'c']);
  expect(findCycle(new Map([['a', ['b', 'c']], ['b', ['c']], ['c', []]]))).toBeNull();
});

it('says that Atlas has a question, a document or a plan that waits for the owner', async () => {
  const app = await startApp();
  const p = await project(app);
  const waits = async () => (await app.call('GET', `/api/attention?projectId=${p.id}`)).body.map((a: Attention) => [a.kind, a.title, a.path]);
  const chat = `/projects/${p.id}/chat`;
  expect(await waits()).toEqual([]);

  // One question, with the answers that Atlas suggests: they come with it.
  const talk = (await p.post('conversations')).body.id as string;
  await app.call('POST', `/api/conversations/${talk}/messages`, { content: 'On part sur SQLite' });
  await app.until(`/api/conversations/${talk}`, (d) => d.run && !['Queued', 'Running'].includes(d.run.status));
  const [question] = (await app.call('GET', '/api/attention')).body;
  expect(question).toMatchObject({ kind: 'question', title: 'Atlas a une question', reason: 'Faut-il importer des recettes ?', projectName: 'Recettes', path: chat, question: { conversationId: talk, options: ['Oui, depuis un fichier', 'Non, pas maintenant'] } });
  await app.call('PATCH', `/api/items/${question.question.id}`, { status: 'dismissed' });
  const [decision] = (await app.call('GET', `/api/projects/${p.id}/items`)).body;
  await app.call('PATCH', `/api/items/${decision.id}`, { status: 'confirmed' });
  expect(await waits()).toEqual([]);

  // What Atlas wrote waits; what the owner writes does not.
  const prd = `/api/projects/${p.id}/documents/prd`;
  await app.call('POST', `${prd}/draft`, {});
  await app.until(prd, (d) => d.run && !['Queued', 'Running'].includes(d.run.status));
  expect(await waits()).toEqual([['approval', 'PRD', chat]]);
  await app.call('POST', `${prd}/versions/1/submit`, {});
  await app.call('POST', `${prd}/versions/1/approve`, {});
  expect(await waits()).toEqual([]);

  await p.add('Écrite par le propriétaire');
  expect(await waits()).toEqual([]);
  const { tasks } = await p.propose();
  expect(await waits()).toEqual([['approval', 'Plan de tâches', chat]]);
  await p.approve(...tasks);
  expect(await waits()).toEqual([]);
});

describe('tasks', () => {
  it('refuses cycles, foreign links and unknown fields', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    const b = await p.add('B', [a.id]);
    const c = await p.add('C', [b.id]);
    expect((await p.patch(a, { dependsOn: [c.id] })).body.fields.dependsOn).toContain('T-1 → T-3 → T-2 → T-1');
    expect((await p.patch(a, { dependsOn: [a.id] })).status).toBe(400);
    const other = await project(app);
    const foreign = await other.add('Ailleurs');
    expect((await p.patch(a, { dependsOn: [foreign.id] })).status).toBe(400);
    const epic = (await other.post('epics', { title: 'E' })).body;
    expect((await p.patch(a, { epicId: epic.id })).body.fields.epicId).toBeTruthy();
    expect((await p.patch(a, { status: 'Done' })).status).toBe(400);
    expect((await p.task(a)).dependsOn).toEqual([]);
  });

  it('refuses to drop a dependency silently, and never reuses a number', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    const b = await p.add('B', [a.id]);
    const remove = (t: Task) => app.call('DELETE', `/api/tasks/${t.id}?version=${t.version}`);
    expect((await remove(a)).body.message).toContain('T-2');
    expect((await remove(b)).status).toBe(200);
    expect((await p.add('C')).number).toBe(3);
    await p.approve(a);
    expect((await remove(await p.task(a))).body.message).toContain('Annule-la');
  });

  it('refuses a stale version', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    expect((await p.patch(a, { priority: 'P0' })).status).toBe(200);
    expect((await app.call('PATCH', `/api/tasks/${a.id}`, { version: a.version, title: 'Z' })).status).toBe(409);
    expect((await p.post('plan/approve', { tasks: [{ id: a.id, version: a.version }] })).status).toBe(409);
    expect((await p.task(a)).status).toBe('Backlog');
  });

  it('reorders inside an epic only', async () => {
    const app = await startApp();
    const p = await project(app);
    const epic = (await p.post('epics', { title: 'E' })).body;
    const a = await p.add('A', [], { epicId: epic.id });
    await p.add('hors épic');
    const c = await p.add('C', [], { epicId: epic.id });
    expect((await app.call('POST', `/api/tasks/${c.id}/shift`, { direction: 'up' })).status).toBe(200);
    const order = (await p.plan()).tasks.filter((t) => t.epicId === epic.id).map((t) => t.id);
    expect(order).toEqual([c.id, a.id]);
  });

  it('keeps tasks when their milestone goes, and keeps an epic that has tasks', async () => {
    const app = await startApp();
    const p = await project(app);
    const epic = (await p.post('epics', { title: 'E' })).body;
    expect((await p.post('milestones', { title: 'M', targetDate: '2027-02-30' })).status).toBe(400);
    const milestone = (await p.post('milestones', { title: 'M', targetDate: '2027-02-28' })).body;
    expect(milestone.targetDate).toBe('2027-02-28');
    const a = await p.add('A', [], { epicId: epic.id, milestoneId: milestone.id });
    expect((await app.call('DELETE', `/api/epics/${epic.id}?version=1`)).status).toBe(409);
    expect((await app.call('DELETE', `/api/milestones/${milestone.id}?version=1`)).status).toBe(200);
    expect(await p.task(a)).toMatchObject({ epicId: epic.id, milestoneId: null });
  });
});

describe('approval and lifecycle', () => {
  it('approves selected tasks only when they are complete and their prerequisites are approved', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    const b = await p.add('B', [a.id]);
    const vague = await p.add('Vague', [], { acceptanceCriteria: [] });
    expect((await p.approve(b)).body.message).toContain('T-2 dépend de T-1');
    expect((await p.approve(vague)).body.message).toContain('critère');
    expect((await p.approve(a, vague)).status).toBe(409);
    expect((await p.task(a)).status).toBe('Backlog'); // all or nothing
    expect((await p.approve(a, b)).status).toBe(200);
    expect([(await p.task(a)).status, (await p.task(b)).status]).toEqual(['Ready', 'Todo']);
  });

  it('records what was approved, and asks again when it changes', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    await p.approve(a);
    expect((await p.patch(a, { priority: 'P0', labels: ['x'] })).body.status).toBe('Ready'); // not part of the approval
    const stored = () => app.app.get(Database).sql.prepare('SELECT approved_checksum AS c FROM tasks WHERE id = ?').get(a.id)!.c;
    expect(stored()).toBe(definitionChecksum(await p.task(a)));
    expect((await p.patch(a, { description: 'Autre chose' })).body).toMatchObject({ status: 'Backlog', approvedAt: null });
    expect(stored()).toBeNull();
    const audit = (await app.call('GET', `/api/audit?projectId=${p.id}`)).body;
    const events = Array.isArray(audit) ? audit : audit.events;
    expect(events[0]).toMatchObject({ action: 'task.updated', before: { approved: true }, after: { approved: false } });
    await p.approve(a);
    await p.move(a, 'In Progress');
    expect((await p.patch(a, { title: 'Trop tard' })).status).toBe(409);
    expect((await p.patch(a, { priority: 'P2' })).status).toBe(200);
  });

  it('follows dependencies: ready when done, not ready when reopened, flagged when cancelled', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    const b = await p.add('B', [a.id]);
    await p.approve(a, b);
    expect((await p.move(b, 'In Progress')).body.message).toContain('dépendances');
    expect((await p.move(b, 'Ready')).status).toBe(409);
    await p.finish(a);
    expect((await p.task(b)).status).toBe('Ready');
    await p.move(a, 'In Progress');
    expect((await p.task(b)).status).toBe('Todo');
    await p.move(a, 'Cancelled');
    expect(await p.task(b)).toMatchObject({ status: 'Todo', issues: [expect.stringContaining('annulée')] });
    await p.move(a, 'Backlog');
    expect(await p.task(a)).toMatchObject({ status: 'Backlog', approvedAt: null });
  });

  it('needs a reason to block, and evidence or an override to finish', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    expect((await p.move(a, 'In Progress')).body.message).toContain('Approuve');
    await p.approve(a);
    await p.move(a, 'In Progress');
    expect((await p.move(a, 'Done')).status).toBe(400);
    expect((await p.move(a, 'Blocked')).body.fields.reason).toBeTruthy();
    expect((await p.move(a, 'Blocked', { reason: 'Accès manquant', unblockCondition: 'Recevoir l’accès' })).body.task).toMatchObject({ blockedFrom: 'In Progress', blockedReason: 'Accès manquant' });
    expect((await p.move(a, 'Testing')).status).toBe(409);
    expect((await p.move(a, 'In Progress')).body.task).toMatchObject({ blockedReason: null, unblockCondition: null });
    expect((await p.move(a, 'Done', { evidence: 'x' })).status).toBe(409); // never reviewed or tested
    await p.move(a, 'In Review');
    expect((await p.move(a, 'Done', { override: true })).body.fields.reason).toBeTruthy();
    const done = (await p.move(a, 'Done', { override: true, reason: 'Vérifié à la main' })).body;
    expect(done.transitions[0]).toMatchObject({ from: 'In Review', to: 'Done', actor: 'owner', overridden: true, reason: 'Vérifié à la main' });
    expect(done.transitions.find((t: any) => t.to === 'Ready')).toMatchObject({ actor: 'atlas' });
    const { sql } = app.app.get(Database);
    expect(() => sql.exec('DELETE FROM task_transitions')).toThrow(/append-only/);
  });

  it('allows the same moves in the database as in the shared table', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    await p.approve(a);
    const { sql } = app.app.get(Database);
    const guard = sql.prepare("SELECT sql FROM sqlite_master WHERE name = 'tasks_transitions'").get()!.sql as string;
    const byAtlas = new Set(['Backlog>Todo', 'Todo>Ready', 'Ready>Todo', 'Ready>Backlog', 'Todo>Backlog']);
    const wrong: string[] = [];
    for (const from of TASK_STATUSES)
      for (const to of TASK_STATUSES) {
        if (from === to) continue;
        sql.exec('DROP TRIGGER tasks_transitions');
        sql.prepare('UPDATE tasks SET status = ?, blocked_from = ?, blocked_reason = ? WHERE id = ?').run(from, from === 'Blocked' ? 'Testing' : null, from === 'Blocked' ? 'r' : null, a.id);
        sql.exec(guard);
        let allowed = true;
        try {
          sql.prepare('UPDATE tasks SET status = ?, blocked_from = ?, blocked_reason = ? WHERE id = ?').run(to, to === 'Blocked' ? from : null, to === 'Blocked' ? 'r' : null, a.id);
        } catch {
          allowed = false;
        }
        const expected = ownerMoves({ status: from, blockedFrom: 'Testing' }).includes(to) || byAtlas.has(`${from}>${to}`);
        if (allowed !== expected) wrong.push(`${from}>${to}`);
      }
    expect(wrong).toEqual([]);
  });

  it('refuses every change in an archived project', async () => {
    const app = await startApp();
    const p = await project(app);
    const a = await p.add('A');
    const { version } = (await app.call('GET', `/api/projects/${p.id}`)).body;
    expect((await app.call('POST', `/api/projects/${p.id}/archive`, { version })).status).toBeLessThan(300);
    for (const r of [await p.patch(a, { title: 'Z' }), await p.move(a, 'Cancelled'), await p.approve(a), await p.post('tasks', { title: 'B' }), await p.post('plan/propose'), await p.post('milestones', { title: 'M' })]) expect(r.status).toBe(409);
    expect((await p.plan()).tasks).toHaveLength(1);
  });
});

describe('proposal', () => {
  it('needs an approved PRD, then adds tasks that wait for approval', async () => {
    const app = await startApp();
    const p = await project(app);
    expect((await p.plan()).proposalBlocker).toContain('PRD');
    expect((await p.post('plan/propose')).status).toBe(409);
    await p.approvePrd();
    const mine = await p.add('Ma tâche');
    const plan = await p.propose();
    expect(plan.run).toMatchObject({ kind: 'plan', status: 'Completed' });
    expect(plan.milestones.map((m) => [m.title, m.targetDate])).toEqual([['Version 1', null]]);
    expect(plan.epics.map((e) => e.title)).toEqual(['Socle', 'Recettes']);
    const byTitle = Object.fromEntries(plan.tasks.map((t) => [t.title, t]));
    expect(byTitle['Ma tâche']).toMatchObject({ id: mine.id, version: mine.version, runId: null });
    expect(byTitle['Afficher les recettes']).toMatchObject({ status: 'Backlog', approvedAt: null, dependsOn: [byTitle['Créer la base']!.id], agent: 'claude', agentReason: 'Travail de code courant.' });

    // Asking again adds to the same epics.
    const again = await p.propose('encore');
    expect(again.epics).toHaveLength(2);
    expect(again.tasks).toHaveLength(7);
    const kept = again.tasks.find((t) => t.runId === again.run!.id)!;
    await p.patch(kept, { priority: 'P2' });
    const last = again.tasks.filter((t) => t.runId === again.run!.id);
    const r = await p.post('plan/discard', { runId: again.run!.id });
    // The edited task stays; if it needs others from the same proposal, Atlas refuses instead of breaking it.
    if (kept.dependsOn.some((d) => last.some((t) => t.id === d))) expect(r.status).toBe(409);
    else expect(r.body.tasks).toHaveLength(5);
  });

  it('removes an untouched proposal completely', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd();
    const mine = await p.add('Ma tâche');
    const plan = await p.propose();
    const after = (await p.post('plan/discard', { runId: plan.run!.id })).body;
    expect(after.tasks.map((t: Task) => t.id)).toEqual([mine.id]);
    expect([after.epics, after.milestones]).toEqual([[], []]);
    expect((await p.post('plan/discard', { runId: plan.run!.id })).status).toBe(409);
  });

  it('never mistakes a new task for an existing one', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd();
    await p.add('Ma tâche');
    const plan = await p.propose('COLLISION');
    expect(plan.run!.status).toBe('Failed');
    expect(plan.tasks).toHaveLength(1);
  });

  it('refuses to plan from an incomplete document', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd('# PRD\n\n' + 'Une exigence. '.repeat(13_000));
    const plan = await p.propose();
    expect(plan.run).toMatchObject({ status: 'Failed', error: expect.stringContaining('serait incomplet') });
    expect(plan.tasks).toEqual([]);
  });

  it('keeps an approval when the form sends back unchanged criteria', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd();
    const t = (await p.propose('LIGNES')).tasks[0]!;
    expect(t.acceptanceCriteria).toEqual(['Une ligne et sa suite']);
    await p.approve(t);
    expect((await p.patch(t, { priority: 'P2', acceptanceCriteria: t.acceptanceCriteria.join('\n').split('\n') })).body.status).toBe('Ready');
  });

  it.each([
    ['CYCLE', 'tournent en rond'],
    ['INCONNUE', 'T-99'],
  ])('refuses an invalid plan as a whole: %s', async (word, why) => {
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd();
    const plan = await p.propose(word);
    expect(plan.run).toMatchObject({ status: 'Failed', error: expect.stringContaining(why) });
    expect([plan.tasks, plan.epics, plan.milestones]).toEqual([[], [], []]);
  });
});

it('keeps chat and document runs when the runs table is rebuilt', () => {
  const dir = tempDir();
  const old = path.join(dir, 'm');
  mkdirSync(old);
  const source = path.resolve(import.meta.dirname, '../src/migrations');
  for (const f of ['0001_foundation.sql', '0002_discovery.sql']) cpSync(path.join(source, f), path.join(old, f));
  const file = path.join(dir, 'a.sqlite');
  const before = new Database(file, old);
  const columns = (table: string) => before.sql.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number; dflt_value: string | null; pk: number }[];
  const insert = (table: string, values: Record<string, string | number>) => {
    // Fills required columns the test does not care about.
    const row: Record<string, string | number> = {};
    for (const c of columns(table)) if (c.notnull && c.dflt_value === null && !(c.pk && c.type === 'INTEGER')) row[c.name] = c.type === 'INTEGER' ? 1 : 'x';
    Object.assign(row, values);
    before.sql.prepare(`INSERT INTO ${table} (${Object.keys(row).map((k) => `"${k}"`)}) VALUES (${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
  };
  insert('projects', { id: 'p', name: 'P', status: 'Idea' });
  insert('conversations', { id: 'c', project_id: 'p' });
  insert('messages', { id: 1, conversation_id: 'c', role: 'owner', content: 'bonjour' });
  insert('runs', { id: 'r1', project_id: 'p', kind: 'chat', conversation_id: 'c', message_id: 1, status: 'Completed' });
  insert('runs', { id: 'gone', project_id: 'p', kind: 'document', document_type: 'prd', base_version: 0, status: 'Failed' });
  before.sql.exec("DELETE FROM runs WHERE id = 'gone'");
  insert('runs', { id: 'r2', project_id: 'p', kind: 'document', document_type: 'prd', base_version: 0, status: 'Failed' });
  insert('messages', { id: 2, conversation_id: 'c', role: 'atlas', content: 'réponse', run_id: 'r1' });
  before.sql.close();

  const after = new Database(file);
  onTestFinished(() => after.onApplicationShutdown());
  expect(after.sql.prepare('SELECT id FROM runs ORDER BY rowid').all().map((r) => r.id)).toEqual(['r1', 'r2']);
  expect(after.sql.prepare('SELECT run_id FROM messages WHERE id = 2').get()!.run_id).toBe('r1');
  expect(after.sql.prepare('PRAGMA foreign_keys').get()!.foreign_keys).toBe(1);
  expect(after.sql.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(() => after.sql.exec("DELETE FROM runs WHERE id = 'r1'")).toThrow(/FOREIGN KEY/);
  expect(after.sql.prepare("SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH 'bonjour'").get()!.n).toBe(1);
});

describe('from the chat', () => {
  it('rewrites a proposal only once the new one is ready', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd();
    const first = await p.propose();
    const kept = await p.patch(first.tasks[0]!, { title: 'Reformulée' });
    expect(kept.status).toBe(200);
    // The task the owner touched depends on nothing that goes away, or the request is refused.
    const old = first.run!.id;
    const redo = (instructions: string, replaceRunId = old) => p.post('plan/propose', { instructions, replaceRunId });
    const dependent = kept.body.dependsOn.length > 0;
    if (dependent) expect((await redo('x')).status).toBe(409);
    await p.patch(kept.body, { dependsOn: [] });
    const done = async () => (await app.until(`/api/projects/${p.id}/plan`, (x) => !['Queued', 'Running'].includes(x.run.status))) as Plan;

    expect((await redo('CRASH')).status).toBe(201);
    const failed = await done();
    expect(failed.run).toMatchObject({ status: 'Failed', replacesRunId: old });
    expect(failed.tasks).toHaveLength(first.tasks.length);

    expect((await redo('PAUSE Plus court')).status).toBe(201);
    const pending = failed.tasks.find((t) => t.runId === old && t.version === 1)!;
    expect((await p.approve(pending)).status).toBe(409);
    const next = await done();
    expect(next.run!.status, next.run!.error ?? '').toBe('Completed');
    expect(next.tasks.map((t) => t.title).sort()).toEqual(['Afficher les recettes (revu)', 'Choisir l’hébergement (revu)', 'Créer la base (revu)', 'Reformulée']);
    expect(next.epics.map((e) => e.title).sort()).toEqual(['Recettes', 'Socle']);
    expect((await redo('encore')).status).toBe(409); // nothing left of the old one
  });

  it('finishes the owner’s task with the answer, frees what waited and passes the answer on', async () => {
    const log = path.join(tempDir(), 'calls.jsonl');
    vi.stubEnv('FAKE_LOG', log);
    const app = await startApp();
    const p = await project(app);
    await p.approvePrd();
    const [mine, code] = [await p.add('Choisir le lieu', [], { agent: 'owner' }), await p.add('Autre', [], { agent: 'claude' })];
    const after = await p.add('Afficher la carte', [mine.id], { agent: 'claude' });
    const answer = async (t: Task, text: string) => app.call('POST', `/api/tasks/${t.id}/answer`, { version: (await p.task(t)).version, answer: text });
    expect((await answer(mine, 'Rabat')).status).toBe(409); // not approved yet
    await p.approve(mine, code, after);
    expect((await answer(mine, ' ')).status).toBe(400);
    expect((await answer(code, 'fait')).status).toBe(409); // an agent's task
    const done = await answer(mine, 'Place Mohammed V, Rabat');
    expect(done.status).toBe(200);
    expect(done.body.task.status).toBe('Done');
    expect(done.body.transitions[0]).toMatchObject({ from: 'In Review', to: 'Done', actor: 'owner', evidence: 'Place Mohammed V, Rabat' });
    expect((await p.task(after)).status).toBe('Ready');
    expect((await answer(mine, 'encore')).status).toBe(409);
    await p.propose();
    expect(readFileSync(log, 'utf8')).toContain('<reponses_du_proprietaire>\\n- T-1 Choisir le lieu : Place Mohammed V, Rabat');
  });
});
