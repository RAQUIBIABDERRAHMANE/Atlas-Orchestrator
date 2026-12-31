// Drives the packaged trial application, with fake agents and data of its own: node test/app.mjs [folder for screenshots]
// Needs: node build.mjs --test
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { _electron } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const folder = path.join(root, 'desktop/out/test/dist/win-unpacked');
const exe = path.join(folder, 'Atlas Essai.exe');
const engine = path.join(folder, 'resources/engine');
const [web, api] = [4680, 4690];
const base = `http://127.0.0.1:${web}`;
const shots = process.argv[2] && path.resolve(process.argv[2]);
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(path.join(tmpdir(), 'atlas-desktop-'));
/** Only the trial application writes here. */
const settings = path.join(process.env.APPDATA, 'Atlas Essai');
rmSync(settings, { recursive: true, force: true });
const env = {
  ...process.env,
  LOCALAPPDATA: temp,
  ATLAS_CLAUDE_PATH: path.join(root, 'tools/fakes/claude.mjs'),
  ATLAS_CODEX_PATH: path.join(root, 'tools/fakes/codex.mjs'),
  ATLAS_SKILLS_HOME: path.join(temp, 'home'),
};
const database = path.join(temp, 'Atlas Essai/data/atlas.sqlite');
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

const check = (label, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await test()) return true;
  return false;
};
const call = async (method, url, body) => {
  const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
  return data;
};
const answers = (port) => fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
const silent = () => until(async () => !(await answers(api)) && !(await answers(web)), 15_000);
/** The programs started from the application's folder. */
const programs = () => {
  const list = spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | ? { $_.Path -and $_.Path.StartsWith('${folder}') } | % { "$($_.ProcessId) $($_.Name)" }`], { encoding: 'utf8' }).stdout;
  return list.trim().split(/\r?\n/).filter(Boolean);
};

const opened = [];
async function launch(...args) {
  const started = Date.now();
  const app = await _electron.launch({ executablePath: exe, args, env, timeout: 60_000 });
  // Playwright starts it through a shell: this is the application itself.
  const pid = await app.evaluate(() => process.pid);
  opened.push(pid);
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  return { app, page, pid, started };
}
const loaded = (page, where = '') => page.waitForURL((u) => u.href.startsWith(base + where), { timeout: 90_000 }).then(() => true, () => false);
const quit = async (app) => {
  const closed = app.waitForEvent('close', { timeout: 60_000 }).then(() => true, () => false);
  await app.evaluate(() => void globalThis.atlasTrial.quit()).catch(() => {});
  return closed;
};
const shot = async (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });

const helpers = [];
try {
  if (!existsSync(exe)) throw new Error('First: node build.mjs --test');
  if ((await answers(web)) || (await answers(api))) throw new Error('The ports of the trial version are in use.');

  // Another program on Atlas's address
  const other = createServer((_, res) => res.end('autre'));
  await new Promise((r) => other.listen(web, '127.0.0.1', r));
  const { app, page, started } = await launch();
  check('a taken address is explained', await page.getByText(`port ${web}`).waitFor().then(() => true, () => false));
  await shot(page, 'desktop-problem');
  other.closeAllConnections();
  await new Promise((r) => other.close(r));
  await page.getByRole('button', { name: 'Réessayer' }).click();
  check('it opens Atlas once the address is free', await loaded(page));
  console.log(`     (${Date.now() - started} ms in all)`);
  check('the window shows Atlas', await page.getByRole('link', { name: 'Réglages' }).first().waitFor().then(() => true, () => false));
  check('its data have their own place', existsSync(database));
  check('it runs on its own Node', programs().filter((p) => p.endsWith('node.exe')).length === 2);
  await app.evaluate(({ session, shell, app: a }) => {
    globalThis.seen = { outside: [], foreign: [], permissions: 0 };
    shell.openExternal = async (url) => void globalThis.seen.outside.push(url);
    session.defaultSession.webRequest.onBeforeRequest((d, done) => {
      if (/^(https?|wss?):/.test(d.url) && !d.url.startsWith('http://127.0.0.1:4680/')) globalThis.seen.foreign.push(d.url);
      done({});
    });
    a.on('render-process-gone', (_, __, d) => globalThis.seen.outside.push(`crash ${d.reason}`));
  });
  const seen = () => app.evaluate(() => globalThis.seen);

  // Settings of the application
  await page.goto(`${base}/settings`);
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Application de bureau' }) });
  const login = panel.getByRole('switch', { name: /démarrage de Windows/ });
  const registered = () => spawnSync('reg', ['query', RUN, '/v', 'atlas.orchestrator.essai'], { encoding: 'utf8' }).stdout;
  check('the settings show the application', await panel.waitFor().then(() => true, () => false));
  check('it does not start with Windows by itself', !(await login.isChecked()) && !registered().includes('--hidden'));
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'desktop-settings');
  await panel.getByText('Ouvrir Atlas au démarrage de Windows').click();
  check('it can start with Windows, without a window', await until(() => registered().includes('--hidden')));
  await panel.getByText('Ouvrir Atlas au démarrage de Windows').click();
  check('and no longer', await until(() => !registered().includes('--hidden')));
  check('a page sees nothing of the PC', await page.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined' && Object.keys(window.atlasDesktop).length === 4));

  // Links
  await page.evaluate(() => void window.open('https://github.com/exemple/projet', '_blank'));
  await page.evaluate(() => void (location.href = 'https://example.com/'));
  check('outside links open in the browser', await until(async () => (await seen()).outside.length === 2, 5000));
  check('the window stays on Atlas', page.url() === `${base}/settings` && app.windows().length === 1);
  await page.evaluate(() => void (location.href = 'file:///C:/Windows/win.ini'));
  await wait(500);
  check('a page cannot open files of the PC', page.url() === `${base}/settings` && (await seen()).outside.length === 2);
  check('copying works', await page.evaluate(() => navigator.clipboard.writeText('atlas').then(() => true, () => false)));

  // An agent works while the window is closed
  const repo = path.join(temp, 'repo');
  mkdirSync(repo);
  writeFileSync(path.join(repo, 'README.md'), '# Bureau\n');
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-qm', 'init']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const project = await call('POST', '/projects', { name: 'Bureau', repositoryPath: repo });
  await page.goto(`${base}/projects/${project.id}/chat`);
  await page.getByRole('textbox', { name: 'Message à Atlas' }).fill('Bonjour depuis le bureau');
  await shot(page, 'desktop-window');
  const visible = () => app.evaluate(() => globalThis.atlasTrial.window().isVisible());
  await app.evaluate(() => globalThis.atlasTrial.window().close());
  check('closing the window hides it', await until(async () => !(await visible()), 5000));
  const alerts = () => app.evaluate(() => (globalThis.atlasTrial.alerts ?? []).map(({ title, body }) => ({ title, body })));
  check('it says once where Atlas went', (await alerts())[0]?.title.includes('près de l’horloge'));
  const start = async (...titles) => {
    const tasks = [];
    for (const title of titles) tasks.push(await call('POST', `/projects/${project.id}/tasks`, { title, agent: 'claude', acceptanceCriteria: ['ok'] }));
    await call('POST', `/projects/${project.id}/plan/approve`, { tasks: tasks.map((t) => ({ id: t.id, version: t.version })), start: true });
    return tasks;
  };
  const [question] = await start('Écran AUTORISE');
  check('the agent’s question gives an alert', await until(async () => (await alerts()).some((a) => a.title === `T-${question.number} : l’agent attend ton accord`), 60_000));
  await app.evaluate(() => globalThis.atlasTrial.alerts.at(-1).click());
  check('a click on it opens the right page', (await loaded(page, `/projects/${project.id}/chat`)) && (await visible()));
  await page.getByRole('button', { name: 'Toujours autoriser cette commande' }).first().click();
  await app.evaluate(() => globalThis.atlasTrial.window().close());
  check('finished work gives an alert', await until(async () => (await alerts()).some((a) => a.title === `T-${question.number} est prête à relire`), 60_000));
  await app.evaluate(() => globalThis.atlasTrial.alerts.at(-1).click());
  check('its click opens the task', await loaded(page, `/projects/${project.id}/tasks/${question.id}`));
  await shot(page, 'desktop-task');
  check('Windows showed each alert', await until(() => app.evaluate(() => globalThis.atlasTrial.alerts.every((a) => a.shown)), 5000));
  check('what the page asked stayed on this PC', !(await seen()).foreign.length || console.log((await seen()).foreign));

  // A second start, and Atlas cut off
  await app.evaluate(() => globalThis.atlasTrial.window().hide());
  const second = spawnSync(exe, [], { env, timeout: 30_000 });
  check('a second start shows the first window', second.status === 0 && (await until(visible, 5000)));
  const before = await app.evaluate(() => globalThis.atlasTrial.engine.api.pid);
  process.kill(before);
  check('Atlas starts again after a crash', (await until(async () => (await app.evaluate(() => globalThis.atlasTrial.engine.api?.pid ?? 0)) > 0 && (await app.evaluate(() => globalThis.atlasTrial.engine.api?.pid)) !== before && (await answers(web)), 40_000)) && (await call('GET', '/projects')).length === 1);

  // Leaving while an agent works
  const [slow] = await start('Travail LENT');
  check('an agent works', await until(async () => (await call('GET', '/executions?active=true')).executions.some((e) => e.taskId === slow.id && e.status === 'Running'), 60_000));
  await app.evaluate(({ dialog }) => {
    globalThis.asked = [];
    dialog.showMessageBox = async (_, o) => (globalThis.asked.push(`${o.message} ${o.detail}`), { response: globalThis.asked.length > 1 ? 0 : 1 });
  });
  await app.evaluate(() => globalThis.atlasTrial.quit());
  check('leaving warns that an agent works', (await app.evaluate(() => globalThis.asked))[0]?.startsWith('Un agent travaille.'));
  check('« Annuler » leaves everything as it is', (await answers(web)) && (await call('GET', '/executions?active=true')).executions.length === 1);
  check('« Quitter » closes', await quit(app));
  check('nothing of it still runs', (await silent()) && (await until(() => !programs().length, 10_000)));
  const sql = new DatabaseSync(database, { readOnly: true });
  check('the agent’s end is written down', sql.prepare('SELECT count(*) AS n FROM executions WHERE ended_at IS NULL').get().n === 0);
  sql.close();

  // Started with Windows, then cut off
  const hidden = await launch('--hidden');
  check('with Windows, it starts without a window', (await loaded(hidden.page)) && !(await hidden.app.evaluate(() => globalThis.atlasTrial.window().isVisible())));
  console.log(`     (ready in ${Date.now() - hidden.started} ms)`);
  process.kill(hidden.pid);
  check('when it is cut off, Atlas stops too', (await silent()) && (await until(() => !programs().some((p) => p.endsWith('node.exe')), 15_000)));

  // Another Atlas already runs
  const alone = (args, more) => {
    const child = spawn(path.join(engine, 'node.exe'), args, { cwd: engine, env: { ...env, ATLAS_DB_PATH: path.join(temp, 'autre/atlas.sqlite'), ATLAS_WORKTREES_PATH: path.join(temp, 'autre/w'), ATLAS_API_PORT: api, ATLAS_WEB_PORT: web, PORT: web, HOSTNAME: '127.0.0.1', NODE_ENV: 'production', ...more }, stdio: 'ignore', windowsHide: true });
    helpers.push(child);
    return child;
  };
  alone(['api/apps/api/dist/main.js']);
  await until(() => answers(api));
  const guest = launch(); // the website of the other one comes a little later
  await wait(1500);
  alone(['web.mjs']);
  const joined = await guest;
  check('it joins an Atlas that already runs', (await loaded(joined.page)) && !(await joined.app.evaluate(() => globalThis.atlasTrial.engine.own)));
  check('with its data', !(await call('GET', '/projects')).length);
  check('it leaves that Atlas running', (await quit(joined.app)) && (await answers(api)) && (await answers(web)));

  // The installer closes it this way
  helpers.splice(0).forEach((c) => c.kill());
  await silent();
  const last = await launch();
  await loaded(last.page);
  const closing = last.app.waitForEvent('close', { timeout: 60_000 }).then(() => true, () => false);
  const asked = spawn(exe, ['--quit'], { env, stdio: 'ignore' });
  const code = await new Promise((r) => asked.on('exit', r));
  check('the installer can close it', code === 0 && (await closing) && (await silent()));
  check('a real Atlas was never touched', !readFileSync(path.join(settings, 'logs/atlas.log'), 'utf8').includes('4610'));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  for (const name of ['atlas', 'site']) {
    try {
      console.error(readFileSync(path.join(settings, `logs/${name}.log`), 'utf8').slice(-1500));
    } catch {
      // none
    }
  }
} finally {
  helpers.forEach((c) => c.kill());
  for (const pid of opened) {
    try {
      process.kill(pid);
    } catch {
      // closed
    }
  }
  await silent();
  await wait(1000);
  for (const dir of [temp, settings]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (error) {
      check(`${dir} is cleaned (${error.code})`, false);
    }
  }
}
