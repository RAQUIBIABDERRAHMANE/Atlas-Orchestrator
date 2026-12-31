// Installs the trial application for real, uses it, installs over it while it runs, and removes it: node test/install.mjs
// Needs: node build.mjs --test. The real Atlas and its data must not change.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

const NAME = 'Atlas Essai';
const { LOCALAPPDATA, APPDATA } = process.env;
const dist = path.resolve(import.meta.dirname, '../out/test/dist');
const setup = path.join(dist, readdirSync(dist).find((f) => /Setup.*\.exe$/.test(f)) ?? 'none');
const data = path.join(LOCALAPPDATA, NAME);
const settings = path.join(APPDATA, NAME);
const menu = path.join(APPDATA, 'Microsoft/Windows/Start Menu/Programs', `${NAME}.lnk`);
const base = 'http://127.0.0.1:4680/api';
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

const check = (label, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(300)) if (await test()) return true;
  return false;
};
const up = () => fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
const call = async (method, url, body) => (await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const powershell = (command) => spawnSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).stdout.trim();
/** Names, sizes and dates: enough to see that nothing was written. */
const state = (dir) => (existsSync(dir) ? readdirSync(dir).map((f) => [f, statSync(path.join(dir, f)).mtimeMs]).join() : 'none');
const startup = () => spawnSync('reg', ['query', RUN], { encoding: 'utf8' }).stdout;
const installed = () => powershell(`(Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | ? { $_.DisplayName -like '${NAME}*' }).UninstallString`);
const programs = () => powershell(`(Get-Process '${NAME}', node -ErrorAction SilentlyContinue | ? { $_.Path -like '${folder}*' }).Id`).split(/\s+/).filter(Boolean);
/** As the owner does: Windows gives it its own environment, not the one of this terminal. */
const open = () => execFileSync(path.join(process.env.SystemRoot, 'explorer.exe'), [menu], { stdio: 'ignore' });
const start = () => {
  try {
    open();
  } catch {
    // explorer.exe always answers 1
  }
  return until(up);
};

if (!existsSync(setup)) throw new Error('First: node build.mjs --test');
if (installed() || existsSync(data) || (await up())) throw new Error('A trial version is already there.');
let folder = '';
const real = [path.join(LOCALAPPDATA, 'Atlas'), path.join(APPDATA, 'Atlas')];
const before = { real: real.map(state).join(), startup: startup() };
try {
  const from = Date.now();
  check('it installs without administrator rights', spawnSync(setup, ['/S']).status === 0);
  console.log(`     (${Math.round((Date.now() - from) / 1000)} s, installer ${Math.round(statSync(setup).size / 1e6)} MB)`);
  const remove = installed();
  folder = path.dirname(/"([^"]+)"/.exec(remove)?.[1] ?? '');
  check('Windows lists it among its applications', folder.startsWith(LOCALAPPDATA));
  check('the Start menu has it', existsSync(menu));

  check('it opens from the Start menu', await start());
  const agents = await call('GET', '/agents');
  for (const a of agents.filter((x) => ['claude', 'codex'].includes(x.id))) {
    const checked = await call('POST', `/agents/${a.id}/check`);
    const lines = (checked.diagnostics ?? checked.checks ?? []).map((d) => `${d.label} ${d.ok}`);
    check(`${a.name} is found from there (${checked.status ?? ''} ${lines.join(', ')})`, lines.length > 0 && !lines.some((l) => l.endsWith('false')));
  }
  await call('POST', '/projects', { name: 'Gardé' });
  execFileSync('reg', ['add', RUN, '/v', 'atlas.orchestrator.essai', '/d', 'essai', '/f'], { stdio: 'ignore' });

  // With its window this time, as the owner runs it.
  const first = programs();
  check('a new version installs over the one that runs', spawnSync(setup, []).status === 0);
  check('it opens by itself at the end', (await until(up)) && !programs().some((p) => first.includes(p)));
  check('the data are still there', (await call('GET', '/projects')).some((p) => p.name === 'Gardé'));
  check('it still opens with Windows if that was chosen', startup().includes('atlas.orchestrator.essai'));

  spawnSync(path.join(folder, `Uninstall ${NAME}.exe`), ['/S']);
  check('it can be removed while it runs', (await until(() => !existsSync(path.join(folder, `${NAME}.exe`)))) && !(await up()));
  check('Windows no longer lists it', await until(() => !installed(), 90_000));
  check('nothing is left in the menus or at startup', !existsSync(menu) && startup() === before.startup);
  check('no copy of the installer is left', !readdirSync(LOCALAPPDATA).some((f) => /^atlas-essai/.test(f)) && !existsSync(folder));
  check('the owner’s data stay', existsSync(path.join(data, 'data/atlas.sqlite')));
} finally {
  const left = installed();
  if (left) spawnSync(path.join(folder, `Uninstall ${NAME}.exe`), ['/S']);
  await until(async () => !(await up()) && !installed(), 30_000);
  check('the real Atlas was not touched', real.map(state).join() === before.real);
  await wait(2000);
  for (const dir of [data, settings]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
