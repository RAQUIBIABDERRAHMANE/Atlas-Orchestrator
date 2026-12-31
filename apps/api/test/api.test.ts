import { mkdirSync } from 'node:fs';
import { Agent, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startApp, tempDir } from './helpers.js';

describe('connections', () => {
  it('stay open for the website, and do not hold Atlas back when it closes', async () => {
    const { app, close } = await startApp();
    const agent = new Agent({ keepAlive: true });
    const { port } = app.getHttpServer().address() as AddressInfo;
    const again = () =>
      new Promise<boolean>((resolve, reject) => {
        const r = get({ port, host: '127.0.0.1', path: '/api/health', headers: { host: '127.0.0.1:4600' }, agent }, (answer) => answer.resume().on('end', () => resolve(r.reusedSocket)));
        r.on('error', reject);
      });
    expect(await again()).toBe(false);
    await new Promise((r) => setTimeout(r, 7000)); // Node closes an idle connection after 6 seconds
    expect(await again()).toBe(true);
    const from = Date.now();
    await close();
    expect(Date.now() - from).toBeLessThan(5000);
    agent.destroy();
  });
});

describe('projects', () => {
  it('creates, edits, archives and reopens a project, and records each step', async () => {
    const { call } = await startApp();
    const created = await call('POST', '/api/projects', { name: '  Atlas  ', status: 'Active' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Atlas', status: 'Active', version: 1, repositoryState: 'none' });
    const url = `/api/projects/${created.body.id}`;

    const edited = await call('PATCH', url, { version: 1, description: 'Orchestrateur' });
    expect(edited.body).toMatchObject({ description: 'Orchestrateur', name: 'Atlas', version: 2 });
    const archived = await call('POST', `${url}/archive`, { version: 2 });
    expect(archived.body).toMatchObject({ status: 'Archived', version: 3, archivedAt: expect.any(String) });
    expect((await call('PATCH', url, { version: 3, name: 'x' })).status).toBe(409);
    expect((await call('POST', `${url}/archive`, { version: 3 })).status).toBe(409);
    const reopened = await call('POST', `${url}/reopen`, { version: 3 });
    expect(reopened.body).toMatchObject({ status: 'Active', version: 4, archivedAt: null });
    expect((await call('POST', `${url}/reopen`, { version: 4 })).status).toBe(409);

    const { events } = (await call('GET', `/api/audit?projectId=${created.body.id}`)).body;
    expect(events.map((e: any) => e.action)).toEqual(['project.reopened', 'project.archived', 'project.updated', 'project.created']);
    expect(events[2]).toMatchObject({ actor: 'owner', before: { description: '' }, after: { description: 'Orchestrateur' } });
  });

  it('refuses an edit based on an old version, and changes nothing', async () => {
    const { call } = await startApp();
    const { id } = (await call('POST', '/api/projects', { name: 'A' })).body;
    await call('PATCH', `/api/projects/${id}`, { version: 1, name: 'B' });
    expect((await call('PATCH', `/api/projects/${id}`, { version: 1, name: 'C' })).status).toBe(409);
    expect((await call('GET', `/api/projects/${id}`)).body).toMatchObject({ name: 'B', version: 2 });
    expect((await call('GET', '/api/audit')).body.events).toHaveLength(2);
  });

  it('does not record an edit that changes nothing', async () => {
    const { call } = await startApp();
    const { id } = (await call('POST', '/api/projects', { name: 'A' })).body;
    expect((await call('PATCH', `/api/projects/${id}`, { version: 1, name: 'A' })).body.version).toBe(1);
    expect((await call('GET', '/api/audit')).body.events).toHaveLength(1);
  });

  it('reports the state of the repository folder', async () => {
    const { call } = await startApp();
    const dir = tempDir();
    mkdirSync(path.join(dir, 'repo', '.git'), { recursive: true });
    const state = async (repositoryPath: string) => (await call('POST', '/api/projects', { name: 'A', repositoryPath })).body.repositoryState;
    expect(await state(path.join(dir, 'repo'))).toBe('git');
    expect(await state(dir)).toBe('not-git');
    expect(await state(path.join(dir, 'absent'))).toBe('missing');
    expect(await state('')).toBe('none');
  });

  it.each([
    [{ name: ' ' }, 'name'],
    [{ name: 'A', repositoryPath: 'relative\\dir' }, 'repositoryPath'],
    [{ name: 'A', repositoryPath: '\\\\server\\share' }, 'repositoryPath'],
    [{ name: 'A', repositoryPath: 'D:\\a\\..\\b' }, 'repositoryPath'],
    [{ name: 'A', status: 'Archived' }, 'status'],
  ])('rejects %j', async (body, field) => {
    const { call } = await startApp();
    const reply = await call('POST', '/api/projects', body);
    expect(reply.status).toBe(400);
    expect(Object.keys(reply.body.fields)).toEqual([field]);
  });

  it('answers 404 for an unknown project and 400 for a malformed ID', async () => {
    const { call } = await startApp();
    expect((await call('GET', '/api/projects/7f1f0f7e-3c1b-4b0e-9d5e-0d3c1f6f2a11')).status).toBe(404);
    expect((await call('GET', '/api/projects/nope')).status).toBe(400);
  });

  it('counts projects by status and leaves archived ones out of the recent list', async () => {
    const { call } = await startApp();
    await call('POST', '/api/projects', { name: 'A', status: 'Active' });
    const { id } = (await call('POST', '/api/projects', { name: 'B' })).body;
    await call('POST', `/api/projects/${id}/archive`, { version: 1 });
    const { projectsByStatus, recentProjects } = (await call('GET', '/api/overview')).body;
    expect(projectsByStatus).toMatchObject({ Active: 1, Archived: 1, Idea: 0 });
    expect(recentProjects.map((p: any) => p.name)).toEqual(['A']);
  });
});

describe('settings', () => {
  it('starts from the approved defaults, then saves and records changes', async () => {
    const { call } = await startApp();
    const first = (await call('GET', '/api/settings')).body;
    expect(first).toMatchObject({ version: 1, values: { maxConcurrentSessions: 2, continueSessionsWhenUiCloses: true } });
    const saved = await call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 3 });
    expect(saved.body).toMatchObject({ version: 2, values: { maxConcurrentSessions: 3, protectedBranches: ['main', 'master'] } });
    expect((await call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 4 })).status).toBe(409);
    expect((await call('GET', '/api/audit')).body.events[0]).toMatchObject({ action: 'settings.updated', before: { maxConcurrentSessions: 2 }, after: { maxConcurrentSessions: 3 } });
  });

  it.each([{ maxConcurrentSessions: 0 }, { maxConcurrentSessions: 9 }, { protectedBranches: ['a..b'] }, { protectedBranches: ['--force'] }, { unknown: true }])('rejects %j', async (patch) => {
    const { call } = await startApp();
    expect((await call('PATCH', '/api/settings', { version: 1, ...patch })).status).toBe(400);
  });
});

describe('audit', () => {
  it('pages from newest to oldest without gaps', async () => {
    const { call } = await startApp();
    for (const name of ['A', 'B', 'C']) await call('POST', '/api/projects', { name });
    const one = (await call('GET', '/api/audit?limit=2')).body;
    const two = (await call('GET', `/api/audit?limit=2&before=${one.nextCursor}`)).body;
    expect([...one.events, ...two.events].map((e: any) => e.objectLabel)).toEqual(['C', 'B', 'A']);
    expect(two.nextCursor).toBeNull();
  });
});

describe('local access only', () => {
  it.each([
    ['another host', { host: 'evil.example:4600' }],
    ['another host behind the web server', { 'x-forwarded-host': 'evil.example:4600' }],
    ['another site', { origin: 'https://evil.example' }],
    ['a sandboxed page', { origin: 'null' }],
  ])('refuses %s', async (_, headers) => {
    const { call } = await startApp();
    expect((await call('POST', '/api/projects', { name: 'A' }, headers)).status).toBe(403);
    expect((await call('GET', '/api/projects')).body).toEqual([]);
  });

  it('accepts the Atlas page itself', async () => {
    const { call } = await startApp();
    expect((await call('GET', '/api/projects', undefined, { origin: 'http://localhost:4600' })).status).toBe(200);
  });
});

it('keeps everything after a restart', async () => {
  const file = path.join(tempDir(), 'atlas.sqlite');
  const first = await startApp(file);
  const { body } = await first.call('POST', '/api/projects', { name: 'Durable' });
  await first.call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 1 });
  await first.close();
  const second = await startApp(file);
  expect((await second.call('GET', `/api/projects/${body.id}`)).body).toEqual(body);
  expect((await second.call('GET', '/api/settings')).body.values.maxConcurrentSessions).toBe(1);
  expect((await second.call('GET', '/api/audit')).body.events).toHaveLength(2);
  await second.close();
});
