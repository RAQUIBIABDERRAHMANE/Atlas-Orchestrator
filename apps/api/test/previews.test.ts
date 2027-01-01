import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { PreviewState, Task } from '@atlas/shared';
import { expect, it } from 'vitest';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

type App = Awaited<ReturnType<typeof startApp>>;

/** A repository with these files, and a task an agent worked on. */
async function site(files: Record<string, string>, settings: object = {}) {
  const repo = tempDir();
  git(repo, 'init', '-q', '-b', 'main');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    writeFileSync(path.join(repo, name), text);
  }
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'init');
  const app = await startApp();
  const p = await setup(app, settings, repo);
  const t = await p.add('Le site');
  await p.run(t);
  const state = async () => (await app.call('GET', `/api/tasks/${t.id}/preview`)).body as PreviewState;
  const open = async (commit?: string) => app.call('POST', `/api/tasks/${t.id}/preview`, { commit: commit ?? (await state()).commit });
  return { app, p, t, state, open, copy: async () => (await p.review(t)).workspace!.path };
}
/** A path exactly as written, which fetch would tidy up. */
const raw = (url: string, file: string, headers: Record<string, string> = {}, method = 'GET') =>
  new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((done, fail) => {
    const { hostname, port, host } = new URL(url);
    request({ hostname, port, path: file, method, headers: { host, accept: 'text/html', ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => (text += d)).on('end', () => done({ status: res.statusCode!, text, headers: res.headers }));
    }).on('error', fail).end();
  });
const gone = (url: string) => raw(url, '/').then((r) => r.status === 410, () => true);
const built = (app: App, t: Task) => app.until(`/api/tasks/${t.id}/preview`, (s: PreviewState) => !!s.build?.endedAt && (s.build.status !== 'Passed' || !!s.url || !!s.problem)) as Promise<PreviewState>;

it('shows plain files at their own address, and nothing else of the disk', async () => {
  const s = await site({ 'index.html': '<h1>Accueil</h1>', 'a propos.html': 'À propos', 'blog/index.html': 'Blog', 'style.css': 'h1{}', '.env': 'SECRET', '.github/x.html': 'caché' });
  expect(await s.state()).toMatchObject({ possible: true, command: null, folder: '.', url: null, blocker: null });
  expect((await s.open('a'.repeat(40))).status).toBe(409);
  const { url } = (await s.open()).body as PreviewState;
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  const atlas = (s.app.app.getHttpServer().address() as AddressInfo).port;
  expect(new URL(url!).port).not.toBe(String(atlas));

  expect(await raw(url!, '/')).toMatchObject({ status: 200, text: '<h1>Accueil</h1>', headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' } });
  expect((await raw(url!, '/style.css')).headers['content-type']).toMatch(/^text\/css/);
  expect((await raw(url!, '/a%20propos')).text).toBe('À propos');
  expect(await raw(url!, '/blog')).toMatchObject({ status: 302, headers: { location: '/blog/' } });
  expect((await raw(url!, '/blog/')).text).toBe('Blog');
  // The page's own addresses lead to the page; a missing image stays missing.
  expect((await raw(url!, '/produits/12')).text).toBe('<h1>Accueil</h1>');
  expect((await raw(url!, '/produits/12.png', { accept: 'image/*' })).status).toBe(404);

  const copy = await s.copy();
  const outside = tempDir();
  writeFileSync(path.join(outside, 'secret.txt'), 'SECRET');
  symlinkSync(outside, path.join(copy, 'lien'), 'junction');
  for (const file of ['/.env', '/%2eenv', '/.git', '/.github/x.html', '/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/%2e%2e/secret.txt', '/..%5csecret.txt', '/lien/secret.txt', '/ENV~1', '/C:/Windows/win.ini', '/index.html::$DATA', '/%00', '/%'])
    expect((await raw(url!, file, { accept: '*/*' })).status, file).toBeGreaterThanOrEqual(400);
  expect((await raw(url!, '/', { host: 'evil.example' })).status).toBe(403);
  expect((await raw(url!, '/', {}, 'POST')).status).toBe(405);
  expect((await raw(url!, '/style.css', { 'service-worker': 'script' })).status).toBe(404);

  // The page cannot give orders to Atlas.
  const origin = url!.slice(0, -1);
  expect((await s.app.call('POST', '/api/projects', { name: 'x' }, { origin })).status).toBe(403);
  expect((await s.app.call('GET', '/api/projects', undefined, { origin })).status).toBe(403);

  expect(((await s.app.call('POST', `/api/tasks/${s.t.id}/preview/stop`)).body as PreviewState).url).toBe(null);
  expect(await gone(url!)).toBe(true);
}, 180_000);

it('builds the website first, without counting it as a check of the work', async () => {
  const build = "require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/index.html','Construit')";
  const s = await site({ 'index.html': 'Source', 'build.cjs': build, 'package.json': '{"scripts":{"build":"node build.cjs"}}', '.gitignore': 'dist\n' });
  expect(await s.state()).toMatchObject({ possible: true, command: 'npm run build', folder: null, isolated: true, build: null });
  // Its own command, so that the test does not depend on npm.
  const project = (await s.app.call('GET', `/api/projects/${s.p.id}`)).body;
  expect((await s.app.call('PATCH', `/api/projects/${s.p.id}`, { version: project.version, preview: { command: 'node build.cjs', folder: '' } })).status).toBe(200);
  expect((await s.open()).status).toBe(200);
  const done = await built(s.app, s.t);
  expect(done).toMatchObject({ folder: 'dist', problem: null, build: { status: 'Passed', isolated: true, notices: [] } });
  expect((await raw(done.url!, '/')).text).toBe('Construit');
  const review = await s.p.review(s.t);
  expect([review.checks, review.exceptions, review.uncommitted]).toEqual([[], [], []]);
  // Closed and opened again: the same commit needs no second build.
  await s.app.call('POST', `/api/tasks/${s.t.id}/preview/stop`);
  const again = (await s.open()).body as PreviewState;
  expect(again).toMatchObject({ url: expect.any(String), build: { id: done.build!.id } });

  // A new attempt changes the files: the preview closes by itself.
  await s.p.decide(s.t, 'Changes Requested', { feedback: 'Encore' });
  await s.p.run(s.t);
  expect(await gone(again.url!)).toBe(true);
  expect((await s.state()).url).toBe(null);
}, 180_000);

it('says why there is nothing to show', async () => {
  const library = await site({ 'package.json': '{"scripts":{"build":"tsc"}}' });
  expect(await library.state()).toMatchObject({ possible: false });

  const broken = await site({ 'x.txt': 'x' }, { preview: { command: 'node -e "process.exit(3)"', folder: 'dist' } });
  await broken.open();
  expect(await built(broken.app, broken.t)).toMatchObject({ url: null, build: { status: 'Failed', exitCode: 3 } });
  const signals = (await broken.app.call('GET', `/api/dashboard?projectId=${broken.p.id}`)).body.signals;
  expect(signals.filter((x: { kind: string }) => x.kind === 'check')).toEqual([]);

  const empty = await site({ 'x.txt': 'x' }, { preview: { command: 'node -e "0"', folder: null } });
  await empty.open();
  expect(await built(empty.app, empty.t)).toMatchObject({ url: null, build: { status: 'Passed' }, problem: expect.stringMatching(/index\.html/) });
  const project = (await empty.app.call('GET', `/api/projects/${empty.p.id}`)).body;
  for (const folder of ['../autre', 'C:\\Windows', '/etc', 'a/../../b']) expect((await empty.app.call('PATCH', `/api/projects/${empty.p.id}`, { version: project.version, preview: { command: null, folder } })).status, folder).toBe(400);
}, 180_000);
