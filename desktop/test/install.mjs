// Installs the trial application for real, uses it, installs over it while it runs, and removes it:
//   node test/install.mjs [folder to install in] [installer of the version before, made with Electron]
// Needs: node build.mjs --test. The real Atlas and its data must not change.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const powershell = (command) => spawnSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).stdout.trim();
/** Where a shortcut leads. */
const leads = (link) => powershell(`(New-Object -ComObject WScript.Shell).CreateShortcut('${link}').TargetPath`);

const NAME = 'Atlas Essai';
const ID = 'atlas.orchestrator.essai';
const { LOCALAPPDATA, APPDATA } = process.env;
const out = path.resolve(import.meta.dirname, '../out/test');
const setup = path.join(out, readdirSync(out).find((f) => /Setup.*\.exe$/.test(f)) ?? 'none');
const [place, before] = process.argv.slice(2).map((p) => path.resolve(p));
const folder = place ?? path.join(LOCALAPPDATA, 'Programs', NAME);
const data = path.join(LOCALAPPDATA, NAME);
const settings = path.join(APPDATA, NAME);
const menu = path.join(APPDATA, 'Microsoft/Windows/Start Menu/Programs', `${NAME}.lnk`);
const desk = path.join(powershell("[Environment]::GetFolderPath('Desktop')"), `${NAME}.lnk`);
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
/** Names, sizes and dates: enough to see that nothing was written. */
const state = (dir) => (existsSync(dir) ? readdirSync(dir).map((f) => [f, statSync(path.join(dir, f)).mtimeMs]).join() : 'none');
const startup = () => spawnSync('reg', ['query', RUN], { encoding: 'utf8' }).stdout;
/** Every line of Windows' list of applications that is ours. */
const listed = () => powershell(`Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | ? { $_.DisplayName -like '${NAME}*' } | % { $_.UninstallString }`).split(/\r?\n/).filter(Boolean);
const programs = () => powershell(`(Get-Process '${NAME}', node -ErrorAction SilentlyContinue | ? { $_.Path -like '${folder}*' }).Id`).split(/\s+/).filter(Boolean);
/** As the owner does: Windows gives it its own environment, not the one of this terminal. */
const open = () => {
  try {
    execFileSync(path.join(process.env.SystemRoot, 'explorer.exe'), [menu], { stdio: 'ignore' });
  } catch {
    // explorer.exe always answers 1
  }
  return until(up);
};
/** The folder is the last argument, without quotes: this is how such installers read it. */
const install = (file, silent, where = place) =>
  spawnSync(`"${file}"${silent ? ' /S' : ''}${where ? ` /D=${where}` : ''}`, { shell: true, windowsVerbatimArguments: true }).status;
const kept = async () => (await call('GET', '/projects')).some((p) => p.name === 'Gardé');

if (!existsSync(setup)) throw new Error('First: node build.mjs --test');
if (listed().length || existsSync(data) || existsSync(folder) || (await up())) throw new Error('A trial version is already there.');
const real = [path.join(LOCALAPPDATA, 'Atlas'), path.join(APPDATA, 'Atlas')];
const start = { real: real.map(state).join(), startup: startup() };
try {
  if (before) {
    check('the version before installs', install(before, true) === 0 && existsSync(path.join(folder, 'resources/app.asar')));
    check('it opens', await open());
    await call('POST', '/projects', { name: 'Gardé' });
    execFileSync('reg', ['add', RUN, '/v', ID, '/d', 'ancien', '/f'], { stdio: 'ignore' });
    writeFileSync(path.join(settings, 'options.json'), JSON.stringify({ alerts: false, told: true, maximized: false }));
  }
  const from = Date.now();
  // Over the version before, nobody says where: it has to find it.
  check(before ? 'the new one replaces it while it runs' : 'it installs without administrator rights', install(setup, true, before ? undefined : place) === 0);
  console.log(`     (${Math.round((Date.now() - from) / 1000)} s, installer ${Math.round(statSync(setup).size / 1e6)} MB)`);
  if (before) {
    check('in the same folder', existsSync(path.join(folder, 'config.json')));
    check('nothing is left of the version before', !existsSync(path.join(folder, 'resources')) && readdirSync(folder).sort().join() === [`${NAME}.exe`, `Uninstall ${NAME}.exe`, 'LICENSES.txt', 'config.json', 'engine', 'icon.png'].sort().join());
    check('it still opens with Windows, at its own address', startup().includes(`"${path.join(folder, `${NAME}.exe`)}" --hidden`));
  }
  check('Windows lists it once among its applications', listed().length === 1 && listed()[0] === `"${path.join(folder, `Uninstall ${NAME}.exe`)}"`);
  check('the Start menu has it', existsSync(menu) && leads(menu) === path.join(folder, `${NAME}.exe`));
  check('and the desktop', existsSync(desk) && leads(desk) === path.join(folder, `${NAME}.exe`));

  check('it opens from the Start menu', await open());
  if (before) {
    check('the data and the choices are kept', (await kept()) && JSON.parse(readFileSync(path.join(settings, 'options.json'), 'utf8')).alerts === false);
  }
  const agents = await call('GET', '/agents');
  for (const a of agents.filter((x) => ['claude', 'codex'].includes(x.id))) {
    const checked = await call('POST', `/agents/${a.id}/check`);
    const lines = (checked.diagnostics ?? checked.checks ?? []).map((d) => `${d.label} ${d.ok}`);
    check(`${a.name} is found from there (${checked.status ?? ''} ${lines.join(', ')})`, lines.length > 0 && !lines.some((l) => l.endsWith('false')));
  }
  if (!before) await call('POST', '/projects', { name: 'Gardé' });
  execFileSync('reg', ['add', RUN, '/v', ID, '/d', 'essai', '/f'], { stdio: 'ignore' });

  rmSync(desk, { force: true }); // the owner does not want it there
  // With its window this time, as the owner runs it, and without saying where.
  const first = programs();
  check('a new version installs over the one that runs', install(setup, false, null) === 0);
  check('it opens by itself at the end', (await until(up)) && !programs().some((p) => first.includes(p)));
  check('the data are still there', await kept());
  check('a shortcut taken off the desktop does not come back', !existsSync(desk) && existsSync(menu));
  check('it still opens with Windows if that was chosen', startup().includes(`"${path.join(folder, `${NAME}.exe`)}" --hidden`));

  spawnSync(path.join(folder, `Uninstall ${NAME}.exe`), ['/S']);
  check('it can be removed while it runs', (await until(() => !existsSync(path.join(folder, `${NAME}.exe`)))) && !(await up()));
  check('Windows no longer lists it', await until(() => !listed().length, 90_000));
  check('nothing is left in the menus or at startup', !existsSync(menu) && startup() === start.startup);
  check('its folder is gone', await until(() => !existsSync(folder), 10_000));
  check('the owner’s data stay', existsSync(path.join(data, 'data/atlas.sqlite')));
} finally {
  const left = path.join(folder, `Uninstall ${NAME}.exe`);
  if (existsSync(left)) spawnSync(left, ['/S']);
  await until(async () => !(await up()) && !listed().length, 30_000);
  spawnSync('reg', ['delete', RUN, '/v', ID, '/f']);
  check('the real Atlas was not touched', real.map(state).join() === start.real);
  await wait(2000);
  for (const dir of [data, settings]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
