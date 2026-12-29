import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Execution } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { at, clean, later, lines, PASS, plan, TWO } from './conflicts.js';
import { startApp, tempDir } from './helpers.js';
import { git } from './runtime.js';

describe('the owner stays in charge', () => {
  it('stops a solving agent without losing anything, then takes it over by hand', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, TWO('TRAINE'));
    await p.start();
    const t = await later(app, p);
    const { executions: [e] } = await app.until(`/api/executions?taskId=${t.id}`, (b) => b.executions[0]?.conflict && b.executions[0].status === 'Running');
    expect((await p.state()).conflicts[0]).toMatchObject({ solving: true });
    await app.call('POST', `/api/executions/${e.id}/cancel`);
    await p.told('tu as arrêté la réunion');
    const copy = (await p.review(t)).workspace!.path;
    expect(clean(copy)).toEqual(['', false]);
    expect(existsSync(path.join(copy, 'partiel.txt'))).toBe(false);
    expect((await p.solve(t, { mine: true })).body.message).toContain('ne contient pas encore l’autre travail');
    try { execFileSync('git', ['merge', (await p.state()).branch!], { cwd: copy, stdio: 'ignore' }); } catch { /* the conflict */ }
    expect((await p.solve(t, { mine: true })).body.message).toContain('Des marques de conflit restent dans : commun.txt');
    // An agent never starts over the owner's half-done work.
    expect((await p.solve(t)).body.message).toContain('modifications non enregistrées');
    writeFileSync(path.join(copy, 'commun.txt'), 'à la main\n');
    const mine = await p.solve(t, { mine: true });
    expect(mine.body, JSON.stringify(mine.body)).toMatchObject({ conflict: true, status: 'Completed', automatic: false });
    await p.told('le conflit est réglé');
    expect(await p.file()).toBe('à la main');
    expect((await p.review(t)).solution).toMatchObject({ byOwner: true });
  });

  it('puts the copy back after a restart and starts again', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await plan(app, PASS, TWO('TRAINE'));
    await p.start();
    const t = await later(app, p);
    await app.until(`/api/executions?taskId=${t.id}`, (b) => b.executions[0]?.conflict && b.executions[0].status === 'Running');
    await app.close();
    const next = await startApp(file);
    const q = at(next, p.id, p.repo);
    const { executions } = await next.until(`/api/executions?taskId=${t.id}`, (b) => b.executions.length === 3 && b.executions[0].status === 'Running');
    expect(executions.map((e: Execution) => [e.conflict, e.status])).toEqual([[true, 'Running'], [true, 'Interrupted'], [false, 'Completed']]);
    await next.call('POST', `/api/executions/${executions[0].id}/cancel`);
    await q.told('tu as arrêté la réunion');
    const { workspace } = (await next.call('GET', `/api/tasks/${t.id}/review`)).body;
    expect(clean(workspace.path)).toEqual(['', false]);
  });

  it('takes out a solution built on refused work', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, TWO('x'));
    await p.start();
    await p.told('le conflit est réglé');
    const { work } = await p.state();
    const [first, second] = work.map((w) => p.ids[w.taskNumber - 1]!);
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: true });
    await p.decide(first!, 'Rejected', { feedback: 'Autre idée' });
    expect((await p.told('est refusée')).content).toContain('construite dessus');
    const s = await p.state();
    expect(s.work.find((w) => w.taskId === second!.id)!.problem).toContain('que tu as refusé');
    expect(s.conflicts).toEqual([]);
    await expect(p.file()).rejects.toThrow();
  });

  it('waits for the owner in a project without checks, and asks again for work already accepted', async () => {
    const app = await startApp();
    const p = await plan(app, {}, TWO('x'));
    await p.start();
    for (const t of p.ids) await app.until(`/api/tasks/${t.id}`, (b) => b.task.status === 'In Review');
    for (const t of p.ids) expect((await p.approve(t)).status).toBe(200);
    expect((await p.told('est prête, mais contredit')).content).toContain('Tu l’avais acceptée');
    await p.told('ne contredit plus les autres travaux');
    const s = await p.state();
    const t = p.ids.find((x) => s.work.some((w) => w.taskId === x.id && w.problem))!;
    expect((await p.task(t)).status).toBe('In Review');
    expect(lines(await p.file())).toBe(1);
    await p.approve(t);
    await app.until(`/api/projects/${p.id}/autopilot`, (x) => x.work.every((w: { problem: string | null }) => !w.problem));
    expect(lines(await p.file())).toBe(2);
  });

  it('solves on request when the owner leads, even if the copy was removed', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'COMMUN un' }], false);
    await p.start();
    const [t] = p.ids;
    await p.run(t!);
    expect((await p.solve(t!)).body.message).toContain('ne contredit plus rien');
    writeFileSync(path.join(p.repo, 'commun.txt'), 'à moi\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-qm', 'moi');
    const before = await p.review(t!);
    expect(before.conflict).toMatchObject({ owner: true, others: [], files: ['commun.txt'], solving: false });
    await app.call('POST', `/api/workspaces/${before.workspace!.id}/remove`);
    await new Promise((r) => setTimeout(r, 500));
    expect(await p.executions(t!)).toHaveLength(1);
    expect((await p.solve(t!)).status).toBe(200);
    await p.told('ne contredit plus ta branche');
    const after = await p.review(t!);
    expect([after.conflict, after.branch, after.checks[0]!.run!.status, after.solution!.files[0]!.kept]).toEqual([null, before.branch, 'Passed', 'both']);
    expect(git(p.repo, 'show', 'HEAD:commun.txt')).toBe('à moi');
  });
});

describe('the owner’s own commits', () => {
  it('keeps the rest of the plan going when they contradict one task', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'COMMUN un' }, { title: 'Autre' }]);
    await p.start();
    await p.told('**T-1 COMMUN un** est terminée et vérifiée');
    await p.told('**T-2 Autre** est terminée et vérifiée');
    writeFileSync(path.join(p.repo, 'commun.txt'), 'à moi\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-qm', 'moi');
    const main = git(p.repo, 'rev-parse', 'main');
    const extra = (await app.call('POST', `/api/projects/${p.id}/tasks`, { title: 'Plus tard', agent: 'claude', acceptanceCriteria: ['ok'] })).body;
    await app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: [{ id: extra.id, version: extra.version }] });
    expect((await p.told('est prête, mais contredit')).content).toContain('tes propres commits');
    await p.told('le conflit est réglé');
    await p.told('**T-3 Plus tard** est terminée et vérifiée');
    expect(await p.file()).toContain('à moi');
    expect(lines(await p.file())).toBe(2);
    expect([git(p.repo, 'rev-parse', 'main'), git(p.repo, 'status', '--porcelain'), (await p.state()).problems]).toEqual([main, '', []]);
  });

  it('handles a file that one side removed', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'COMMUN un' }]);
    writeFileSync(path.join(p.repo, 'commun.txt'), 'avant\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-qm', 'avant');
    await p.start();
    await p.told('est terminée et vérifiée');
    rmSync(path.join(p.repo, 'commun.txt'));
    git(p.repo, 'add', '-A');
    git(p.repo, 'commit', '-qm', 'retiré');
    const extra = (await app.call('POST', `/api/projects/${p.id}/tasks`, { title: 'Plus tard', agent: 'claude', acceptanceCriteria: ['ok'] })).body;
    await app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: [{ id: extra.id, version: extra.version }] });
    await p.told('le conflit est réglé');
    expect((await p.review(p.ids[0]!)).solution!.files).toEqual([{ path: 'commun.txt', kind: 'deleted-theirs', kept: 'ours' }]);
  });
});

it('never puts work from a refused copy into the next one', async () => {
  const file = path.join(tempDir(), 'atlas.sqlite');
  const app = await startApp(file);
  const p = await plan(app, PASS, TWO('MARQUES'));
  await p.start();
  await p.told('je n’ai pas réussi à la réunir');
  const t = await later(app, p);
  const old = (await p.review(t)).commit!;
  // As if Windows could not stop the agent: its merge was never put back.
  const sql = new DatabaseSync(file);
  expect(sql.prepare('UPDATE conflicts SET settled_at = NULL WHERE task_id = ?').run(t.id).changes).toBe(2);
  sql.close();
  await p.decide(t, 'Rejected', { feedback: 'Repars de zéro' });
  await app.until(`/api/tasks/${t.id}/review`, (r) => r.attempts.length === 4 && r.task.status === 'In Review' && r.commit);
  const now = (await p.review(t)).commit!;
  expect(now).not.toBe(old);
  expect(git(p.repo, 'rev-list', now).split('\n')).not.toContain(old);
});

it('finds the files again for a conflict kept by an older Atlas', async () => {
  const file = path.join(tempDir(), 'atlas.sqlite');
  const app = await startApp(file);
  const p = await plan(app, PASS, TWO('MARQUES'));
  await p.start();
  await p.told('je n’ai pas réussi à la réunir');
  await app.close();
  // The row as the update leaves it.
  const sql = new DatabaseSync(file);
  expect(sql.prepare(`UPDATE combined_work SET conflict = '{"files":[],"others":[],"owner":false}' WHERE problem IS NOT NULL AND removed_at IS NULL`).run().changes).toBe(1);
  sql.close();
  const next = await startApp(file);
  const s = await next.until(`/api/projects/${p.id}/autopilot`, (x) => x.conflicts[0]?.files.length === 1);
  expect(s.conflicts[0]).toMatchObject({ files: ['commun.txt'], others: [1], result: 'failed' });
});

it('solves an accepted conflict kept by an older Atlas, while the owner is merging the same work by hand', async () => {
  const file = path.join(tempDir(), 'atlas.sqlite');
  const app = await startApp(file);
  const p = await plan(app, {}, TWO('x'));
  await p.start();
  for (const t of p.ids) await app.until(`/api/tasks/${t.id}`, (b) => b.task.status === 'In Review');
  const pause = (a: typeof app, paused: boolean) => a.call('POST', '/api/runtime/pause', { projectId: p.id, paused });
  expect((await pause(app, true)).status).toBe(200);
  for (const t of p.ids) expect((await p.approve(t)).status).toBe(200);
  const t = await later(app, p);
  expect(await p.executions(t)).toHaveLength(1);
  const branch = git((await p.review(t)).workspace!.path, 'branch', '--show-current');
  await app.close();
  const sql = new DatabaseSync(file);
  expect(sql.prepare(`UPDATE combined_work SET conflict = '{"files":[],"others":[],"owner":false}' WHERE problem IS NOT NULL AND removed_at IS NULL`).run().changes).toBe(1);
  sql.close();
  // The owner merged the rest, then started on this one, and has not committed yet.
  git(p.repo, 'merge', '-q', 'atlas/ensemble');
  expect(() => git(p.repo, 'merge', '-q', branch)).toThrow();
  writeFileSync(path.join(p.repo, 'commun.txt'), 'réglé à la main\n');
  const mine = () => [git(p.repo, 'status', '--porcelain'), git(p.repo, 'rev-parse', 'HEAD', 'MERGE_HEAD'), readFileSync(path.join(p.repo, 'commun.txt'), 'utf8')];
  const before = mine();

  const next = await startApp(file);
  const q = at(next, p.id, p.repo);
  expect((await next.until(`/api/projects/${p.id}/autopilot`, (x) => x.conflicts[0]?.files.length)).conflicts[0].files).toEqual(['commun.txt']);
  await pause(next, false);
  await q.told('ne contredit plus les autres travaux');
  expect((await q.executions(t)).map((e) => [e.conflict, e.status])).toEqual([[true, 'Completed'], [false, 'Completed']]);
  expect((await next.call('GET', `/api/tasks/${t.id}`)).body.task.status).toBe('In Review');
  expect(lines(await q.file())).toBe(1);
  expect(mine()).toEqual(before);
  const r = (await next.call('GET', `/api/tasks/${t.id}/review`)).body;
  expect((await next.call('POST', `/api/tasks/${t.id}/review`, { version: r.task.version, commit: r.commit, result: 'Approved', criteria: [{ verdict: 'met' }] })).status).toBe(200);
  await next.until(`/api/projects/${p.id}/autopilot`, (x) => x.work.every((w: { problem: string | null }) => !w.problem));
  expect(lines(await q.file())).toBe(2);
  expect(mine()).toEqual(before);
});

it('does not take the name of a tool for a file', async () => {
  const app = await startApp();
  const p = await plan(app, PASS, [{ title: 'PAUSE un', description: 'Page en Next.js, voir README.md' }, { title: 'PAUSE deux', description: 'Menu en Next.js' }, { title: 'Trois', description: 'Compléter readme.md' }]);
  await p.start();
  expect((await p.told('attend la fin de T-1')).content).toContain('**T-3 Trois** attend la fin de T-1 : les deux parlent de readme.md');
  await p.told('**T-3 Trois** est terminée et vérifiée');
  const [a, b] = await Promise.all(p.ids.map(async (t) => (await p.executions(t))[0]!));
  expect(b!.startedAt! < a!.endedAt!).toBe(true);
});

it('does not start together two tasks that name the same file', async () => {
  const app = await startApp();
  const p = await plan(app, PASS, [{ title: 'PAUSE un', description: 'Modifier src/page.ts' }, { title: 'Deux', description: 'Corriger src/page.ts et autre.ts' }, { title: 'Trois', description: 'Écrire guide.md' }]);
  await p.start();
  expect((await p.told('attend la fin de T-1')).content).toContain('src/page.ts');
  await p.told('**T-2 Deux** est terminée et vérifiée');
  const [a, b, c] = await Promise.all(p.ids.map(async (t) => (await p.executions(t))[0]!));
  expect(b!.startedAt! > a!.endedAt!).toBe(true);
  expect(c!.startedAt! < a!.endedAt!).toBe(true);
});
