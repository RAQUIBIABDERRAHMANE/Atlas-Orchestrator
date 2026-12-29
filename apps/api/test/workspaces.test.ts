import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { startApp } from './helpers.js';
import { git, setup } from './runtime.js';

describe('agents and working copies', () => {
  it('says what is wrong with an agent, and never trusts a sandbox that leaks', async () => {
    vi.stubEnv('FAKE_OPEN_SANDBOX', '1');
    vi.stubEnv('FAKE_VERSION', '2.0.0');
    const app = await startApp();
    const p = await setup(app);
    const codex = (await app.call('POST', '/api/agents/codex/check')).body;
    expect(codex).toMatchObject({ ready: false, models: [{ id: 'fake-codex', efforts: ['low', 'high'] }] });
    expect((await p.launch(await p.add('X', { agent: 'codex' }))).body.message).toContain('a laissé passer un accès');
    expect((await p.launch(await p.add('Y'))).body.message).toContain('claude update');
    const list = (await app.call('GET', '/api/agents')).body;
    expect(list.map((a: { id: string; available: boolean }) => [a.id, a.available])).toEqual([['claude', true], ['codex', true], ['antigravity', false]]);
  });

  it('prepares a new copy once, before the agent', async () => {
    const app = await startApp();
    const p = await setup(app, { setupCommand: 'node -e "fs.appendFileSync(\'prepare.txt\', \'x\')"' });
    const t = await p.add('Préparée');
    const e = await p.run(t);
    expect(e.files.map((f) => f.path)).toEqual(['fait-1.txt', 'prepare.txt']);
    await p.move(t, 'In Progress');
    const again = await p.run(t);
    expect(readFileSync(path.join(again.workspacePath!, 'prepare.txt'), 'utf8')).toBe('x');
    const broken = await setup(app, { setupCommand: 'exit 4' });
    const f = await broken.run(await broken.add('Z'));
    expect(f).toMatchObject({ status: 'Failed', error: expect.stringContaining('code 4'), headBefore: null });
  });

  it('shows files changed by several open tasks, and removes a copy without losing its branch', async () => {
    const app = await startApp();
    const p = await setup(app);
    const [a, b] = [await p.add('COMMUN A'), await p.add('COMMUN B')];
    const done = await Promise.all([p.run(a), p.run(b)]);
    // Two agents at once: either copy can be created first.
    const list = (await p.workspaces()).sort((x, y) => y.taskNumber - x.taskNumber);
    expect(list.map((w) => w.overlaps)).toEqual([[{ taskNumber: 1, files: ['commun.txt'] }], [{ taskNumber: 2, files: ['commun.txt'] }]]);
    const first = list.find((w) => w.taskNumber === 1)!;
    writeFileSync(path.join(first.path, 'en-cours.txt'), 'x');
    expect((await app.call('POST', `/api/workspaces/${first.id}/remove`)).body.message).toContain('non enregistrées');
    git(first.path, 'add', '.');
    git(first.path, 'commit', '-qm', 'garde');
    expect((await app.call('POST', `/api/workspaces/${first.id}/remove`)).status).toBe(200);
    expect(existsSync(first.path)).toBe(false);
    expect(git(p.repo, 'rev-parse', first.branch)).toMatch(/^[0-9a-f]{40}$/);
    expect(done.every((e) => e.status === 'Completed')).toBe(true);
    await p.move(a, 'In Progress');
    expect((await p.run(a)).branch).toBe(`${first.branch}-2`);
  });
});
