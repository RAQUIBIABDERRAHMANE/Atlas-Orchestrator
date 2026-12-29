import { existsSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Execution } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { Executions } from '../src/executions.js';
import { Live } from '../src/live.js';
import { isAlive } from '../src/processes.js';
import { startApp, tempDir } from './helpers.js';
import { setup } from './runtime.js';

describe('stopping, pausing, limits', () => {
  it('stops the agent and what it started, keeps its files, and lets the task run again', async () => {
    const pids = path.join(tempDir(), 'pids');
    vi.stubEnv('FAKE_PIDS', pids);
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add('Longue tâche');
    const e = await p.start(t, { instructions: 'LENT' });
    await vi.waitFor(() => expect(existsSync(pids)).toBe(true), 8000);
    expect((await p.move(t, 'In Review')).body.message).toContain('Un agent travaille');
    expect((await p.launch(t)).body.message).toContain('travaille déjà');
    expect((await app.call('POST', `/api/projects/${p.id}/archive`, { version: 1 })).status).toBe(409);
    expect((await app.call('POST', `/api/workspaces/${(await p.workspaces())[0]!.id}/remove`)).status).toBe(409);
    await app.call('POST', `/api/executions/${e.id}/cancel`);
    const done = await p.ended(e);
    expect(done).toMatchObject({ status: 'Cancelled', files: [{ change: 'A', path: 'partiel.txt' }] });
    for (const pid of JSON.parse(readFileSync(pids, 'utf8'))) expect(isAlive(pid)).toBe(false);
    expect((await p.task(t)).status).toBe('Ready');
    const again = await p.run(t);
    expect(again).toMatchObject({ status: 'Completed', attempt: 2, branch: done.branch, workspacePath: done.workspacePath });
    expect((await app.call('GET', `/api/executions/${again.id}`)).body.prompt).toContain('Tentative 1 : arrêtée.');
    expect((await app.call('POST', `/api/executions/${e.id}/cancel`)).status).toBe(409);
  });

  it('stops an agent that takes too long and keeps its files', async () => {
    const pids = path.join(tempDir(), 'pids');
    vi.stubEnv('FAKE_PIDS', pids);
    const app = await startApp();
    app.app.get(Executions).minuteMs = 6000;
    const p = await setup(app);
    const t = await p.add('LENT');
    const e = await p.run(t, { timeoutMinutes: 1 });
    expect(e).toMatchObject({ status: 'Timed Out', error: 'Pas terminé après 1 minute.', files: [{ change: 'A', path: 'partiel.txt' }] });
    expect(e.commits).toHaveLength(1);
    expect(await p.task(t)).toMatchObject({ status: 'Blocked', blockedReason: expect.stringContaining('Pas terminé') });
    for (const pid of JSON.parse(readFileSync(pids, 'utf8'))) expect(isAlive(pid)).toBe(false);
  });

  it('shares the session limit, starts in order, and pauses per project', async () => {
    const app = await startApp();
    await app.call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 1 });
    const [p, other] = [await setup(app), await setup(app)];
    const [a, b, c] = [await p.add('PAUSE'), await p.add('B'), await other.add('C')];
    const first = await p.start(a);
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: true, reason: 'je relis' });
    const [second, third] = [await p.start(b), await other.start(c)];
    expect(second.waitingFor).toBe('Ce projet est en pause.');
    expect(third.waitingFor).toContain('1 session occupée sur 1');
    expect((await other.ended(third)).status).toBe('Completed');
    // A pause lets running work finish.
    expect((await p.ended(first)).status).toBe('Completed');
    expect((await app.call('GET', '/api/runtime')).body).toMatchObject({ globalPause: null, projectPauses: [{ projectId: p.id, reason: 'je relis' }], running: 0, queued: 1, maxSessions: 1 });
    await app.call('POST', '/api/runtime/pause', { projectId: p.id, paused: false });
    expect((await p.ended(second)).status).toBe('Completed');
  });

  it('can stop everything with the pause, but keeps what waits', async () => {
    const app = await startApp();
    await app.call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 1 });
    const p = await setup(app);
    const running = await p.start(await p.add('LENT'));
    await p.status(running, 'Running');
    const waiting = await p.start(await p.add('B'));
    await app.call('POST', '/api/runtime/pause', { projectId: null, paused: true, stopRunning: true });
    expect(await p.ended(running)).toMatchObject({ status: 'Cancelled', error: 'Arrêtée par la mise en pause.' });
    expect((await app.call('GET', `/api/executions/${waiting.id}`)).body.status).toBe('Queued');
  });

  it('holds an agent whose quota is exhausted, until the owner lifts it', async () => {
    const app = await startApp();
    const p = await setup(app);
    const e = await p.run(await p.add('QUOTA'));
    expect(e.status).toBe('Failed');
    const next = await p.start(await p.add('Suivante'));
    expect(next.waitingFor).toContain('limite d’utilisation');
    const codex = await p.run(await p.add('Avec Codex', { agent: 'codex' }), { model: null, effort: 'high' });
    expect(codex).toMatchObject({ status: 'Completed', modelUsed: null, cliVersion: '0.180.0' });
    expect((await app.call('POST', '/api/agents/claude/lift')).body.heldUntil).toBeNull();
    expect((await p.ended(next)).status).toBe('Completed');
  });

  it('does not hold Claude Code when only one model needs credits', async () => {
    const app = await startApp();
    await app.call('PATCH', '/api/settings', { version: 1, automaticRetries: 1 });
    const p = await setup(app);
    const t = await p.add('CREDITS');
    const e = await p.run(t, { model: 'claude-fable-5-2' });
    expect(e).toMatchObject({ status: 'Failed', modelRequested: 'claude-fable-5-2', error: expect.stringContaining('demande des crédits d’usage') });
    expect((await app.call('GET', '/api/agents')).body[0]).toMatchObject({ id: 'claude', heldUntil: null });
    expect(await p.run(await p.add('Suivante'), { model: 'claude-opus-5-6' })).toMatchObject({ status: 'Completed', modelUsed: 'fake-claude-opus-5-6' });
    expect((await app.call('GET', `/api/executions?taskId=${t.id}`)).body.executions).toHaveLength(1);
  });

  it('retries a technical failure as often as allowed', async () => {
    const app = await startApp();
    await app.call('PATCH', '/api/settings', { version: 1, automaticRetries: 1 });
    const p = await setup(app);
    const t = await p.add('CRASH');
    await p.run(t);
    const { executions } = await app.until(`/api/executions?taskId=${t.id}`, (x) => x.executions.length === 2 && x.executions[0].endedAt);
    expect(executions.map((x: Execution) => [x.attempt, x.automatic, x.status])).toEqual([[2, true, 'Failed'], [1, false, 'Failed']]);
    expect((await p.task(t)).status).toBe('Blocked');
  });

  it('stops sessions with the interface only when the owner chose so', async () => {
    const app = await startApp();
    app.app.get(Live).graceMs = 200;
    const p = await setup(app);
    const open = () => new Promise<() => void>((resolve) => {
      const { port } = app.app.getHttpServer().address() as AddressInfo;
      const req = request({ host: '127.0.0.1', port, path: '/api/live', headers: { host: '127.0.0.1:4600' } }, (res) => res.once('data', () => resolve(() => req.destroy())));
      req.on('error', () => {}).end();
    });
    const e = await p.start(await p.add('LENT'));
    await p.status(e, 'Running');
    (await open())();
    await new Promise((r) => setTimeout(r, 600));
    expect((await app.call('GET', `/api/executions/${e.id}`)).body.status).toBe('Running');
    await app.call('PATCH', '/api/settings', { version: 1, continueSessionsWhenUiCloses: false });
    (await open())();
    expect(await p.ended(e)).toMatchObject({ status: 'Cancelled', error: expect.stringContaining('fermé') });
  });
});
