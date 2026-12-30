import { describe, expect, it } from 'vitest';
import { at, clean, lines, PASS, plan, TWO } from './conflicts.js';
import { fragile, place, whole } from './crash.js';
import { startApp } from './helpers.js';
import { git } from './runtime.js';

describe('Atlas dies while finished work is being combined', () => {
  it.each([
    ['before anything is written', { before: '^UPDATE combined_branches SET' }],
    ['between its own record and Git', { after: '^UPDATE combined_branches SET' }],
    ['after Git, before the piece is recorded', { before: '^INSERT INTO combined_work' }],
  ])('%s: each task is combined exactly once', async (_, when) => {
    const file = place();
    const app = await fragile(file, when);
    const p = await plan(app, PASS, [{ title: 'Un' }, { title: 'Deux', after: [0] }]);
    const main = git(p.repo, 'rev-parse', 'main');
    await p.start();
    await app.gone;
    const next = await startApp(file);
    const q = at(next, p.id, p.repo);
    await q.told('**T-2 Deux** est terminée et vérifiée');
    const { work, branch } = await q.state();
    expect(work.map((w) => [w.taskNumber, w.problem])).toEqual([[1, null], [2, null]]);
    for (const n of [1, 2]) expect(git(p.repo, 'show', `${branch}:fait-${n}.txt`)).toBeTruthy();
    expect(git(p.repo, 'rev-parse', 'main')).toBe(main);
    whole(file);
  });
});

describe('Atlas dies while a conflict is being solved', () => {
  it.each([
    ['as the two versions are about to be joined', { after: '^UPDATE conflicts SET ours' }],
    ['with both versions half joined in the files', { after: '^UPDATE conflicts SET files' }],
    // The first two agents did the tasks themselves.
    ['while the agent works on it', { after: "^UPDATE executions SET status = 'Running'" }, 3],
    ['after the solution is in Git, before its own record', { before: '^UPDATE conflicts SET result' }],
  ])('%s: the work from before is whole, and the conflict is solved after the restart', async (_, when, nth = 1) => {
    const file = place();
    const app = await fragile(file, when, nth);
    const p = await plan(app, PASS, TWO(''));
    await p.start();
    await app.gone;
    whole(file);
    const next = await startApp(file);
    const q = at(next, p.id, p.repo);
    await expect.poll(async () => (await q.state()).work.filter((w) => w.problem === null).length, { timeout: 80_000, interval: 200 }).toBe(2);
    expect(lines(await q.file())).toBe(2);
    const tried = (await Promise.all(p.ids.map(q.executions))).flat().filter((e) => e.conflict);
    expect(tried.map((e) => e.status).toSorted()).toEqual(['Completed', 'Interrupted']);
    expect(clean((await next.call('GET', `/api/executions/${tried[0]!.id}`)).body.workspacePath)).toEqual(['', false]);
    whole(file);
  });
});
