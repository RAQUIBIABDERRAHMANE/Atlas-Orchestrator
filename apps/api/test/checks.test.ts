import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ReviewState } from '@atlas/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Checks } from '../src/checks.js';
import { isAlive } from '../src/processes.js';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

const node = (code: string) => `node -e "${code}"`;
const check = (name: string, code: string, more: object = {}) => ({ name, command: node(code), ...more });
const statuses = (s: ReviewState) => s.checks.map((c) => c.run?.status ?? null);
const SLOW = "require('fs').writeFileSync(require('path').join(require('os').tmpdir(),'PIDS'),String(process.pid));setTimeout(()=>{},60000)";

describe('project checks', () => {
  it('runs the real command, quotes included, and ties the result to the commit', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [check('Tests', "console.log('un  deux');process.exit(0)"), check('Types', "console.error('cassé token=abcdef123456');process.exit(4)"), check('Libre', "console.log(process.cwd())", { isolated: false })] });
    const t = await p.add('A');
    expect((await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: 'a'.repeat(40) })).status).toBe(409); // no copy yet
    await p.run(t);
    expect((await p.review(t)).exceptions).toHaveLength(3);
    const s = await p.verify(t);
    expect(statuses(s)).toEqual(['Passed', 'Failed', 'Passed']);
    expect(s.checks[0]!.run).toMatchObject({ exitCode: 0, output: 'un  deux', commit: s.commit, isolated: true });
    expect(s.checks[1]!.run).toMatchObject({ exitCode: 4, error: 'Terminée avec le code 4.', output: 'cassé token=[masqué]' });
    expect(s.checks[2]!.run!.output.toLowerCase()).toBe(s.workspace!.path.toLowerCase());
    expect(s.exceptions).toEqual(['La vérification « Types » a échoué.']);
    // Another commit, or another command under the same name, needs a new run.
    writeFileSync(path.join(s.workspace!.path, 'x.txt'), 'x');
    git(s.workspace!.path, 'add', '.');
    git(s.workspace!.path, 'commit', '-qm', 'main');
    expect(statuses(await p.review(t))).toEqual([null, null, null]);
    expect((await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: s.commit })).body.message).toMatch(/changé depuis/);
    const audit = (await app.call('GET', '/api/audit?limit=100')).body.events.map((e: { action: string }) => e.action);
    expect(audit.filter((a: string) => a === 'check.ended')).toHaveLength(3);
  });

  it('reports what a check wrote, and does not go on with other files than the commit', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [check('Sale', "require('fs').writeFileSync('trace.txt','x')"), check('Suite', 'process.exit(0)')] });
    const t = await p.add('A');
    await p.run(t);
    const s = await p.verify(t);
    expect(statuses(s)).toEqual(['Passed', 'Not Run']);
    expect(s.checks[0]!.run!.notices[0]).toMatch(/a modifié la copie de travail : trace\.txt/);
    expect(s.uncommitted).toEqual([{ change: 'A', path: 'trace.txt' }]);
    expect((await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: s.commit })).status).toBe(409);
    const clean = (files: string[]) => app.call('POST', `/api/workspaces/${s.workspace!.id}/clean`, { files });
    expect((await clean(['autre.txt'])).status).toBe(409);
    expect((await clean(['trace.txt'])).status).toBe(200);
    expect(existsSync(path.join(s.workspace!.path, 'trace.txt'))).toBe(false);
    expect(await p.review(t)).toMatchObject({ uncommitted: [], commit: s.commit });
  });

  it('never runs without isolation unless the owner chose so', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [check('Isolée', "require('fs').writeFileSync('a.txt','x')"), check('Libre', 'process.exit(0)', { isolated: false })] });
    const t = await p.add('A');
    await p.run(t);
    vi.stubEnv('FAKE_OPEN_SANDBOX', '1');
    const s = await p.verify(t);
    expect(statuses(s)).toEqual(['Not Run', 'Passed']);
    expect(s.checks[0]!.run!.error).toMatch(/l’isolation ne fonctionne pas/);
    expect(s.uncommitted).toEqual([]);
  });

  it('keeps agents, moves and removals away while it runs, and can be stopped', async () => {
    const pids = path.join(tempDir(), 'pid');
    const app = await startApp();
    const p = await setup(app, { checks: [check('Lente', SLOW.replace("require('path').join(require('os').tmpdir(),'PIDS')", `'${pids.replaceAll('\\', '/')}'`)), check('Après', 'process.exit(0)')] });
    const t = await p.add('A');
    await p.run(t);
    const s = await p.review(t);
    expect((await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: s.commit })).status).toBe(201);
    await vi.waitUntil(() => existsSync(pids) && readFileSync(pids, 'utf8'), { timeout: 20_000 });
    expect((await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: s.commit })).status).toBe(409);
    expect((await p.launch(t)).body.message).toMatch(/vérifications/i);
    expect((await p.move(t, 'In Progress')).status).toBe(409);
    expect((await p.approve(t, { overrideReason: 'x' })).status).toBe(409);
    expect((await app.call('POST', `/api/workspaces/${s.workspace!.id}/remove`)).status).toBe(409);
    expect((await app.call('POST', `/api/projects/${p.id}/archive`, { version: 2 })).status).toBe(409);
    await app.call('POST', `/api/tasks/${t.id}/checks/stop`);
    const after = (await app.until(`/api/tasks/${t.id}/review`, (x) => !x.checking)) as ReviewState;
    expect(statuses(after)).toEqual(['Cancelled', 'Cancelled']);
    expect(isAlive(Number(readFileSync(pids, 'utf8')))).toBe(false);
  });

  it('stops a check that takes too long, and waits while an agent works', async () => {
    const app = await startApp();
    app.app.get(Checks).minuteMs = 3000;
    await app.call('PATCH', '/api/settings', { version: 1, checkTimeoutMinutes: 1 });
    const p = await setup(app, { checks: [check('Lente', 'setTimeout(()=>{},60000)')] });
    const t = await p.add('A');
    await p.run(t);
    expect((await p.verify(t)).checks[0]!.run).toMatchObject({ status: 'Timed Out', error: 'Pas terminée après 1 minute.' });
    const { commit } = await p.review(t);
    await p.move(t, 'In Progress');
    const e = await p.start(t, { instructions: 'LENT' });
    expect((await app.call('POST', `/api/tasks/${t.id}/checks`, { commit })).body.message).toMatch(/Un agent travaille/);
    await app.call('POST', `/api/executions/${e.id}/cancel`);
    await p.ended(e);
  });

  it('never turns an interrupted check into a success', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await setup(app, { checks: [check('Lente', 'setTimeout(()=>{},60000)')] });
    const t = await p.add('A');
    await p.run(t);
    await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: (await p.review(t)).commit });
    await app.until(`/api/tasks/${t.id}/review`, (s) => s.checks[0].run?.status === 'Running');
    await app.close();
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    onTestFinished(() => db.close());
    expect(db.prepare('SELECT status FROM check_runs').all()).toEqual([{ status: 'Interrupted' }]);
    expect(() => db.exec("UPDATE check_runs SET status = 'Passed', exit_code = 0")).toThrow(/has ended/);
    expect(() => db.exec('DELETE FROM check_runs')).toThrow(/are kept/);
    // Left behind by a crash.
    db.exec("INSERT INTO check_runs (id, batch, project_id, task_id, workspace_id, commit_hash, name, command, isolated, created_at) SELECT 'z', 'z', project_id, task_id, workspace_id, commit_hash, name, command, isolated, created_at FROM check_runs LIMIT 1");
    expect(() => db.exec("UPDATE check_runs SET status = 'Passed', ended_at = 'x', exit_code = 1 WHERE id = 'z'")).toThrow(/CHECK/);
    const again = await startApp(file);
    expect((await again.call('GET', `/api/tasks/${t.id}/review`)).body.checks[0].run).toMatchObject({ status: 'Interrupted' });
  });

  it('refuses a command that Windows would read differently', async () => {
    const app = await startApp();
    const p = await setup(app);
    const save = (checks: object[]) => app.call('PATCH', `/api/projects/${p.id}`, { version: 1, checks });
    expect((await save([{ name: 'A', command: 'echo %PATH%' }])).status).toBe(400);
    expect((await save([{ name: 'A', command: 'a' }, { name: 'a', command: 'b' }])).status).toBe(400);
    expect((await save([{ name: 'A', command: 'npm test' }])).body.checks).toEqual([{ name: 'A', command: 'npm test', isolated: true }]);
  });
});
