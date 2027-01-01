// Drives the real trial application through the debugging port that only it has, with fake agents and data of its own:
//   node test/app.mjs [folder for screenshots]
// Needs: node build.mjs --test --no-installer. Leave the mouse alone at the top of the screen while it runs.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const NAME = 'Atlas Essai';
const folder = path.join(root, 'desktop/out/test/app');
const exe = path.join(folder, `${NAME}.exe`);
const engine = path.join(folder, 'engine');
const [web, api, port] = [4680, 4690, 4691];
const base = `http://127.0.0.1:${web}`;
const shots = process.argv[2] && path.resolve(process.argv[2]);
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(path.join(tmpdir(), 'atlas-desktop-'));
/** Only the trial application writes here. */
const settings = path.join(process.env.APPDATA, NAME);
rmSync(settings, { recursive: true, force: true });
const env = {
  ...process.env,
  LOCALAPPDATA: temp,
  ATLAS_CLAUDE_PATH: path.join(root, 'tools/fakes/claude.mjs'),
  ATLAS_CODEX_PATH: path.join(root, 'tools/fakes/codex.mjs'),
  ATLAS_SKILLS_HOME: path.join(temp, 'home'),
  // Its checks read the French interface, whatever Windows speaks.
  ATLAS_LANGUAGE: 'fr',
};
const database = path.join(temp, NAME, 'data/atlas.sqlite');
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

const check = (label, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(150)) if (await test()) return true;
  return false;
};
const seen = (locator, timeout = 20_000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const gone = (locator, timeout = 20_000) => locator.first().waitFor({ state: 'hidden', timeout }).then(() => true, () => false);
const call = async (method, url, body) => {
  const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
  return data;
};
const answers = (at) => fetch(`http://127.0.0.1:${at}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
const silent = () => until(async () => !(await answers(api)) && !(await answers(web)), 15_000);
const powershell = (command) => spawnSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).stdout.trim();
/** The programs started from the application's folder. */
const programs = () => powershell(`Get-CimInstance Win32_Process | ? { $_.Path -and $_.Path.StartsWith('${folder}') } | % { "$($_.ProcessId) $($_.Name)" }`).split(/\r?\n/).filter(Boolean);

const USER32 = `Add-Type -Name U -Namespace W -MemberDefinition '
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowW(string c, string t);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(long p);
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr w, uint f);
[DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr w, int i);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, int[] r);
[DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr w, int id);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr w, System.Text.StringBuilder t, int n);
[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr w, uint m, IntPtr a, IntPtr b);';`;
/** Reads the question of Windows' own window, and presses one of its buttons. */
const dialog = (yes) =>
  powershell(`${USER32} [Console]::OutputEncoding = [Text.Encoding]::UTF8
for ($i = 0; $i -lt 60; $i++) { $w = [W.U]::FindWindowW('#32770', '${NAME}'); if ($w -ne 0) { break }; Start-Sleep -Milliseconds 200 }
$t = New-Object Text.StringBuilder 2000; [void][W.U]::GetWindowTextW([W.U]::GetDlgItem($w, 0xFFFF), $t, 2000); $t.ToString()
[void][W.U]::PostMessageW($w, 0x111, [IntPtr]${yes ? 6 : 7}, [IntPtr]::Zero)`);
/** True when the island has the keyboard. */
const typing = () => powershell(`${USER32} $w = [W.U]::FindWindowW([NullString]::Value, '${NAME} · île'); "$($w -ne 0) $([W.U]::GetForegroundWindow() -eq $w)"`) !== 'True False';
/** Whether a click at this point of the screen would reach the island. */
const reached = (x, y) => powershell(`${USER32} [W.U]::GetAncestor([W.U]::WindowFromPoint(([long]${Math.round(y)} -shl 32) -bor ${Math.round(x)}), 2) -eq [W.U]::FindWindowW([NullString]::Value, '${NAME} · île')`) === 'True';
/** The island rightly stays away then. */
const covered = () =>
  powershell(`${USER32} Add-Type -AssemblyName System.Windows.Forms; $w = [W.U]::GetForegroundWindow(); $r = New-Object int[] 4; [void][W.U]::GetWindowRect($w, $r)
$s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $r[0] -le 0 -and $r[1] -le 0 -and $r[2] -ge $s.Width -and $r[3] -ge $s.Height -and ([W.U]::GetWindowLongW($w, -16) -band 0xC00000) -ne 0xC00000`) === 'True';
/** A black window over the whole screen, as a film: closes by itself. */
const film = () =>
  spawn('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms
$f = New-Object Windows.Forms.Form -Property @{ FormBorderStyle = 'None'; WindowState = 'Maximized'; TopMost = $true; BackColor = 'Black' }
$t = New-Object Windows.Forms.Timer -Property @{ Interval = 7000 }; $t.add_Tick({ $f.Close() }); $f.add_Shown({ $f.Activate(); $t.Start() }); [void]$f.ShowDialog()`], { stdio: 'ignore', windowsHide: true });

const opened = [];
async function launch(...args) {
  const started = Date.now();
  const child = spawn(exe, args, { env, stdio: 'ignore' });
  opened.push(child);
  const closed = new Promise((r) => child.on('exit', r));
  let browser;
  if (!(await until(async () => (browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null)), 60_000))) throw new Error('The application does not open.');
  const pages = () => browser.contexts().flatMap((c) => c.pages());
  const find = (island) => pages().find((p) => island === p.url().endsWith('/island'));
  await until(() => find(false));
  const page = find(false);
  page.setDefaultTimeout(30_000);
  const app = {
    page, pid: child.pid, started,
    /** Asking for nothing can be asked again: the page may be changing. */
    state: async (name = '', value) => {
      for (let turn = 0; ; turn++) {
        try {
          return await page.evaluate(([name, value]) => window.__TAURI_INTERNALS__.invoke('trial', { name, value }), [name, value]);
        } catch (error) {
          if (name || turn > 20) throw error;
          await wait(250);
        }
      }
    },
    island: async () => ((await until(() => find(true))) ? find(true) : null),
    closed: (ms = 60_000) => Promise.race([closed.then(() => true), wait(ms).then(() => false)]),
    quit: async () => {
      await app.state('quit').catch(() => {});
      return app.closed();
    },
    click: (n) => app.state('click', n).catch(() => {}),
    close: () => page.evaluate(() => void window.__TAURI_INTERNALS__.invoke('shortcut', { name: 'close' })),
  };
  return app;
}
// Looked at again and again: the blank page of the start gives its place, which ends a single wait.
const loaded = (page, where = '') => until(() => page.url().startsWith(base + where), 90_000);
const shot = async (page, name, more) => shots && page.screenshot({ path: path.join(shots, `${name}.png`), ...more });

const helpers = [];
try {
  if (!existsSync(exe)) throw new Error('First: node build.mjs --test --no-installer');
  if (covered()) throw new Error('A full-screen window is open: the island would stay hidden. Leave full screen, then start again.');
  if ((await answers(web)) || (await answers(api))) throw new Error('The ports of the trial version are in use.');

  // Another program on Atlas's address
  const other = createServer((_, res) => res.end('autre'));
  await new Promise((r) => other.listen(web, '127.0.0.1', r));
  const app = await launch();
  const { page } = app;
  check('a taken address is explained', await seen(page.getByText(`port ${web}`)));
  await shot(page, 'desktop-problem');
  other.closeAllConnections();
  await new Promise((r) => other.close(r));
  const foreign = [];
  page.on('request', (r) => !r.isNavigationRequest() && /^(https?|wss?):/.test(r.url()) && !r.url().startsWith(`${base}/`) && !/^http:\/\/(tauri|ipc)\.localhost\//.test(r.url()) && foreign.push(r.url()));
  const retried = Date.now();
  await page.getByRole('button', { name: 'Réessayer' }).click();
  check('it opens Atlas once the address is free', await loaded(page));
  console.log(`     (${Date.now() - retried} ms)`);
  check('the window shows Atlas', await seen(page.getByRole('link', { name: 'Réglages' })));
  check('its data have their own place', existsSync(database));
  check('it runs on its own Node', programs().filter((p) => p.endsWith('node.exe')).length === 2);
  check('the window is there, without the island', await until(async () => ((s) => s.window && !s.island)(await app.state()), 5000));

  // Settings of the application
  await page.goto(`${base}/settings`);
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'Application de bureau' }) });
  const login = panel.getByRole('switch', { name: /démarrage de Windows/ });
  const registered = () => spawnSync('reg', ['query', RUN, '/v', 'atlas.orchestrator.essai'], { encoding: 'utf8' }).stdout;
  check('the settings show the application', await seen(panel));
  check('it does not start with Windows by itself', !(await login.isChecked()) && !registered().includes('--hidden'));
  await panel.scrollIntoViewIfNeeded();
  await shot(page, 'desktop-settings');
  await panel.getByText('Ouvrir Atlas au démarrage de Windows').click();
  check('it can start with Windows, without a window', await until(() => registered().includes('--hidden')));
  await panel.getByText('Ouvrir Atlas au démarrage de Windows').click();
  check('and no longer', await until(() => !registered().includes('--hidden')));
  const refused = await page.evaluate(async () => {
    const ask = (name, args) => window.__TAURI_INTERNALS__.invoke(name, args).then(() => 'done', () => 'refused');
    return [Object.keys(window.atlasDesktop).length, await ask('island_open', { path: '/' }), await ask('plugin:window|create', { options: {} }), await ask('plugin:webview|internal_toggle_devtools'), await ask('plugin:event|listen', { event: 'x', target: { kind: 'Any' }, handler: 1 })];
  });
  check(`a page can only ask what it needs (${refused.join(', ')})`, refused[0] === 4 && refused.slice(1).every((r) => r === 'refused'));

  // Links
  await page.evaluate(() => void window.open('https://github.com/exemple/projet', '_blank'));
  await page.evaluate(() => void (location.href = 'https://example.com/'));
  check('outside links open in the browser', await until(async () => (await app.state()).sent.join() === 'https://github.com/exemple/projet,https://example.com/', 5000));
  check('the window stays on Atlas', page.url() === `${base}/settings`);
  await page.evaluate(() => void (location.href = 'file:///C:/Windows/win.ini'));
  await wait(500);
  check('a page cannot open files of the PC', page.url() === `${base}/settings` && (await app.state()).sent.length === 2);

  // An agent works while the window is closed, without the island first
  const repo = path.join(temp, 'repo');
  mkdirSync(repo);
  writeFileSync(path.join(repo, 'README.md'), '# Bureau\n');
  writeFileSync(path.join(repo, 'index.html'), '<!doctype html><title>Site</title><h1>Le site de l’agent</h1>');
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-qm', 'init']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
  const project = await call('POST', '/projects', { name: 'Bureau', repositoryPath: repo });
  const islandSwitch = panel.getByRole('switch', { name: /île/ });
  await panel.getByText(/Montrer l’île/).click();
  check('the island can be turned off', await until(async () => !(await islandSwitch.isChecked()) && !JSON.parse(readFileSync(path.join(settings, 'options.json'), 'utf8')).island, 5000));
  await page.goto(`${base}/projects/${project.id}/chat`);
  await page.getByRole('textbox', { name: 'Message à Atlas' }).fill('Bonjour depuis le bureau');
  await shot(page, 'desktop-window');
  await app.close();
  check('closing the window hides it', await until(async () => !(await app.state()).window, 5000));
  const alerts = async () => (await app.state()).alerts;
  check('it says once where Atlas went', await until(async () => (await alerts())[0]?.title.includes('près de l’horloge'), 5000));
  check('no island when it is turned off', !(await app.state()).island);
  const start = async (...titles) => {
    const tasks = [];
    for (const title of titles) tasks.push(await call('POST', `/projects/${project.id}/tasks`, { title, agent: 'claude', acceptanceCriteria: ['ok'] }));
    await call('POST', `/projects/${project.id}/plan/approve`, { tasks: tasks.map((t) => ({ id: t.id, version: t.version })), start: true });
    return tasks;
  };
  const alerted = async (title) => ((await until(async () => (await alerts()).some((a) => a.title === title), 60_000)) ? (await alerts()).findIndex((a) => a.title === title) : -1);
  const [question] = await start('Écran AUTORISE');
  const asked = await alerted(`T-${question.number} : l’agent attend ton accord`);
  check('the agent’s question gives an alert', asked > 0);
  await app.click(asked);
  check('a click on it opens the right page', (await loaded(page, `/projects/${project.id}/chat`)) && (await until(async () => (await app.state()).window, 5000)));
  // The fake agent asks twice.
  const allow = page.getByRole('button', { name: 'Autoriser une fois' });
  const requests = () => call('GET', '/commands');
  const [first] = await requests();
  await allow.first().click();
  await until(async () => (await requests()).some((r) => r.id !== first.id));
  await seen(page.locator('body'));
  await until(async () => !(await requests()).length || (await allow.first().click({ timeout: 1000 }).then(() => false, () => false)));
  await app.close();
  const finished = await alerted(`T-${question.number} est prête à relire`);
  check('finished work gives an alert', finished > 0);
  await app.click(finished);
  check('its click opens the task', await loaded(page, `/projects/${project.id}/tasks/${question.id}`));
  await shot(page, 'desktop-task');

  // The website of the agent, inside the window
  await page.goto(`${base}/projects/${project.id}/tasks/${question.id}/review`);
  await page.getByRole('button', { name: 'Voir le site' }).click();
  const site = page.frameLocator('iframe[title="Aperçu du site"]');
  check('the website of the agent shows in the window', await seen(site.getByRole('heading', { name: 'Le site de l’agent' })));
  const inner = page.frames().find((f) => /^http:\/\/127\.0\.0\.1:\d+\/$/.test(f.url()));
  const tried = await inner.evaluate(async () => {
    const inside = window.__TAURI_INTERNALS__;
    if (!inside) return ['none'];
    const ask = (name, args) => Promise.race([inside.invoke(name, args).then(() => 'done', () => 'refused'), new Promise((r) => setTimeout(() => r('no answer'), 4000))]);
    return [await ask('options'), await ask('change', { patch: { island: true } }), await ask('shortcut', { name: 'quit' }), await ask('logs')];
  });
  check(`that website can ask nothing of the application (${tried.join(', ')})`, !tried.includes('done'));
  const above = await inner.evaluate(() => { try { return String(top.document.title); } catch { return 'refused'; } });
  check('nor read the page of Atlas around it', above === 'refused');
  await inner.evaluate(() => { try { top.location.href = 'https://example.com/'; } catch { /* refused */ } });
  await wait(500);
  check('nor replace it', page.url().endsWith('/review') && (await app.state()).sent.length === 2);
  await shot(page, 'desktop-preview');
  check('Windows showed each alert', (await alerts()).every((a) => a.shown));

  // The island
  await page.goto(`${base}/settings`);
  await panel.getByText(/Montrer l’île/).click();
  await until(() => islandSwitch.isChecked());
  const told = (await alerts()).length;
  powershell(`${USER32} [W.U]::SetCursorPos(400, 700)`);
  await app.close();
  check('closing the window shows the island', await until(async () => (await app.state()).island, 15_000));
  const isle = await app.island();
  const size = (name) => seen(isle.locator(`[data-island="${name}"]`), 60_000);
  /** What shows of its window follows the shape of its page, at the top centre of the screen. */
  const fits = () =>
    until(async () => {
      const { place: p } = await app.state();
      const box = await isle.locator('[data-island]').boundingBox();
      return box && p.y === 0 && Math.abs(p.x + p.width / 2 - p.screen / 2) <= 2 && p.width >= box.width * p.scale - 2 && p.width <= (box.width + 80) * p.scale;
    }, 8000);
  check('it is small when nothing asks for the owner', (await size('pill')) && (await fits()));
  await shot(isle, 'island-pill', { omitBackground: true });
  const still = async () => String((await app.state()).place.window);
  const place = await still();
  const { place: small } = await app.state();
  const middle = small.x + small.width / 2;
  check('the mouse reaches it, and the windows behind just beside it', reached(middle, 20 * small.scale) && !reached(small.x - 10, 20 * small.scale) && !reached(middle, small.height + 30));
  const [command] = await start('Menu AUTORISE encore');
  check('a command to approve makes it large', (await size('command')) && (await fits()));
  await wait(400);
  await shot(isle, 'island-command', { omitBackground: true });
  check('it does not take the keyboard', !typing());
  await wait(800);
  const [one] = await requests();
  await isle.getByRole('button', { name: 'Autoriser une fois' }).click();
  check('one click allows the command', await until(async () => (await requests()).every((r) => r.id !== one.id)));
  check('the next one comes by itself', (await until(async () => (await requests()).length === 1)) && (await size('command')));
  await wait(1000);
  await isle.getByRole('button', { name: 'Autoriser une fois' }).click();
  check('it goes away once everything is answered', await gone(isle.locator('[data-island="command"]')));
  check('it says that the work is finished', await seen(isle.getByText(new RegExp(`T-${command.number}.*prête à relire`)), 60_000));
  await shot(isle, 'island-news', { omitBackground: true });
  check('then becomes small again', (await size('pill')) && (await fits()));
  check('Windows gives no second alert', (await alerts()).length === told || console.log((await alerts()).slice(told)));
  const point = (x, y) => powershell(`${USER32} [W.U]::SetCursorPos(${Math.round(x)}, ${Math.round(y)})`);
  // From here on, the page writes down its shape at each of its frames.
  await isle.evaluate(() => {
    window.shapes = [];
    const look = () => {
      const r = document.querySelector('[data-island]')?.getBoundingClientRect();
      if (r) window.shapes.push([r.left + r.width / 2 - innerWidth / 2, r.width]);
      if (window.shapes) requestAnimationFrame(look);
    };
    look();
  });
  point(middle, 20 * small.scale);
  check('pointing at it shows more', (await size('list')) && (await fits()));
  await wait(600);
  point(400, 700);
  check('leaving it makes it small again', (await size('pill')) && (await fits()));
  await wait(600);
  const shapes = await isle.evaluate(() => [window.shapes, (window.shapes = null)][0]);
  const widths = shapes.map(([, w]) => w);
  check('it stays in the middle while it changes', shapes.every(([off]) => Math.abs(off) <= 1));
  check('it passes by sizes in between, and never goes too far', new Set(widths.map(Math.round)).size > 12 && Math.max(...widths) <= 341 && Math.min(...widths) >= widths.at(-1) - 1);
  check('its window never moves', (await still()) === place);
  await isle.locator('[data-island]').hover();
  await size('list');
  await shot(isle, 'island-list', { omitBackground: true });
  const over = film();
  const ended = new Promise((r) => over.on('exit', r));
  check('it hides under a film', await until(async () => !(await app.state()).island, 6500));
  await ended;
  check('and comes back after it', await until(async () => (await app.state()).island, 8000));
  await isle.mouse.move(1, 200);
  await isle.locator('[data-island]').hover();
  await size('list');
  await isle.getByRole('button', { name: /^Voir ce qui t’attend/ }).click();
  check('a click in it opens Atlas, and it goes away', await until(async () => ((s) => s.window && !s.island)(await app.state()), 8000));
  check('what the pages asked stayed on this PC', !foreign.length || console.log(foreign));

  // A second start, and Atlas cut off
  await app.close();
  await until(async () => !(await app.state()).window);
  const second = spawnSync(exe, [], { env, timeout: 30_000 });
  check('a second start shows the first window', second.status === 0 && (await until(async () => (await app.state()).window, 5000)));
  const before = (await app.state()).engine[0];
  process.kill(before);
  check('Atlas starts again after a crash', (await until(async () => ((e) => e.length === 2 && e[0] !== before)((await app.state()).engine) && (await answers(web)), 40_000)) && (await call('GET', '/projects')).length === 1);

  // Leaving while an agent works
  const [slow] = await start('Travail LENT');
  check('an agent works', await until(async () => (await call('GET', '/executions?active=true')).executions.some((e) => e.taskId === slow.id && e.status === 'Running'), 60_000));
  check('the icon says it', await until(async () => (await app.state()).icon === '1 agent travaille', 10_000));
  const speak = async (language) => call('PATCH', '/settings', { version: (await call('GET', '/settings')).version, language });
  await speak('en');
  check('the icon follows the language of Atlas', await until(async () => (await app.state()).icon === '1 agent is working', 10_000));
  await app.state('quit');
  check('and so does the question of Windows', dialog(false).startsWith('An agent is working.'));
  await speak('fr');
  await until(async () => (await app.state()).icon === '1 agent travaille', 10_000);
  await app.state('quit');
  check('leaving warns that an agent works', dialog(false).startsWith('Un agent travaille.'));
  await wait(1000);
  check('« Non » leaves everything as it is', (await answers(web)) && (await call('GET', '/executions?active=true')).executions.length === 1);
  await app.state('quit');
  dialog(true);
  check('« Oui » closes', await app.closed());
  check('nothing of it still runs', (await silent()) && (await until(() => !programs().length, 10_000)));
  const sql = new DatabaseSync(database, { readOnly: true });
  check('the agent’s end is written down', sql.prepare('SELECT count(*) AS n FROM executions WHERE ended_at IS NULL').get().n === 0);
  sql.close();

  // Started with Windows, then cut off
  const hidden = await launch('--hidden');
  check('with Windows, it starts without a window', (await loaded(hidden.page)) && !(await hidden.state()).window);
  console.log(`     (ready in ${Date.now() - hidden.started} ms)`);
  check('only the island shows', await until(async () => (await hidden.state()).island, 15_000));
  process.kill(hidden.pid);
  check('when it is cut off, Atlas stops too', (await silent()) && (await until(() => !programs().some((p) => p.endsWith('node.exe')), 15_000)));

  // Another Atlas already runs
  const alone = (args, more) => {
    const child = spawn(path.join(engine, 'node.exe'), args, { cwd: engine, env: { ...env, ATLAS_DB_PATH: path.join(temp, 'autre/atlas.sqlite'), ATLAS_WORKTREES_PATH: path.join(temp, 'autre/w'), ATLAS_API_PORT: api, ATLAS_WEB_PORT: web, PORT: web, HOSTNAME: '127.0.0.1', NODE_ENV: 'production', ...more }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    helpers.push(child);
    return child;
  };
  alone(['api/apps/api/dist/main.js']);
  await until(() => answers(api));
  const guest = launch(); // the website of the other one comes a little later
  await wait(1500);
  alone(['web.mjs']);
  const joined = await guest;
  check('it joins an Atlas that already runs', (await loaded(joined.page)) && !(await joined.state()).engine.length);
  check('with its data', !(await call('GET', '/projects')).length);
  check('it leaves that Atlas running', (await joined.quit()) && (await answers(api)) && (await answers(web)));

  // The installer closes it this way
  helpers.splice(0).forEach((c) => c.kill());
  await silent();
  const last = await launch();
  await loaded(last.page);
  const code = await new Promise((r) => spawn(exe, ['--quit'], { env, stdio: 'ignore' }).on('exit', r));
  check('the installer can close it', code === 0 && (await last.closed(1000)) && (await silent()));
  check('a real Atlas was never touched', !readFileSync(path.join(settings, 'logs/atlas.log'), 'utf8').includes('4610'));
} catch (error) {
  console.error(error);
  if (existsSync(database)) console.error(new DatabaseSync(database, { readOnly: true }).prepare('SELECT command, status, created_at, answered_at FROM command_requests').all());
  process.exitCode = 1;
  for (const name of ['atlas', 'site']) {
    try {
      console.error(readFileSync(path.join(settings, `logs/${name}.log`), 'utf8').slice(-1500));
    } catch {
      // none
    }
  }
} finally {
  for (const child of [...helpers, ...opened]) child.kill();
  await silent();
  await wait(1500);
  execFileSync('reg', ['delete', 'HKCU\\Software\\Classes\\AppUserModelId\\atlas.orchestrator.essai', '/f'], { stdio: 'ignore' });
  for (const dir of [temp, settings]) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (error) {
      check(`${dir} is cleaned (${error.code})`, false);
    }
  }
  process.exit();
}
