import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AutopilotState, Execution, Message, Task } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

const PASS = { checks: [{ name: 'Tests', command: 'exit 0' }] };

/** A project whose plan is approved in one go, with Atlas in charge. */
async function plan(app: Awaited<ReturnType<typeof startApp>>, extra: object, tasks: { title: string; after?: number[]; agent?: string }[], repo?: string) {
  const p = await setup(app, extra, repo);
  const ids: Task[] = [];
  for (const { title, after = [], agent = 'claude' } of tasks) ids.push((await app.call('POST', `/api/projects/${p.id}/tasks`, { title, agent, acceptanceCriteria: ['ok'], dependsOn: after.map((i) => ids[i]!.id) })).body);
  const start = async () => expect((await app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: ids.map(({ id, version }) => ({ id, version })), start: true })).status).toBe(200);
  const state = async (): Promise<AutopilotState> => (await app.call('GET', `/api/projects/${p.id}/autopilot`)).body;
  const executions = async (t: Task): Promise<Execution[]> => (await app.call('GET', `/api/executions?taskId=${t.id}`)).body.executions;
  const settled = (i: number, ok: (t: Task) => boolean) => app.until(`/api/tasks/${ids[i]!.id}`, (b) => ok(b.task));
  const chat = async (): Promise<Message[]> => {
    const [c] = (await app.call('GET', `/api/projects/${p.id}/conversations`)).body;
    return c ? (await app.call('GET', `/api/conversations/${c.id}`)).body.messages : [];
  };
  /** Waits for the message that talks about a task. */
  const told = async (text: string): Promise<Message> => {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const found = (await chat()).find((m) => m.content.includes(text));
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`Never said « ${text} »: ${JSON.stringify([await chat(), await state()]).slice(0, 1500)}`);
      await new Promise((r) => setTimeout(r, 60));
    }
  };
  const inBranch = async (file: string) => {
    try {
      return !!git(p.repo, 'rev-parse', '--verify', `${(await state()).branch}:${file}`);
    } catch {
      return false;
    }
  };
  return { ...p, ids, start, state, executions, settled, chat, told, inBranch };
}

describe('a plan that runs by itself', () => {
  it('starts, checks and combines each task, then the next one continues from it; nothing is accepted', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'Base' }, { title: 'Suite', after: [0] }, { title: 'Fin', after: [1] }]);
    const main = git(p.repo, 'rev-parse', 'main');
    await p.start();
    await p.told('**T-3 Fin** est terminée et vérifiée');
    for (const t of p.ids) expect((await p.task(t)).status).toBe('In Review');
    const last = (await p.executions(p.ids[2]!))[0]!;
    const { workspacePath } = (await app.call('GET', `/api/executions/${last.id}`)).body;
    for (const n of [1, 2, 3]) expect(readFileSync(path.join(workspacePath, `fait-${n}.txt`), 'utf8')).toBeTruthy();
    expect(git(p.repo, 'rev-parse', 'main')).toBe(main);
    expect(git(p.repo, 'status', '--porcelain')).toBe('');
    expect((await p.state()).work.map((w) => [w.taskNumber, w.problem])).toEqual([[1, null], [2, null], [3, null]]);
    const said = await p.chat();
    expect(said).toHaveLength(3);
    expect(said[0]!.content).toMatch(/1 fichier modifié par Claude Code[\s\S]*non vérifié :\n\n> Fait\./);
    expect(said[0]).toMatchObject({ role: 'atlas', run: null });
    // Accepting changes nothing in what was combined, and starts nothing again.
    expect((await p.approve(p.ids[0]!)).status).toBe(200);
    expect((await p.task(p.ids[1]!)).status).toBe('In Review');
    expect(await p.executions(p.ids[0]!)).toHaveLength(1);
  });

  it('starts nothing for a plan approved without it, or in pause', async () => {
    const app = await startApp();
    const off = await setup(app, PASS);
    const t = await off.add('Seule');
    const p = await plan(app, PASS, [{ title: 'Base' }]);
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: true });
    await p.start();
    await new Promise((r) => setTimeout(r, 1500));
    expect((await off.task(t)).attempts).toBe(0);
    expect((await p.task(p.ids[0]!)).attempts).toBe(0);
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: false });
    await p.told('est terminée et vérifiée');
    expect((await app.call('POST', `/api/projects/${off.id}/autopilot`, { on: true })).body.on).toBe(true);
    await off.ended({ id: (await app.until(`/api/executions?taskId=${t.id}`, (b) => b.executions.length)).executions[0].id });
  });

  it('gives a failed check back once, then asks', async () => {
    const app = await startApp();
    const p = await plan(app, { checks: [{ name: 'Tests', command: 'if not exist ok.txt exit 1' }] }, [{ title: 'CORRIGE' }, { title: 'Jamais' }, { title: 'Après', after: [1] }]);
    await p.start();
    await p.told('**T-1 CORRIGE** a échoué à la vérification « Tests »');
    await p.told('**T-1 CORRIGE** est terminée et vérifiée');
    await p.told('**T-2 Jamais** a encore échoué');
    expect((await p.executions(p.ids[0]!)).map((e) => [e.attempt, e.automatic])).toEqual([[2, true], [1, false]]);
    expect(await p.executions(p.ids[1]!)).toHaveLength(2);
    expect((await p.task(p.ids[1]!)).status).toBe('In Review');
    expect((await p.task(p.ids[2]!)).status).toBe('Todo');
    expect((await p.state()).work.map((w) => w.taskNumber)).toEqual([1]);
    // The owner accepts anyway: it is combined, and the next one starts.
    expect((await p.approve(p.ids[1]!, { overrideReason: 'Vu' })).status).toBe(200);
    // It continues from the combined work, so it has what T-1 fixed.
    await p.told('**T-3 Après** est terminée et vérifiée');
    expect(await p.inBranch('fait-2.txt')).toBe(true);
  });

  it('waits for the owner after each task when there is no check', async () => {
    const app = await startApp();
    const p = await plan(app, {}, [{ title: 'Base' }, { title: 'Suite', after: [0] }]);
    await p.start();
    await p.told('n’a aucune vérification');
    expect((await p.task(p.ids[1]!)).status).toBe('Todo');
    await p.approve(p.ids[0]!);
    await p.settled(1, (t) => t.status === 'In Review');
  });

  it('goes on by itself after the owner’s corrections', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'Base' }]);
    await p.start();
    await p.told('est terminée et vérifiée');
    await p.decide(p.ids[0]!, 'Changes Requested', { feedback: 'Plus grand' });
    await p.settled(0, (t) => t.attempts === 2 && t.status === 'In Review');
    const [second] = await p.executions(p.ids[0]!);
    await app.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.length === 1);
    expect(second!.automatic).toBe(false);
  });

  it('takes over a project already under way, and says what it waits for', async () => {
    const app = await startApp();
    const p = await plan(app, {}, [{ title: 'Choisir', agent: 'owner' }, { title: 'Fait avant' }, { title: 'Suite', after: [1] }, { title: 'Avec Codex', after: [0, 2], agent: 'codex' }]);
    await app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: p.ids.map(({ id, version }) => ({ id, version })) });
    await p.run(p.ids[1]!);
    expect(await p.chat()).toEqual([]);
    expect((await app.call('POST', `/api/projects/${p.id}/autopilot`, { on: true })).status).toBeLessThan(300);
    expect((await p.told('**T-2 Fait avant** est terminée')).content).toContain('les tâches suivantes attendent que tu acceptes ce travail');
    expect(await p.executions(p.ids[2]!)).toEqual([]);
    await p.approve(p.ids[1]!);
    await p.told('**T-3 Suite** est terminée');
    await p.approve(p.ids[2]!);
    // The last one also needs the owner's own task.
    await new Promise((r) => setTimeout(r, 1500));
    expect(await p.executions(p.ids[3]!)).toEqual([]);
    const choose = await p.task(p.ids[0]!);
    expect(choose.status).toBe('Ready');
    expect((await app.call('POST', `/api/tasks/${choose.id}/answer`, { version: choose.version, answer: 'Oui' })).status).toBe(200);
    await p.told('**T-4 Avec Codex** est terminée');
  });

  it('says that a session was stopped for safety, and lets the owner launch it again', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'OUTIL' }]);
    await p.start();
    expect((await p.told('n’a pas abouti')).content).toMatch(/outils qu’Atlas n’a pas autorisés \(.+\)[\s\S]*tu peux relancer/);
    expect((await p.task(p.ids[0]!)).status).toBe('Blocked');
    await p.run(p.ids[0]!);
    expect(await p.executions(p.ids[0]!)).toHaveLength(2);
  });

  it('tries again as soon as the owner has settled what was in the way', async () => {
    const app = await startApp();
    const p = await plan(app, { ...PASS, repositoryPath: null }, [{ title: 'Base' }]);
    await p.start();
    const s = await app.until(`/api/projects/${p.id}/autopilot`, (x) => x.problems.length > 0);
    expect(s.problems[0]).toMatchObject({ taskId: null, reason: expect.stringContaining('dépôt Git') });
    const { version } = (await app.call('GET', `/api/projects/${p.id}`)).body;
    const at = Date.now();
    await app.call('PATCH', `/api/projects/${p.id}`, { version, repositoryPath: p.repo });
    await p.settled(0, (t) => t.attempts > 0);
    expect(Date.now() - at).toBeLessThan(20_000);
    expect((await p.state()).problems).toEqual([]);
    await p.told('est terminée et vérifiée');
  });

  it('does not start again what the owner stopped', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'LENT' }]);
    await p.start();
    const { executions: [e] } = await app.until(`/api/executions?taskId=${p.ids[0]!.id}`, (b) => b.executions[0]?.status === 'Running');
    await app.call('POST', `/api/executions/${e.id}/cancel`);
    await p.ended(e);
    await new Promise((r) => setTimeout(r, 1500));
    expect(await p.executions(p.ids[0]!)).toHaveLength(1);
    expect((await p.task(p.ids[0]!)).status).toBe('Ready');
  });
});

describe('the combined branch', () => {
  it('takes refused work out, with what was built on it, and says so', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'Base' }, { title: 'Suite', after: [0] }, { title: 'À part' }]);
    await p.start();
    for (const t of ['T-1 Base', 'T-2 Suite', 'T-3 À part']) await p.told(`**${t}** est terminée et vérifiée`);
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: true });
    expect((await p.decide(p.ids[0]!, 'Rejected', { feedback: 'Autre idée' })).status).toBe(200);
    expect((await p.told('est refusée')).content).toMatch(/T-1 Base[\s\S]*construite dessus : T-2\./);
    expect([await p.inBranch('fait-1.txt'), await p.inBranch('fait-2.txt'), await p.inBranch('fait-3.txt')]).toEqual([false, false, true]);
    expect((await p.state()).work.find((w) => w.taskNumber === 2)!.problem).toContain('construit sur T-1');
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: false });
    await p.settled(0, (t) => t.attempts === 2 && t.status === 'In Review');
    await app.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.some((w: { taskNumber: number; problem: string | null }) => w.taskNumber === 1 && !w.problem));
    // The old T-2 still holds the refused work: accepting it does not bring that back.
    await p.approve(p.ids[1]!);
    await p.told('**T-2 Suite** est acceptée, mais');
    expect(await p.inBranch('fait-2.txt')).toBe(false);
    expect(git(p.repo, 'log', '--format=%s', 'main')).toBe('init');
  });

  it('says which files two tasks disagree on when no agent could join them, and combines the redone one', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'COMMUN MARQUES un' }, { title: 'COMMUN MARQUES deux' }, { title: 'Suite', after: [0, 1] }]);
    await p.start();
    const { content } = await p.told('je n’ai pas réussi à la réunir');
    expect(content).toContain('commun.txt');
    expect((await p.task(p.ids[2]!)).status).toBe('Todo');
    const { work } = await p.state();
    const apart = p.ids[work.find((w) => w.problem)!.taskNumber - 1]!;
    await p.decide(apart, 'Rejected', { feedback: 'Repars du travail réuni' });
    await p.settled(2, (t) => t.status === 'In Review');
    expect((await p.state()).work.every((w) => !w.problem)).toBe(true);
  });

  it('follows the owner’s own commits, and leaves alone a branch that someone else moved or opened', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'Base' }, { title: 'À moi', after: [0], agent: 'owner' }, { title: 'Suite', after: [1] }]);
    await p.start();
    await p.told('est terminée et vérifiée');
    writeFileSync(path.join(p.repo, 'moi.txt'), 'x\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-qm', 'moi');
    // Someone adds a commit to Atlas's branch: it stays there, and Atlas goes on in a new one.
    const foreign = git(p.repo, 'commit-tree', '-p', 'atlas/ensemble', '-m', 'étranger', 'atlas/ensemble^{tree}');
    git(p.repo, 'update-ref', 'refs/heads/atlas/ensemble', foreign);
    const mine = await p.task(p.ids[1]!);
    expect((await app.call('POST', `/api/tasks/${mine.id}/answer`, { version: mine.version, answer: 'Oui' })).status).toBe(200);
    await p.told('**T-3 Suite** est terminée et vérifiée');
    expect((await p.state()).branch).toBe('atlas/ensemble-2');
    expect(git(p.repo, 'rev-parse', 'atlas/ensemble')).toBe(foreign);
    expect([await p.inBranch('moi.txt'), await p.inBranch('fait-1.txt'), await p.inBranch('fait-3.txt')]).toEqual([true, true, true]);
    // Opened in the owner's folder: Atlas must not change it under their feet.
    git(p.repo, 'switch', '-q', 'atlas/ensemble-2');
    const before = git(p.repo, 'rev-parse', 'HEAD');
    await p.decide(p.ids[2]!, 'Changes Requested', { feedback: 'Encore' });
    const s = await app.until(`/api/projects/${p.id}/autopilot`, (x) => x.problems.length > 0);
    expect(s.problems[0].reason).toContain('est ouverte dans');
    expect([git(p.repo, 'rev-parse', 'HEAD'), git(p.repo, 'status', '--porcelain')]).toEqual([before, '']);
  });

  it('takes up the plan where it was after a restart, without saying things twice', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await plan(app, PASS, [{ title: 'Base' }, { title: 'Suite', after: [0] }]);
    await app.call('POST', '/api/runtime/pause', { projectId: null, paused: true });
    await p.start();
    await app.close();
    const next = await startApp(file);
    await next.call('POST', '/api/runtime/pause', { projectId: null, paused: false });
    await next.until(`/api/tasks/${p.ids[1]!.id}`, (b) => b.task.status === 'In Review');
    await next.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.length === 2);
    await next.close();
    const third = await startApp(file);
    await new Promise((r) => setTimeout(r, 1000));
    const [c] = (await third.call('GET', `/api/projects/${p.id}/conversations`)).body;
    expect((await third.call('GET', `/api/conversations/${c.id}`)).body.messages).toHaveLength(2);
    vi.unstubAllEnvs();
  });
});
