import path from 'node:path';
import type { ExecutionEvent } from '@atlas/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { isAlive } from '../src/processes.js';
import { startApp, tempDir } from './helpers.js';
import { setup } from './runtime.js';

describe('restart', () => {
  it('interrupts running work when Atlas closes and resumes what waited', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    await app.call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 1 });
    const p = await setup(app);
    const t = await p.add('LENT');
    const running = await p.start(t);
    await app.until(`/api/executions/${running.id}/events`, (x) => x.events.some((y: ExecutionEvent) => y.type === 'command'));
    const waiting = await p.start(await p.add('B'));
    await app.close();
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${running.id}`)).body).toMatchObject({ status: 'Interrupted', files: [{ change: 'A', path: 'partiel.txt' }] });
    expect((await next.call('GET', `/api/tasks/${t.id}`)).body.task).toMatchObject({ status: 'Blocked', blockedReason: expect.stringContaining('interrompue') });
    expect((await next.until(`/api/executions/${waiting.id}`, (x) => x.endedAt)).status).toBe('Completed');
  });

  it('stops an agent that survived a crash of Atlas, but never another program with its number', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const { spawn } = await import('node:child_process');
    const spawnedAt = Date.now();
    const orphans = [0, 1].map(() => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }));
    onTestFinished(() => orphans.forEach((o) => o.kill()));
    const app = await startApp(file);
    const p = await setup(app);
    const tasks = [await p.add('A'), await p.add('B')];
    for (const t of tasks) await p.run(t);
    await app.close();
    // As a crash would leave them: running, with the numbers of living programs.
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    const insert = db.prepare("INSERT INTO executions (id, project_id, task_id, attempt, agent, timeout_minutes, definition_checksum, status, pid, process_started, created_at) VALUES (?, ?, ?, 2, 'claude', 5, 'x', 'Running', ?, ?, '2026-01-01')");
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    insert.run(ids[0]!, p.id, tasks[0]!.id, orphans[0]!.pid!, spawnedAt);
    insert.run(ids[1]!, p.id, tasks[1]!.id, orphans[1]!.pid!, spawnedAt - 60_000);
    db.close();
    const next = await startApp(file);
    for (const id of ids) expect((await next.call('GET', `/api/executions/${id}`)).body.status).toBe('Interrupted');
    expect(orphans.map((o) => isAlive(o.pid!))).toEqual([false, true]);
  });

  it('offers the current Claude models even after an older check', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    await app.call('POST', '/api/agents/claude/check');
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    db.exec(`UPDATE agent_states SET models = '[{"id":"haiku","efforts":["low"]}]' WHERE agent = 'claude'`);
    db.close();
    const { models } = (await app.call('GET', '/api/agents')).body[0];
    expect(models.map((m: { name: string }) => m.name)).toEqual(expect.arrayContaining(['Sonnet 5.6', 'Opus 5.5', 'Fable 5', 'Haiku 5.5', 'Haiku (dernière version)']));
  });

  it('checks the agent again when a task waited for long', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await setup(app);
    await app.call('POST', '/api/runtime/pause', { projectId: null, paused: true });
    const t = await p.add('A', { agent: 'codex' });
    const e = await p.start(t, { model: null });
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    db.exec("UPDATE agent_states SET checked_at = '2026-01-01T00:00:00.000Z'");
    db.close();
    vi.stubEnv('FAKE_OPEN_SANDBOX', '1');
    await app.call('POST', '/api/runtime/pause', { projectId: null, paused: false });
    expect(await p.ended(e)).toMatchObject({ status: 'Failed', workspacePath: null, error: expect.stringContaining('a laissé passer un accès') });
  });

  it('keeps finished attempts and their logs unchanged, in the database itself', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await setup(app);
    await p.run(await p.add('VIDE'));
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    onTestFinished(() => db.close());
    expect(() => db.exec("UPDATE executions SET status = 'Failed'")).toThrow(/has ended/);
    expect(() => db.exec('DELETE FROM executions')).toThrow(/are kept/);
    expect(() => db.exec("UPDATE execution_events SET text = 'x'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM execution_events')).toThrow(/append-only/);
  });
});
