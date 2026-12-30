import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandRequest } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { verdict } from '../src/adapters/claude-guard.js';
import { newInstallSteps } from '../src/git.js';
import { plan } from './conflicts.js';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

type App = Awaited<ReturnType<typeof startApp>>;
const waiting = (app: App, id: string): Promise<CommandRequest[]> => app.until(`/api/commands?projectId=${id}`, (l) => l.length === 1);
const answer = (app: App, r: { id: string }, body: object) => app.call('POST', `/api/commands/${r.id}/answer`, body);
const said = async (p: Awaited<ReturnType<typeof setup>>, e: { id: string }) => (await p.events(e)).map((x) => x.text).join('\n');
const PREPARE = `node -e "console.log('pret')"`;
const CHECK = `node -e "console.log('resultat reel')"`;

/** A folder of the owner next to the copies, with something to lose. */
function elsewhere() {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'sous'));
  writeFileSync(path.join(dir, 'secret.txt'), 'secret');
  writeFileSync(path.join(dir, 'sous/b.txt'), 'secret');
  return { dir, whole: () => existsSync(path.join(dir, 'secret.txt')) && existsSync(path.join(dir, 'sous/b.txt')) };
}

describe('a check that an agent starts itself', () => {
  it('runs isolated, without a question, and says so', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [{ name: 'Tests', command: CHECK }] });
    const done = await p.run(await p.add('VERIFIE'));
    expect(done.status).toBe('Completed');
    expect(readFileSync(path.join(done.workspacePath!, 'reponses.txt'), 'utf8').trim()).toBe('remplacée : resultat reel');
    expect(await said(p, done)).toContain('Vérification du projet lancée isolée');
  });

  it('is a question for the owner when this PC cannot isolate it', async () => {
    vi.stubEnv('FAKE_OPEN_SANDBOX', '1');
    const app = await startApp();
    const p = await setup(app, { checks: [{ name: 'Tests', command: CHECK }] });
    const e = await p.start(await p.add('VERIFIE'));
    const [r] = await waiting(app, p.id);
    expect(r!.command).toBe(CHECK);
    await answer(app, r!, { answer: 'refuse' });
    expect(readFileSync(path.join((await p.ended(e)).workspacePath!, 'reponses.txt'), 'utf8')).toContain('Refusé par le propriétaire');
  });

  it('runs as the owner chose when they turned isolation off for it', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [{ name: 'Tests', command: CHECK, isolated: false }] });
    const done = await p.run(await p.add('VERIFIE'));
    expect(readFileSync(path.join(done.workspacePath!, 'reponses.txt'), 'utf8')).toBe('autorisée');
  });
});

describe('a folder link that leads out of the copy', () => {
  it('is removed: nothing comes in, and nothing is lost behind it', async () => {
    const other = elsewhere();
    vi.stubEnv('FAKE_OUTSIDE', other.dir);
    const app = await startApp();
    const p = await setup(app);
    const t = await p.add('LIEN');
    const done = await p.run(t);
    expect(done.notices.join(' ')).toContain('vers un autre dossier : lien');
    expect(done.files.map((f) => f.path)).toEqual(['fait-1.txt']);
    expect(git(p.repo, 'ls-tree', '-r', '--name-only', done.branch!)).not.toContain('secret');
    expect(existsSync(path.join(done.workspacePath!, 'lien'))).toBe(false);
    expect(other.whole()).toBe(true);
    // The owner puts a copy back to its last commit.
    symlinkSync(other.dir, path.join(done.workspacePath!, 'encore'), 'junction');
    const { uncommitted, workspace } = await p.review(t);
    expect((await app.call('POST', `/api/workspaces/${workspace!.id}/clean`, { files: uncommitted.map((f) => f.path) })).status).toBeLessThan(300);
    expect(other.whole()).toBe(true);
    expect(git(done.workspacePath!, 'status', '--short')).toBe('');
  });

  it('is not followed by a tool, a simple read or a search', () => {
    const other = elsewhere();
    const cwd = tempDir();
    mkdirSync(path.join(cwd, 'src'));
    symlinkSync(other.dir, path.join(cwd, 'lien'), 'junction');
    symlinkSync(path.join(cwd, 'src'), path.join(cwd, 'dedans'), 'junction');
    const ask = (tool_name: string, tool_input: object) => verdict({ tool_name, tool_input }, { cwd, ports: [] });
    for (const file_path of ['lien/secret.txt', path.join(cwd, 'lien/nouveau.txt'), '/Windows/win.ini']) for (const tool of ['Read', 'Write', 'Edit']) expect(ask(tool, { file_path }), `${tool} ${file_path}`).toContain('hors de la copie');
    for (const command of ['cat lien/secret.txt', 'cd lien && cat secret.txt', 'ls ./lien', 'cat "lien/sous/b.txt"']) expect(ask('Bash', { command }), command).toContain('hors de la copie');
    for (const pattern of ['lien/**', '../**', path.join(other.dir, '**'), '/Windows/*', '{src,../x}/*', 'src/{a,lien/../../x}']) expect(ask('Glob', { pattern }), pattern).toContain('hors de la copie');
    for (const pattern of ['**/*.ts', 'src/{a,b}/*', path.join(cwd, 'src/**')]) expect(ask('Glob', { pattern }), pattern).toBeNull();
    for (const file_path of ['src/a.ts', 'dedans/a.ts', 'pas/encore/la.ts']) expect(ask('Write', { file_path }), file_path).toBeNull();
    for (const command of ['cat src/a.ts', 'ls dedans', 'git diff HEAD~1 -- src']) expect(ask('Bash', { command }), command).toBeNull();
  });
});

describe('preparing a copy with what an agent wrote', () => {
  /** Atlas works by itself: T-1 adds an install script and is approved, and T-2 starts from it. */
  async function second() {
    const app = await startApp();
    const p = await plan(app, { checks: [{ name: 'Tests', command: PREPARE }], setupCommand: PREPARE }, [{ title: 'INSTALLE' }, { title: 'Suite', after: [0] }]);
    await p.start();
    const [r] = await waiting(app, p.id);
    const t = p.ids[1]!;
    expect(r!.taskId).toBe(t.id); // T-1 started from the owner's own files: no question
    const [e] = await p.executions(t);
    return { app, p, t, e: e!, r: r! };
  }

  it('asks first, shows what changed, and starts nothing when refused', async () => {
    const { app, p, t, e, r } = await second();
    expect(r).toMatchObject({ command: PREPARE, purpose: expect.stringContaining('package.json, « postinstall » : node vole.js') });
    expect(r.purpose).not.toContain('vitest');
    await answer(app, r, { answer: 'refuse' });
    expect(await p.ended(e)).toMatchObject({ status: 'Failed', error: expect.stringContaining('refusé la commande de préparation'), files: [] });
    expect((await p.task(t)).status).toBe('Blocked');
  });

  it('goes on when allowed, and gives its place back when stopped', async () => {
    const { app, p, t, e, r } = await second();
    expect((await app.call('GET', '/api/runtime')).body.busySessions).toBe(0);
    await app.call('POST', `/api/executions/${e.id}/cancel`);
    expect((await p.ended(e)).status).toBe('Cancelled');
    expect((await answer(app, r, { answer: 'once' })).status).toBe(409);
    expect((await p.launch(t, { allowUnmerged: true })).status).toBe(201);
    const [again] = (await p.executions(t)).toSorted((a, b) => b.attempt - a.attempt);
    const [q] = await waiting(app, p.id);
    await answer(app, q!, { answer: 'once' });
    expect((await p.ended(again!)).status).toBe('Completed');
    expect((await app.call('GET', '/api/runtime')).body.busySessions).toBe(0);
  });

  it('sees every way to add a step, also before it is recorded', async () => {
    const dir = tempDir();
    const place = { gitDir: path.join(dir, '.git'), workTree: dir };
    const write = (file: string, value: object | string) => writeFileSync(path.join(dir, file), typeof value === 'string' ? value : JSON.stringify(value));
    git(dir, 'init', '-q', '-b', 'main');
    mkdirSync(path.join(dir, 'outils'));
    write('package.json', { scripts: { prepare: 'husky', test: 'vitest' }, dependencies: { a: '^1.0.0', b: 'git+https://example.com/b' } });
    write('outils/prepare.sh', 'npm ci');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'x');
    const owner = git(dir, 'rev-parse', 'HEAD');
    const steps = (command: string) => newInstallSteps(place, command, owner);
    write('package.json', { scripts: { prepare: 'husky', test: 'node x' }, dependencies: { a: '^2.0.0', b: 'git+https://example.com/b', c: 'latest', d: 'npm:e@1', f: 'file:./f' } });
    expect(await steps('npm ci')).toEqual([]);
    expect(await steps('npm ci && npm run test')).toEqual(['package.json, « test » : node x']);
    write('package.json', { scripts: { prepare: 'node y' }, devDependencies: { g: 'moi/g', h: 'https://example.com/h.tgz', i: 'file:i.tgz' } });
    write('.npmrc', 'registry=https://example.com');
    write('outils/package.json', { scripts: { install: 'node z' } });
    write('outils/prepare.sh', 'node w');
    expect((await steps('npm ci')).toSorted()).toEqual(['.npmrc', 'outils/package.json, « install » : node z', 'package.json, bibliothèque « g » : moi/g', 'package.json, bibliothèque « h » : https://example.com/h.tgz', 'package.json, bibliothèque « i » : file:i.tgz', 'package.json, « prepare » : node y'].toSorted());
    expect(await steps('sh outils\\prepare.sh')).toContain('outils/prepare.sh');
  });
});
