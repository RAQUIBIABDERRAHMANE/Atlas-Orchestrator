import { existsSync } from 'node:fs';
import path from 'node:path';
import type { LaunchPreview } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

describe('launch rules', () => {
  it('refuses what is not approved, ready, assigned or in a Git repository', async () => {
    const app = await startApp();
    const p = await setup(app);
    const draft = (await app.call('POST', `/api/projects/${p.id}/tasks`, { title: 'Brouillon', agent: 'claude', acceptanceCriteria: ['ok'] })).body;
    expect((await p.launch(draft)).body.message).toContain('pas approuvée');
    expect((await p.launch(await p.add('À moi', { agent: 'owner' }))).body.message).toContain('t’est confiée');
    expect((await p.launch(await p.add('Plus tard', { agent: 'antigravity' }))).body.message).toContain('pas encore intégré');
    const first = await p.add('Première');
    const second = await p.add('Seconde', { dependsOn: [first.id] });
    expect((await p.launch(second)).body.message).toContain('Attend T-4');
    expect((await p.launch(first, { version: 1 })).status).toBe(409);
    expect((await p.launch(first, { model: '--dangerously-skip-permissions' })).status).toBe(400);
    const nowhere = await setup(app, {}, tempDir());
    expect((await nowhere.launch(await nowhere.add('X'))).body.message).toContain('pas un dépôt Git');
    const empty = tempDir();
    git(empty, 'init', '-q');
    const e = await setup(app, {}, empty);
    expect((await e.launch(await e.add('X'))).body.message).toContain('aucun commit');
  });

  it('checks the approval again when a waiting task starts', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await setup(app);
    await app.call('POST', '/api/runtime/pause', { projectId: null, paused: true });
    const t = await p.add('Attendre');
    const e = await p.start(t);
    expect(e).toMatchObject({ status: 'Queued', waitingFor: 'Atlas est en pause.' });
    expect((await p.move(t, 'Backlog')).status).toBe(409);
    expect((await app.call('PATCH', `/api/tasks/${t.id}`, { version: (await p.task(t)).version, title: 'Autre' })).status).toBe(409);
    // Even if the task changed by another way.
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    db.prepare('UPDATE tasks SET title = ? WHERE id = ?').run('Titre changé', t.id);
    db.close();
    await app.call('POST', '/api/runtime/pause', { projectId: null, paused: false });
    const done = await p.ended(e);
    expect(done).toMatchObject({ status: 'Failed', startedAt: null, error: expect.stringContaining('ne correspond plus') });
    expect((await p.task(t)).status).toBe('Ready');
  });

  it('warns about finished work that is missing from the starting point', async () => {
    const app = await startApp();
    const p = await setup(app);
    const a = await p.add('Base');
    const b = await p.add('Suite', { dependsOn: [a.id] });
    const e = await p.run(a);
    expect((await p.approve(a)).status).toBe(200);
    const preview = (await app.call('GET', `/api/tasks/${b.id}/launch`)).body as LaunchPreview;
    expect(preview).toMatchObject({ blockers: [], unmerged: ['T-1 (branche atlas/t-1-base)'], base: { branch: 'main' } });
    expect((await p.launch(b)).body.message).toContain('Fusionne-le d’abord');
    git(p.repo, 'merge', '-q', e.branch!);
    expect((await p.run(b)).status).toBe('Completed');
    const list = await p.workspaces();
    expect(list.find((w) => w.taskNumber === 1)!.merged).toBe(true);
    expect(existsSync(path.join(list.find((w) => w.taskNumber === 2)!.path, 'fait-1.txt'))).toBe(true);
  });

  it('launches a group and explains each refusal', async () => {
    const app = await startApp();
    const p = await setup(app);
    const a = await p.add('A');
    const b = await p.add('B', { agent: 'owner' });
    const { body } = await app.call('POST', `/api/projects/${p.id}/launch`, { tasks: [a, b].map(({ id, version }) => ({ id, version })) });
    expect(body).toEqual([{ taskId: a.id, executionId: expect.any(String), problem: null }, { taskId: b.id, executionId: null, problem: expect.stringContaining('confiée') }]);
    expect((await p.ended({ id: body[0].executionId })).status).toBe('Completed');
  });
});
