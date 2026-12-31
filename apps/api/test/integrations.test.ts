import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditPage } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { Database } from '../src/database.js';
import { clean, later, PASS, plan, TWO } from './conflicts.js';
import { startApp } from './helpers.js';
import { accepted, hands, hub, numbers } from './integrations.js';
import { git } from './runtime.js';

describe('accepted work goes into the owner’s branch when they ask', () => {
  it('merges what they accepted and nothing else, then takes it back', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un', 'Deux'], PASS);
    const third = await p.add('Trois');
    await p.run(third);
    const before = p.tip();
    const seen = await p.see();
    expect(seen).toMatchObject({ branch: 'main', base: before, blocker: null, github: null, undo: null, sent: null, verified: false, aside: [] });
    expect(seen.tasks).toMatchObject([{ number: 1, checks: [{ name: 'Tests', status: 'Passed' }] }, { number: 2 }]);
    expect(seen.files.map((f) => f.path)).toEqual(['fait-1.txt', 'fait-2.txt']);
    expect(p.tip()).toBe(before); // looking changes nothing

    const r = await p.press('merge', seen);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(existsSync(path.join(p.repo, 'fait-1.txt')) && existsSync(path.join(p.repo, 'fait-2.txt'))).toBe(true);
    expect(existsSync(path.join(p.repo, 'fait-3.txt'))).toBe(false);
    expect(clean(p.repo)[0]).toBe('');
    expect(r.body).toMatchObject({ tasks: [], undo: { branch: 'main', tasks: [1, 2], blocker: null } });
    const said = (await app.call('GET', `/api/conversations/${(await app.call('GET', `/api/projects/${p.id}/conversations`)).body[0].id}`)).body.messages;
    expect(said.at(-1).content).toContain('J’ai fusionné T-1, T-2 dans **main**');
    const { events } = (await app.call('GET', `/api/audit?projectId=${p.id}`)).body as AuditPage;
    expect(events[0]).toMatchObject({ actor: 'owner', action: 'work.merged', after: { branch: 'main', tasks: ['T-1', 'T-2'] } });

    expect((await p.undo()).status).toBe(200);
    expect(p.tip()).toBe(before);
    expect(clean(p.repo)[0]).toBe('');
    expect(existsSync(path.join(p.repo, 'fait-1.txt'))).toBe(false);
    const again = await p.see();
    expect([numbers(again), again.undo]).toEqual([[1, 2], null]);
    // The same work, joined again, is the same commit.
    expect((await p.press('merge')).status).toBe(200);
  });

  it('refuses what the owner did not see, and never loses a file of theirs', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un']);
    const before = p.tip();
    const old = await p.see();
    const second = await p.add('Deux');
    await p.run(second);
    await p.approve(second);
    const stale = await p.press('merge', old);
    expect([stale.status, p.tip()]).toEqual([409, before]);
    expect(stale.body.message).toContain('a changé depuis l’affichage');

    writeFileSync(path.join(p.repo, 'README.md'), 'en cours\n');
    expect((await p.see()).blocker).toContain('README.md');
    expect((await p.press('merge')).status).toBe(409);
    expect(readFileSync(path.join(p.repo, 'README.md'), 'utf8')).toBe('en cours\n');
    git(p.repo, 'checkout', '-q', '--', 'README.md');

    // Not in Git, and even ignored: Git alone would replace the second one without a word.
    writeFileSync(path.join(p.repo, 'fait-1.txt'), 'à moi\n');
    const inTheWay = await p.press('merge');
    expect([inTheWay.status, inTheWay.body.message]).toEqual([409, expect.stringContaining('fait-1.txt')]);
    writeFileSync(path.join(p.repo, '.git/info/exclude'), 'fait-1.txt\n');
    expect((await p.press('merge')).status).toBe(409);
    expect([readFileSync(path.join(p.repo, 'fait-1.txt'), 'utf8'), p.tip(), existsSync(path.join(p.repo, 'fait-2.txt'))]).toEqual(['à moi\n', before, false]);
    rmSync(path.join(p.repo, 'fait-1.txt'));

    // A file that is in nobody's way does not matter.
    writeFileSync(path.join(p.repo, 'notes.txt'), 'x\n');
    git(p.repo, 'checkout', '-q', '--detach');
    expect((await p.see()).blocker).toContain('Aucune branche');
    git(p.repo, 'checkout', '-q', 'main');
    expect((await p.press('merge')).status).toBe(200);
    expect(readFileSync(path.join(p.repo, 'notes.txt'), 'utf8')).toBe('x\n');
  });

  it('takes back only its own last merge, while nobody else has it', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un']);
    const bare = hub(app, p.repo);
    expect((await p.press('merge')).status).toBe(200);
    const id = (await p.see()).undo!.id;
    writeFileSync(path.join(p.repo, 'README.md'), 'en cours\n');
    expect((await p.see()).undo!.blocker).toContain('README.md');
    expect((await p.undo()).status).toBe(409);
    git(p.repo, 'commit', '-qam', 'le mien');
    const url = `/api/projects/${p.id}/integration/undo`;
    expect([(await p.see()).undo, (await app.call('POST', url, { id })).status]).toEqual([null, 409]);
    git(p.repo, 'reset', '-q', '--hard', 'HEAD~1');
    expect((await p.see()).undo).not.toBeNull();
    git(p.repo, 'push', '-q', 'origin', 'main');
    expect([(await p.see()).undo, (await app.call('POST', url, { id })).status]).toEqual([null, 409]);
    expect(git(bare, 'rev-parse', 'main')).toBe(p.tip());
  });

  it('leaves out accepted work whose check failed, and what is built on it', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un'], { checks: [{ name: 'Tests', command: 'exit 1' }] });
    const s = await p.see();
    expect(s.tasks).toEqual([]);
    expect(s.aside).toMatchObject([{ number: 1, reason: expect.stringContaining('« Tests » a échoué') }]);
    expect((await p.press('merge')).status).toBe(409);
  });

  it('says what contradicts, and merges the rest', async () => {
    const app = await startApp();
    const p = await accepted(app, ['COMMUN un', 'COMMUN deux', 'Trois']);
    const s = await p.see();
    expect(numbers(s)).toEqual([1, 3]);
    expect(s.aside).toMatchObject([{ number: 2, reason: expect.stringContaining('commun.txt') }]);
    expect((await p.press('merge')).status).toBe(200);
    expect((await p.see()).tasks).toEqual([]);
  });

  it('works with a plan that Atlas leads: only accepted work, also after a conflict, and agents at work are not disturbed', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, TWO('Texte'));
    const h = hands(app, p.id);
    await p.start();
    const second = await later(app, p);
    const first = p.ids.find((t) => t.id !== second.id)!;
    await p.told('le conflit est réglé');
    expect(numbers(await h.see())).toEqual([]);
    await p.approve(second);
    const built = await h.see();
    expect([numbers(built), built.aside]).toEqual([[], [{ number: second.number, title: second.title, reason: `Ce travail est construit sur T-${first.number}, que tu n’as pas encore accepté.` }]]);
    await p.approve(first);
    const all = await h.see();
    expect([numbers(all).toSorted(), all.verified, all.waiting]).toEqual([[1, 2], true, []]);

    // An agent is at work meanwhile: the owner's branch moved because they asked, so nothing is reported.
    const slow = await p.add('Lente PAUSE');
    await app.until(`/api/executions?taskId=${slow.id}`, (b) => b.executions[0]?.status === 'Running');
    expect((await h.press('merge')).status).toBe(200);
    const e = await app.until(`/api/executions?taskId=${slow.id}`, (b) => b.executions[0]?.endedAt !== null && b.executions.length > 0);
    expect((await app.call('GET', `/api/executions/${e.executions[0].id}`)).body.notices).toEqual([]);
    expect(git(p.repo, 'show', 'main:commun.txt').split('\n')).toHaveLength(2);
  });

  it('still reports a branch that somebody else moved', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un']);
    await p.press('merge');
    const t = await p.add('PROTEGEE');
    expect((await p.run(t)).notices.join(' ')).toContain('main');
  });

  it('finds out by itself what a stop left without an answer', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un']);
    const [base, work] = [p.tip(), git(p.repo, 'rev-parse', (await p.review(p.tasks[0]!)).branch!)];
    const { sql } = app.app.get(Database);
    const left = (id: string, to: string) => sql.prepare("INSERT INTO integrations (id, project_id, repository_path, kind, branch, from_commit, to_commit, tasks, created_at) VALUES (?, ?, ?, 'merge', 'main', ?, ?, '[1]', '2026-01-01T00:00:00.000Z')").run(id, p.id, path.resolve(p.repo), base, to);
    const status = (id: string) => sql.prepare('SELECT status FROM integrations WHERE id = ?').get(id)!.status;
    left('a', work);
    expect([numbers(await p.see()), status('a')]).toEqual([[1], 'Failed']);
    git(p.repo, 'merge', '-q', '--ff-only', work);
    left('b', work);
    expect([(await p.see()).undo?.tasks, status('b')]).toEqual([[1], 'Done']);
  });
});
