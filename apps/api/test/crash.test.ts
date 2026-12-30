import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Database } from '../src/database.js';
import { isAlive } from '../src/processes.js';
import { at, PASS, plan } from './conflicts.js';
import { ENV, fragile, place, whole } from './crash.js';
import { startApp } from './helpers.js';
import { setup } from './runtime.js';

describe('Atlas dies', () => {
  it('while an agent works: the agent is stopped, its files are kept, nothing is done by mistake', async () => {
    const file = place();
    const pids = path.join(path.dirname(file), 'pids');
    vi.stubEnv('FAKE_PIDS', pids);
    const app = await fragile(file);
    const p = await setup(app);
    const t = await p.add('LENT');
    const e = await p.start(t);
    await expect.poll(() => existsSync(pids), { timeout: 60_000 }).toBe(true);
    await app.kill();
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${e.id}`)).body).toMatchObject({ status: 'Interrupted', files: [{ change: 'A', path: 'partiel.txt' }] });
    expect((JSON.parse(readFileSync(pids, 'utf8')) as number[]).filter(isAlive)).toEqual([]);
    expect((await next.call('GET', `/api/tasks/${t.id}`)).body.task).toMatchObject({ status: 'Blocked' });
    whole(file);
  });

  it('just after it started an agent, before it wrote its number down: that agent never learns its task', async () => {
    const file = place();
    const log = path.join(path.dirname(file), 'log');
    vi.stubEnv('FAKE_LOG', log);
    const app = await fragile(file, { before: "^UPDATE executions SET status = 'Running'" });
    const p = await setup(app);
    const t = await p.add('A');
    const e = await p.start(t);
    await app.gone;
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${e.id}`)).body).toMatchObject({ status: 'Interrupted', files: [] });
    await new Promise((r) => setTimeout(r, 1000));
    expect(existsSync(log)).toBe(false);
  });

  it('while the project is being prepared: that command is found and stopped', async () => {
    const file = place();
    const pid = path.join(path.dirname(file), 'pid');
    const script = path.join(path.dirname(file), 'long.cjs');
    writeFileSync(script, `require('fs').writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setTimeout(() => {}, 90000);`);
    const app = await fragile(file);
    const p = await setup(app, { setupCommand: `node "${script}"` });
    const e = await p.start(await p.add('A'));
    await expect.poll(() => existsSync(pid) && readFileSync(pid, 'utf8'), { timeout: 60_000 }).toBeTruthy();
    await app.kill();
    expect(isAlive(Number(readFileSync(pid, 'utf8')))).toBe(true);
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${e.id}`)).body.status).toBe('Interrupted');
    expect(isAlive(Number(readFileSync(pid, 'utf8')))).toBe(false);
  });

  it('while an agent waits for an answer: the question is closed, and nobody can answer it later', async () => {
    const file = place();
    const app = await fragile(file);
    const p = await setup(app);
    const e = await p.start(await p.add('AUTORISE'));
    const [question] = await app.until(`/api/commands?projectId=${p.id}`, (l) => l.length === 1);
    await app.kill();
    const next = await startApp(file);
    expect((await next.call('GET', `/api/commands?projectId=${p.id}`)).body).toEqual([]);
    expect((await next.call('POST', `/api/commands/${question.id}/answer`, { answer: 'once' })).status).toBe(409);
    expect((await next.until(`/api/executions/${e.id}`, (x) => x.endedAt)).status).toBe('Interrupted');
  });

  it('after the work was recorded in Git, before its own record: the work is found again, and waits for a review', async () => {
    const file = place();
    const app = await fragile(file, { before: '^UPDATE executions SET status = \\?, error' });
    const p = await setup(app);
    const t = await p.add('A');
    const e = await p.start(t);
    await app.gone;
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${e.id}`)).body).toMatchObject({ status: 'Interrupted', files: [{ change: 'A', path: 'fait-1.txt' }], commits: [{ subject: 'T-1: tentative 1, Claude Code' }], notices: [] });
    expect((await next.call('GET', `/api/tasks/${t.id}`)).body.task.status).toBe('Blocked');
    whole(file);
  });

  it('during a check: the check proves nothing, and runs again', async () => {
    const file = place();
    const app = await fragile(file, { after: "^UPDATE check_runs SET status = 'Running'" });
    const p = await plan(app, PASS, [{ title: 'A' }]);
    await p.start();
    await app.gone;
    const next = await startApp(file);
    await at(next, p.id, p.repo).told('est terminée et vérifiée');
    const { checks } = (await next.call('GET', `/api/tasks/${p.ids[0]!.id}/review`)).body;
    expect(checks).toMatchObject([{ run: { status: 'Passed' } }]);
    expect((await next.call('GET', `/api/tasks/${p.ids[0]!.id}`)).body.task.status).toBe('In Review');
    whole(file);
  });
});

it('removes the lock that a crash left in a working copy', async () => {
  const file = place();
  const app = await fragile(file, { before: '^UPDATE executions SET status = \\?, error' });
  const p = await setup(app);
  const t = await p.add('A');
  const e = await p.start(t);
  await app.gone;
  const db = new DatabaseSync(file);
  const copy = db.prepare('SELECT path, git_dir FROM workspaces').get() as { path: string; git_dir: string };
  db.close();
  writeFileSync(path.join(copy.git_dir, 'index.lock'), '');
  writeFileSync(path.join(copy.path, 'plus.txt'), 'x\n');
  const next = await startApp(file);
  const { files } = (await next.call('GET', `/api/executions/${e.id}`)).body;
  expect(files.map((f: { path: string }) => f.path).toSorted()).toEqual(['fait-1.txt', 'plus.txt']);
  expect(existsSync(path.join(copy.git_dir, 'index.lock'))).toBe(false);
});

it('starts again after a crash in the middle of an update of the data', async () => {
  const file = place();
  const app = await startApp(file);
  await setup(app);
  await app.close();
  const dir = path.join(path.dirname(file), 'migrations');
  mkdirSync(dir);
  cpSync(path.join(import.meta.dirname, '../src/migrations'), dir, { recursive: true });
  writeFileSync(path.join(dir, '9999_test.sql'), 'CREATE TABLE later (x INTEGER); INSERT INTO later VALUES (1);');
  const script = `import { StatementSync } from 'node:sqlite'; import { Database } from ${JSON.stringify(new URL('../src/database.ts', import.meta.url).href)};
    const run = StatementSync.prototype.run; StatementSync.prototype.run = function (...v) { if (/WHEN/.test(this.sourceSQL)) process.kill(process.pid, 'SIGKILL'); return run.apply(this, v); };
    new Database(${JSON.stringify(file)}, ${JSON.stringify(dir)});`;
  const crash = (when: string) =>
    new Promise<void>((done) => {
      const entry = path.join(import.meta.dirname, `crash-update-${process.pid}.tmp.ts`);
      writeFileSync(entry, script.replace('WHEN', when));
      spawn(process.execPath, ['--import', 'tsx', entry], { stdio: 'ignore', env: ENV() }).on('exit', () => done());
      onTestFinished(() => rmSync(entry, { force: true }));
    });
  const copy = `${file}.before-9999_test`;
  // In the middle of the safety copy: an unfinished one never gets the real name.
  writeFileSync(`${copy}.part`, 'half');
  await crash('INSERT INTO schema_migrations');
  whole(file);
  const db = new DatabaseSync(file, { readOnly: true });
  expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'later'").get()).toBeUndefined();
  db.close();
  expect(existsSync(`${copy}.part`)).toBe(false);
  whole(copy);
  const again = new Database(file, dir);
  expect(again.sql.prepare('SELECT x FROM later').get()).toEqual({ x: 1 });
  expect(again.sql.prepare('SELECT count(*) AS n FROM projects').get()).toEqual({ n: 1 });
  again.sql.close();
});
