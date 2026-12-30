import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Execution, ExecutionEvent } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

describe('one attempt', () => {
  it('works in its own copy, records a commit and goes to review, never to Done', async () => {
    const log = path.join(tempDir(), 'log');
    vi.stubEnv('FAKE_LOG', log);
    vi.stubEnv('MY_SECRET_TOKEN', 'valeur-tres-secrete');
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add('Écrire le résumé');
    const e = await p.run(t, { instructions: 'Reste simple.' });
    expect(e).toMatchObject({ status: 'Completed', error: null, attempt: 1, modelRequested: 'sonnet', modelUsed: 'fake-sonnet', effortRequested: 'low', cliVersion: '2.1.358', exitCode: 0, branch: 'atlas/t-1-ecrire-le-resume', refusals: [], notices: [] });
    expect(e.files).toEqual([{ change: 'A', path: 'fait-1.txt' }]);
    expect(e.commits).toHaveLength(1);
    expect(e.summary).toContain('1 test réussi');
    expect(await p.task(t)).toMatchObject({ status: 'In Review' });
    // The project's own folder and branch are untouched.
    expect(existsSync(path.join(p.repo, 'fait-1.txt'))).toBe(false);
    expect(git(p.repo, 'status', '--porcelain')).toBe('');
    expect(git(p.repo, 'log', '-1', '--format=%s %an', e.branch!)).toBe('T-1: tentative 1, Claude Code Atlas');
    const call = JSON.parse(readFileSync(log, 'utf8').trim());
    expect(call.cwd).toBe(e.workspacePath);
    expect(call.args).toEqual(expect.arrayContaining(['--restricted', '--strict-mcp-config', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio']));
    expect(call.args.join(' ')).not.toMatch(/dangerously|bypass|--allowedTools|--bare/);
    expect(call.prompt).toContain('Écrire le résumé');
    expect(call.prompt).toContain('Reste simple.');
    expect(Object.keys(call.env)).not.toContain('MY_SECRET_TOKEN');
    expect((await p.events(e)).map((x) => x.type)).toEqual(expect.arrayContaining(['status', 'message', 'command', 'output', 'file']));
    expect((await p.events(e, 'q=TEST%20R%C3%89USSI&type=output')).map((x) => x.text)).toEqual([]); // accents keep their case in SQLite
    expect((await p.events(e, 'q=1%20TEST&type=output')).map((x) => x.text)).toEqual(['1 test réussi']);
    const audit = (await app.call('GET', `/api/audit?projectId=${p.id}`)).body.events.map((x: { action: string; actor: string }) => `${x.action} ${x.actor}`);
    expect(audit).toEqual(expect.arrayContaining(['execution.launched owner', 'execution.ended atlas', 'task.moved atlas']));
  });

  it.each([
    ['CRASH', 'Failed', 'Blocked', 'code 3'],
    ['SANSFIN', 'Unknown', 'In Review', 'sans signal de fin'],
    ['ECHEC', 'Failed', 'Blocked', 'Erreur du fournisseur'],
    ['CONNEXION', 'Failed', 'Blocked', 'n’est pas connecté'],
    ['OUTIL', 'Failed', 'Blocked', 'outils qu’Atlas n’a pas autorisés'],
    ['INTRUS', 'Failed', 'Blocked', 'outils qu’Atlas n’a pas autorisés (WebFetch)'],
  ])('%s ends as %s and leaves the task %s', async (word, status, taskStatus, error) => {
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add(`Tâche ${word}`);
    const e = await p.run(t);
    expect(e).toMatchObject({ status, error: expect.stringContaining(error) });
    expect(e.error).not.toContain('abcdef123456');
    expect((await p.task(t)).status).toBe(taskStatus);
    // What was already written is kept, in a commit.
    if (word === 'CRASH' || word === 'SANSFIN') expect(e.files).toEqual([{ change: 'A', path: 'partiel.txt' }]);
  });

  it('goes on when Claude Code adds its waiting tool in the middle of the work', async () => {
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add('Tâche GRANDIT');
    expect(await p.run(t)).toMatchObject({ status: 'Completed', error: null, files: [{ change: 'A', path: 'fait-1.txt' }] });
    expect((await p.task(t)).status).toBe('In Review');
  });

  it('shows refusals, masks keys, cuts long output and says when nothing changed', async () => {
    const app = await startApp();
    const p = await setup(app);
    const e = await p.run(await p.add('REFUS BAVARD VIDE DEHORS'));
    expect(e.status).toBe('Completed');
    expect(e.refusals).toEqual(['Refusé par Claude Code : Read. Cette action demande une autorisation. Détail : Write : hors du dossier', expect.stringContaining('git push')]);
    expect(e.notices).toEqual(['Aucun fichier n’a changé.']);
    const [output] = await p.events(e, 'type=output');
    expect(output!.text).toContain('[masqué]');
    expect(output!.text).not.toContain('sk-aaaa');
    expect(output!.text.length).toBeLessThan(21_000);
    expect(output!.text).toContain('coupé par Atlas');
    expect((await p.history({ id: e.taskId }))[0]!.reason).toContain('2 actions refusées');
  });

  it('notices commits, branches and settings changed behind its back', async () => {
    const app = await startApp();
    const p = await setup(app);
    const own = await p.run(await p.add('COMMIT'));
    expect(own.notices.join()).toContain('fait lui-même des commits');
    expect(own.files.map((f) => f.path)).toEqual(['commit.txt', 'fait-1.txt']);
    const branch = await p.run(await p.add('PROTEGEE'));
    expect(branch.notices.join()).toContain('main');
    const config = await p.run(await p.add('REGLAGES'));
    expect(config.notices.join()).toContain('n’a pas enregistré');
    expect(config.commits).toEqual([]);
  });

  it('leaves when a program lingers after its end signal', async () => {
    const app = await startApp();
    const p = await setup(app);
    const e = await p.start(await p.add('RESTE'));
    await p.status(e, 'Running');
    await app.until(`/api/executions/${e.id}/events`, (x) => x.events.some((y: ExecutionEvent) => y.text.includes('Je commence')));
    const done = await vi.waitFor(async () => {
      const x = (await app.call('GET', `/api/executions/${e.id}`)).body as Execution;
      expect(x.endedAt).not.toBeNull();
      return x;
    }, { timeout: 25_000, interval: 300 });
    expect(done.status).toBe('Unknown');
    expect(done.summary).toContain('je reste');
  }, 40_000);
});
