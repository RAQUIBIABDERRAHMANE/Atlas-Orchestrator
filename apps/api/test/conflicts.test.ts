import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AutopilotState, Execution } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { clean, later, lines, PASS, plan, TWO } from './conflicts.js';
import { startApp } from './helpers.js';
import { git } from './runtime.js';

const p2 = (work: AutopilotState['work']) => work.at(-1)!.taskNumber;

describe('two finished tasks that contradict each other', () => {
  it('gives the conflict to the agent, checks the result, and lets the next task continue from both', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [...TWO('x'), { title: 'Suite', after: [0, 1] }]);
    const main = git(p.repo, 'rev-parse', 'main');
    await p.start();
    await p.told('**T-3 Suite** est terminée et vérifiée');
    expect((await p.told('est prête, mais contredit')).content).toContain('commun.txt');
    const { content } = await p.told('le conflit est réglé dans commun.txt');
    expect(content).toContain('J’ai gardé les deux versions');
    const s = await p.state();
    expect([s.conflicts, s.work.map((w) => w.problem)]).toEqual([[], [null, null, null]]);
    expect(lines(await p.file())).toBe(2);
    expect(git(p.repo, 'rev-parse', 'main')).toBe(main);
    const [one, two] = await Promise.all(p.ids.slice(0, 2).map((t) => p.executions(t)));
    const solved = [...one!, ...two!].find((e) => e.conflict)!;
    expect(solved).toMatchObject({ automatic: true, attempt: 2, status: 'Completed' });
    const { prompt } = (await app.call('GET', `/api/executions/${solved.id}`)).body as Execution;
    expect(prompt).toMatch(/Tu règles un conflit[\s\S]*<conflit>[\s\S]*commun\.txt : les deux versions[\s\S]*L’autre travail, T-\d : COMMUN x/);
    // The review shows only this task's work, and what was kept of each side.
    const t = p.ids.find((x) => x.id === solved.taskId)!;
    const r = await p.review(t);
    expect(r.task.status).toBe('In Review');
    expect(r.solution).toMatchObject({ byOwner: false, files: [{ path: 'commun.txt', kind: 'text', kept: 'both' }] });
    expect(r.files.map((f) => f.path)).toEqual(['commun.txt']);
    for (const from of [r.solution!.ours, r.solution!.theirs]) expect((await app.call('GET', `/api/tasks/${t.id}/diff?path=commun.txt&from=${from}&to=${r.solution!.commit}`)).body.text).toMatch(/^\+\d/m);
    expect((await p.approve(t)).status).toBe(200);
  });

  it('records a solution that keeps one side everywhere, and one that the agent committed itself', async () => {
    const app = await startApp();
    const [a, b] = [await plan(app, PASS, TWO('NOTRE')), await plan(app, PASS, TWO('SEUL'))];
    await Promise.all([a.start(), b.start()]);
    await a.told('le conflit est réglé');
    const t = p2((await a.state()).work);
    expect((await a.review(a.ids[t - 1]!)).solution!.files[0]!.kept).toBe('ours');
    expect(lines(await a.file())).toBe(1);
    await b.told('le conflit est réglé');
    expect(lines(await b.file())).toBe(2);
  });

  it('solves several conflicts one after the other', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [...TWO('x'), { title: 'COMMUN trois' }, { title: 'COMMUN quatre' }]);
    await p.start();
    await app.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.length === 4 && s.work.every((w: { problem: string | null }) => !w.problem));
    expect(lines(await p.file())).toBe(4);
    const solved = (await Promise.all(p.ids.map((t) => p.executions(t)))).flat().filter((e) => e.conflict);
    expect(solved).toHaveLength(3);
  });

  it('tries once more with the error, then asks and leaves the work as it was', async () => {
    const app = await startApp();
    const [a, b, c] = [await plan(app, PASS, TWO('OUBLIE')), await plan(app, PASS, TWO('MARQUES')), await plan(app, PASS, TWO('ABANDON'))];
    await Promise.all([a, b, c].map((x) => x.start()));
    await a.told('le conflit est réglé');
    expect((await a.told('fait un nouvel essai')).content).toContain('Des marques de conflit restent dans : commun.txt');
    for (const p of [b, c]) {
      await p.told('je n’ai pas réussi à la réunir');
      const t = await later(app, p);
      const all = await p.executions(t);
      expect(all.map((e) => [e.conflict, e.status])).toEqual([[true, 'Failed'], [true, 'Failed'], [false, 'Completed']]);
      const r = await p.review(t);
      expect([r.task.status, r.uncommitted, r.solution]).toEqual(['In Review', [], null]);
      expect(r.conflict).toMatchObject({ solving: false, result: 'failed', files: ['commun.txt'] });
      expect(clean(r.workspace!.path)).toEqual(['', false]);
      expect(lines(readFileSync(path.join(r.workspace!.path, 'commun.txt'), 'utf8'))).toBe(1);
    }
    // Another agent can take it, with the owner's words.
    const t = await later(app, c);
    const r = await c.solve(t, { agent: 'codex', instructions: 'Garde tout' });
    expect(r.body).toMatchObject({ agent: 'codex', conflict: true, automatic: false });
  });

  it('also refuses a lone separator', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, TWO('TRAIT'));
    await p.start();
    const { content } = await p.told('fait un nouvel essai');
    expect(content).toContain('Des marques de conflit restent dans : commun.txt');
    await p.told('le conflit est réglé');
    const e = (await Promise.all(p.ids.map((t) => p.executions(t)))).flat().find((x) => x.conflict)!;
    expect((await app.call('GET', `/api/executions/${e.id}`)).body.prompt).toContain('Un essai de réunion qui a échoué n’y est plus');
  });

  it('asks the owner when both goals cannot be kept, and follows the answer', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, TWO('CHOIX'));
    await p.start();
    expect((await p.told('te demande quoi garder')).content).toContain('> garder la version de T-1 ou celle de T-2 ?');
    const t = await later(app, p);
    const [c] = (await p.state()).conflicts;
    expect(c).toMatchObject({ result: 'question', question: 'garder la version de T-1 ou celle de T-2 ?', solving: false });
    expect(clean((await p.review(t)).workspace!.path)).toEqual(['', false]);
    expect((await p.solve(t, { instructions: 'Garde les deux' })).status).toBe(200);
    await p.told('le conflit est réglé');
  });

  it('gives a failed check back to the agent once after the conflict', async () => {
    const app = await startApp();
    const two = 'node -e "const f=require(\'fs\');const n=f.existsSync(\'commun.txt\')?f.readFileSync(\'commun.txt\',\'utf8\').trim().split(/\\n/).length:0;process.exit(n>1&&!f.existsSync(\'ok.txt\')?1:0)"';
    const p = await plan(app, { checks: [{ name: 'Tests', command: two }] }, TWO('CORRIGE'));
    await p.start();
    await p.told('a échoué à la vérification « Tests »');
    await app.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.length === 2 && s.work.every((w: { problem: string | null }) => !w.problem));
    expect(await p.file('ok.txt')).toBe('x');
  });
});

