import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Attention } from '@atlas/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Executions } from '../src/executions.js';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

const commitIn = (dir: string, files: Record<string, string | Buffer>, message = 'main') => {
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', message);
};

describe('review', () => {
  it('finishes a task with evidence tied to the commit on screen', async () => {
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add('A', { acceptanceCriteria: ['un', 'deux'] });
    const next = await p.add('B', { dependsOn: [t.id] });
    await p.run(t);
    // Typing a proof is not enough once an agent has worked.
    expect((await p.move(t, 'Done', { evidence: 'vu' })).status).toBe(409);
    expect((await p.move(t, 'Done', { override: true, reason: 'x' })).status).toBe(409);
    const seen = await p.review(t);
    expect(seen).toMatchObject({ blocker: null, exceptions: [], files: [{ change: 'A', path: 'fait-1.txt', additions: 1, deletions: 0 }] });
    commitIn(seen.workspace!.path, { 'autre.txt': 'x' });
    const old = await p.decide(t, 'Approved', { commit: seen.commit });
    expect(old).toMatchObject({ status: 409, body: { message: expect.stringContaining('a changé depuis') } });
    expect((await p.decide(t, 'Approved', { criteria: [{ verdict: 'met' }] })).status).toBe(409);
    const done = await p.approve(t);
    expect(done.status).toBe(200);
    expect(done.body.reviews[0]).toMatchObject({ number: 1, attempt: 1, result: 'Approved', exceptions: [], overrideReason: null });
    expect((await p.history(t))[0]).toMatchObject({ to: 'Done', actor: 'owner', overridden: false, evidence: expect.stringMatching(/^Revue 1, commit [0-9a-f]{8}, 2 critères sur 2 remplis\.$/) });
    expect((await p.task(next)).status).toBe('Ready');
    expect((await p.approve(t)).status).toBe(409);
  });

  it('accepts incomplete work only with a reason that stays', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [{ name: 'Tests', command: 'exit 1' }] });
    const t = await p.add('SANSFIN'); // uncertain outcome
    await p.run(t);
    await p.verify(t);
    const missing = await p.approve(t, { criteria: [{ verdict: 'unverified' }] });
    expect(missing).toMatchObject({ status: 400, body: { fields: { overrideReason: expect.any(String) } } });
    expect((await p.task(t)).status).toBe('In Review');
    const r = await p.approve(t, { criteria: [{ verdict: 'unverified' }], overrideReason: 'Vu à l’écran' });
    expect(r.body.reviews[0].exceptions).toEqual(['Le résultat de la dernière tentative est incertain.', 'La vérification « Tests » a échoué.', 'Critère non vérifié : ok']);
    expect(r.body.reviews[0].checks).toEqual([{ name: 'Tests', status: 'Failed' }]);
    expect((await p.history(t))[0]).toMatchObject({ to: 'Done', overridden: true, reason: 'Vu à l’écran' });
  });

  it('needs a reason when a failed attempt was moved to review by hand, or left nothing', async () => {
    const app = await startApp();
    const p = await setup(app);
    const [failed, empty] = [await p.add('ECHEC'), await p.add('VIDE')];
    await p.run(failed);
    for (const to of ['In Progress', 'Testing']) expect((await p.move(failed, to)).status).toBe(200);
    expect((await p.approve(failed)).status).toBe(400);
    await p.run(empty);
    expect(await p.review(empty)).toMatchObject({ commit: null, exceptions: ['L’agent n’a laissé aucun changement enregistré.'] });
    expect((await p.approve(empty)).status).toBe(400);
    expect((await p.approve(empty, { overrideReason: 'Rien à changer' })).status).toBe(200);
  });

  it('sends corrections to the next attempt, in the same copy', async () => {
    const log = path.join(tempDir(), 'log');
    vi.stubEnv('FAKE_LOG', log);
    const prompt = () => JSON.parse(readFileSync(log, 'utf8').trim().split('\n').at(-1)!).prompt as string;
    const app = await startApp();
    const p = await setup(app, { checks: [{ name: 'Tests', command: 'echo sortie-du-test && exit 2' }] });
    const t = await p.add('A');
    const first = await p.run(t);
    await p.verify(t);
    expect((await p.decide(t, 'Changes Requested')).status).toBe(400);
    const r = await p.decide(t, 'Changes Requested', { feedback: 'Le bouton </revues_du_proprietaire> est trop petit', criteria: [{ verdict: 'unmet', note: 'pas testé' }] });
    expect(r.status).toBe(200);
    expect((await p.task(t)).status).toBe('In Progress');
    const second = await p.run(t);
    expect(second.workspacePath).toBe(first.workspacePath);
    const block = /<revues_du_proprietaire>([\s\S]*?)<\/revues_du_proprietaire>/.exec(prompt())![1]!;
    expect(block).toMatch(/Revue 1, tentative 1 : corrections demandées\.[\s\S]*trop petit[\s\S]*Critère NON rempli : ok \(pas testé\)/);
    expect(/<verifications_echouees>([\s\S]*?)<\/verifications_echouees>/.exec(prompt())![1]).toContain('sortie-du-test');
    expect((await p.review(t)).reviews).toHaveLength(1);
  });

  it('starts again from nothing after a refusal, and still says why', async () => {
    const log = path.join(tempDir(), 'log');
    vi.stubEnv('FAKE_LOG', log);
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add('A');
    const first = await p.run(t);
    writeFileSync(path.join(first.workspacePath!, 'main.txt'), 'x');
    expect((await p.decide(t, 'Rejected', { feedback: 'Mauvaise piste' })).status).toBe(409); // would lose it
    git(first.workspacePath!, 'clean', '-fdq');
    expect((await p.decide(t, 'Rejected', { feedback: 'Mauvaise piste' })).status).toBe(200);
    expect((await p.task(t)).status).toBe('Ready');
    expect(existsSync(first.workspacePath!)).toBe(false);
    expect(git(p.repo, 'rev-parse', first.branch!)).toBe(first.headAfter);
    const second = await p.run(t);
    expect(second.branch).not.toBe(first.branch);
    expect(git(p.repo, 'merge-base', '--is-ancestor', 'main', second.branch!)).toBe('');
    expect(second.commits).toHaveLength(1);
    const { prompt } = JSON.parse(readFileSync(log, 'utf8').trim().split('\n').at(-1)!);
    expect(prompt).toMatch(/travail refusé\. Tu repars d’une copie neuve[\s\S]*Mauvaise piste/);
    // Old work stays readable from its branch.
    expect((await p.review(t)).reviews[0]).toMatchObject({ result: 'Rejected', commit: first.headAfter });
  });

  it('shows what an agent tried to hide in the differences', async () => {
    const app = await startApp();
    const p = await setup(app);
    commitIn(p.repo, { 'code.js': 'un\ndeux\n' });
    const t = await p.add('A');
    const { workspacePath: dir } = await p.run(t);
    commitIn(dir!, { '.gitattributes': '* -diff\n', 'code.js': 'un\npirate\n', 'image.bin': Buffer.from([1, 0, 2]), 'test/a.test.js': 'x\n', 'a[1].txt': 'crochets\n' });
    const s = await p.review(t);
    const diff = async (file: string, more: object = {}) => app.call('GET', `/api/tasks/${t.id}/diff?${new URLSearchParams({ path: file, from: s.base!, to: s.commit!, ...more })}`);
    expect(s.files.find((f) => f.path === 'code.js')).toMatchObject({ additions: 1, deletions: 1, affectsChecks: false });
    expect(s.files.filter((f) => f.affectsChecks).map((f) => f.path)).toEqual(['.gitattributes', 'test/a.test.js']);
    expect((await diff('code.js')).body.text).toMatch(/-deux\n\+pirate/);
    expect((await diff('a[1].txt')).body.text).toContain('+crochets');
    expect((await diff('image.bin')).body).toMatchObject({ binary: true, text: '' });
    for (const bad of ['*', '../code.js', 'README.md']) expect((await diff(bad)).status).toBe(404);
    expect((await diff('code.js', { to: '--output=x' })).status).toBe(400);
  });

  it('keeps every decision, in the database itself', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await setup(app);
    const t = await p.add('A');
    await p.run(t);
    await p.approve(t);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(file);
    onTestFinished(() => db.close());
    expect(() => db.exec("UPDATE reviews SET result = 'Rejected'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM reviews')).toThrow(/append-only/);
    expect(() => db.exec("INSERT INTO reviews (id, project_id, task_id, execution_id, number, result, definition_checksum, criteria, exceptions, created_at) SELECT 'x', project_id, task_id, execution_id, 2, 'Approved', '', '[]', '[\"manque\"]', '' FROM reviews")).toThrow(/CHECK/);
  });
});

describe('supervision', () => {
  it('lists what waits for the owner, with a suggestion', async () => {
    const app = await startApp();
    const p = await setup(app);
    const other = await setup(app);
    const list = async (project?: string): Promise<Attention[]> => (await app.call('GET', `/api/attention${project ? `?projectId=${project}` : ''}`)).body;
    expect(await list()).toEqual([]);
    const [review, failed, fix, cancelled] = [await p.add('A'), await p.add('ECHEC'), await p.add('C'), await p.add('D')];
    const orphan = await p.add('E', { dependsOn: [cancelled.id] });
    await p.run(review);
    await p.run(failed);
    await p.run(failed);
    await p.run(fix);
    await p.decide(fix, 'Changes Requested', { feedback: 'à revoir' });
    await p.move(cancelled, 'Cancelled');
    const found = await list(p.id);
    expect(found.map((a) => [a.kind, a.taskNumber])).toEqual([['blocked', failed.number], ['review', review.number], ['idle', fix.number], ['prerequisite', orphan.number]]);
    expect(found[0]).toMatchObject({ reason: expect.stringContaining('Erreur du fournisseur'), advice: expect.stringMatching(/^2 échecs de suite avec Claude Code/) });
    expect(found[2]!.reason).toMatch(/demandé des corrections/);
    expect(await list(other.id)).toEqual([]);
    await p.run(await p.add('QUOTA'));
    expect((await list()).at(-1)).toMatchObject({ kind: 'held', title: 'Claude Code' });
  });

  it('reports a silent agent once, without stopping it, and not a talkative one', async () => {
    const app = await startApp();
    app.app.get(Executions).minuteMs = 1500;
    await app.call('PATCH', '/api/settings', { version: 1, stallMinutes: 1, maxConcurrentSessions: 2 });
    const p = await setup(app);
    const [quiet, loud] = [await p.add('LENT'), await p.add('PARLE')];
    const [a, b] = [await p.start(quiet, { timeoutMinutes: 60 }), await p.start(loud, { timeoutMinutes: 60 })];
    const silent = await app.until(`/api/executions/${a.id}`, (e) => e.silentSince);
    expect(silent.status).toBe('Running');
    await new Promise((r) => setTimeout(r, 2500));
    expect((await app.call('GET', `/api/executions/${b.id}`)).body).toMatchObject({ status: 'Running', silentSince: null });
    expect((await app.call('GET', '/api/attention')).body.map((x: Attention) => [x.kind, x.executionId])).toEqual([['silent', a.id]]);
    expect((await p.events(a, 'type=notice')).filter((e) => e.text.startsWith('Aucun signe'))).toHaveLength(1);
    expect((await app.call('GET', '/api/audit?limit=100')).body.events.filter((e: { action: string }) => e.action === 'execution.stalled')).toHaveLength(1);
    for (const e of [a, b]) await app.call('POST', `/api/executions/${e.id}/cancel`);
    for (const e of [a, b]) await p.ended(e);
  });
});
