// Builds Atlas for Windows: node build.mjs [--test] [--no-installer] [--app-only]
// --test makes « Atlas Essai », with its own name, ports, settings and data, to try the application beside a real Atlas.
// --app-only keeps the Atlas of the last build, and only remakes the application around it.
// Needs Rust (https://rustup.rs) with the C++ Build Tools of Microsoft.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const here = import.meta.dirname;
const root = path.resolve(here, '..');
const trial = process.argv.includes('--test');
const installer = !process.argv.includes('--no-installer');
const appOnly = process.argv.includes('--app-only');
const config = trial
  ? { trial, name: 'Atlas Essai', id: 'atlas.orchestrator.essai', webPort: 4680, apiPort: 4690, electron: 'dec39bc3-f165-5db4-8856-53fe91cf4681' }
  : { trial, name: 'Atlas', id: 'atlas.orchestrator', webPort: 4600, apiPort: 4610, electron: 'db63a67c-5955-541e-ae04-9651d934911b' };
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;

/** Atlas runs on its own Node, so it does not depend on the one of the PC. */
const NODE = { url: 'https://nodejs.org/dist/v26.15.1/node-v26.15.1-win-x64.zip', sha256: 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e' };
/** Makes the installer. The copy that Tauri publishes, unchanged from the official one. */
const NSIS = { url: 'https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.11/nsis-3.11.zip', sha256: 'c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1' };

const out = path.join(here, 'out', trial ? 'test' : 'app');
/** Everything that the installer puts on the PC. */
const app = path.join(out, 'app');
const engine = path.join(app, 'engine');
const shell = path.join(here, 'shell');
const program = path.join(app, `${config.name}.exe`);
/** Windows' own tar reads zip files. */
const unzip = (zip, to, ...more) => execFileSync(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', zip, '-C', to, ...more]);
const web = path.join(root, 'apps/web');
const say = (text) => console.log(`\n— ${text}`);
const npm = (args, cwd, env = {}) =>
  new Promise((done, fail) =>
    spawn(process.execPath, [process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), ...args], { cwd, env: { ...process.env, ...env }, stdio: 'inherit' })
      .on('error', fail)
      .on('exit', (code) => (code ? fail(new Error(`npm ${args.join(' ')}: ${code}`)) : done())),
  );
const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true });

if (!appOnly) {
  rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  mkdirSync(engine, { recursive: true });
  await node();
  say('Atlas and its website');
  await npm(['run', 'build', '-w', '@atlas/shared'], root);
  await Promise.all([api(), website()]);
  lighten();
  forgetPlace();
}

/** A file from the Internet, kept for the next builds, and never used unless it is the expected one. */
async function download({ url, sha256 }) {
  const zip = path.join(here, 'out/cache', path.basename(url));
  if (!existsSync(zip)) {
    console.log(url);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    mkdirSync(path.dirname(zip), { recursive: true });
    writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  }
  if (createHash('sha256').update(readFileSync(zip)).digest('hex') !== sha256) {
    rmSync(zip);
    throw new Error(`${url} is not the expected file. Start again.`);
  }
  return zip;
}

async function node() {
  say('Node');
  const name = path.basename(NODE.url, '.zip');
  unzip(await download(NODE), engine, '--strip-components=1', `${name}/node.exe`, `${name}/LICENSE`);
  renameSync(path.join(engine, 'LICENSE'), path.join(engine, 'LICENSE.node.txt'));
}

async function api() {
  await npm(['run', 'build:api'], root);
  const to = path.join(engine, 'api');
  for (const file of ['package.json', 'package-lock.json', 'apps/api/package.json', 'apps/web/package.json', 'packages/shared/package.json']) cpSync(path.join(root, file), path.join(to, file));
  await npm(['ci', '--omit=dev', '--workspace', '@atlas/api', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], to);
  // npm links the workspaces: real copies instead, which survive packaging.
  rmSync(path.join(to, 'node_modules/@atlas'), { recursive: true, force: true });
  for (const file of ['package.json', 'dist']) copy(path.join(root, 'packages/shared', file), path.join(to, 'node_modules/@atlas/shared', file));
  copy(path.join(root, 'apps/api/dist'), path.join(to, 'apps/api/dist'));
  for (const left of ['apps/web', 'packages', 'package-lock.json']) rmSync(path.join(to, left), { recursive: true, force: true });
}

async function website() {
  const dist = trial ? '.next-desktop-test' : '.next-desktop';
  // The address of Atlas is written in the website when it is built.
  await npm(['run', 'build:web'], root, { ATLAS_DIST_DIR: dist, ATLAS_STANDALONE: '1', ATLAS_API_PORT: String(config.apiPort) });
  copy(path.join(web, dist, 'standalone'), path.join(engine, 'web'));
  copy(path.join(web, dist, 'static'), path.join(engine, 'web/apps/web', dist, 'static'));
  if (existsSync(path.join(web, 'public'))) copy(path.join(web, 'public'), path.join(engine, 'web/apps/web/public'));
  cpSync(path.join(here, 'engine/web.mjs'), path.join(engine, 'web.mjs'));
}

/** Only programs read these. Windows examines each file it installs, so half as many files install in half the time. */
function lighten() {
  const rxjs = path.join(engine, 'api/node_modules/rxjs');
  for (const other of ['src', 'dist/esm', 'dist/esm5', 'dist/types', 'dist/bundles']) rmSync(path.join(rxjs, other), { recursive: true, force: true });
  for (const e of readdirSync(engine, { recursive: true, withFileTypes: true })) {
    if (e.isFile() && !/licen[cs]e|notice/i.test(e.name) && /(\.[cm]?ts|\.map|\.md|\.nft\.json|\.tsbuildinfo)$/i.test(e.name)) rmSync(path.join(e.parentPath, e.name));
  }
}

/** Next.js writes where the project was built, with the name of the person's account. Nobody else needs it. */
function forgetPlace() {
  const forms = [JSON.stringify(root).slice(1, -1), root, root.replaceAll('\\', '/')];
  for (const e of readdirSync(engine, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || e.name === 'node.exe') continue;
    const file = path.join(e.parentPath, e.name);
    const text = readFileSync(file, 'latin1');
    const clean = forms.reduce((t, form) => t.replaceAll(Buffer.from(form).toString('latin1'), 'atlas'), text);
    if (clean !== text) writeFileSync(file, clean, 'latin1');
    refusePerson(file, clean);
  }
}
function refusePerson(file, text) {
  const person = new RegExp(`[\\\\/]${RegExp.escape(Buffer.from(path.basename(homedir())).toString('latin1'))}[\\\\/]`, 'i');
  if (person.test(text)) throw new Error(`${file} still holds a folder of this PC`);
}

/** The words that the authors of the Rust parts ask to keep with the program. */
function licences() {
  const told = (args) => execFileSync('cargo', [...args, '--locked'], { cwd: shell, encoding: 'utf8', maxBuffer: 1 << 28 });
  const used = new Set(told(['tree', '-e', 'normal', '--target', 'x86_64-pc-windows-msvc', '--prefix', 'none', '-f', '{p}']).split('\n').map((l) => l.split(' ').slice(0, 2).join(' ')));
  const parts = JSON.parse(told(['metadata', '--format-version', '1', '--filter-platform', 'x86_64-pc-windows-msvc'])).packages.filter((p) => p.source && used.has(`${p.name} v${p.version}`));
  if (parts.length < 100) throw new Error('The list of the Rust parts is not complete');
  const texts = new Map();
  for (const p of parts) {
    const folder = path.dirname(p.manifest_path);
    for (const f of readdirSync(folder).filter((f) => /^(licen[cs]e|copying|notice|unlicense)/i.test(f) && statSync(path.join(folder, f)).isFile())) {
      const text = readFileSync(path.join(folder, f), 'utf8').replaceAll('\r\n', '\n').trim();
      texts.set(text, [...(texts.get(text) ?? []), `${p.name} ${p.version}`]);
    }
  }
  const list = parts.map((p) => `${p.name} ${p.version} · ${p.license ?? 'see its text'} · https://crates.io/crates/${p.name}/${p.version}`);
  return [`${config.name} contains these programs, unchanged. Their sources are at the addresses below.\n\n${list.join('\n')}`, ...[...texts].map(([text, of]) => `${of.join(', ')}\n\n${text}`)].join(`\n\n${'='.repeat(80)}\n\n`);
}

say('The application');
const target = process.env.CARGO_TARGET_DIR ?? path.join(shell, 'target');
// The places of the sources are written in the program: neutral names instead.
const remap = [[process.env.CARGO_HOME ?? path.join(homedir(), '.cargo'), 'cargo'], [root, 'atlas']].map(([from, to]) => `--remap-path-prefix=${from}=${to}`);
execFileSync('cargo', ['build', '--release', '--locked'], { cwd: shell, env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: remap.join('\x1f') }, stdio: 'inherit' });
cpSync(path.join(target, 'release/atlas.exe'), program);
refusePerson(program, readFileSync(program, 'latin1'));
const { electron, ...known } = config;
const { FIRST_LANGUAGE } = await import(pathToFileURL(path.join(root, 'packages/shared/dist/i18n.js')));
writeFileSync(path.join(app, 'config.json'), JSON.stringify({ ...known, version, language: FIRST_LANGUAGE }));
cpSync(path.join(shell, 'ui/icon.png'), path.join(app, 'icon.png'));
writeFileSync(path.join(app, 'LICENSES.txt'), licences());

if (installer) {
  say('The installer');
  const tools = path.join(here, 'out/cache/nsis-3.11');
  if (!existsSync(tools)) unzip(await download(NSIS), path.dirname(tools));
  const setup = path.join(out, `${config.name.replaceAll(' ', '-')}-Setup-${version}.exe`);
  const values = { NAME: config.name, ID: config.id, ELECTRON: electron, VERSION: version, APP: app, OUT: setup, ICON: path.join(shell, 'icons/icon.ico'), LANGUAGE: FIRST_LANGUAGE };
  execFileSync(path.join(tools, 'makensis.exe'), ['-V2', '-INPUTCHARSET', 'UTF8', ...Object.entries(values).map(([k, v]) => `-D${k}=${v}`), path.join(here, 'installer.nsi')], { stdio: 'inherit' });
  say(`${setup} (${Math.round(statSync(setup).size / 1e6)} MB)`);
} else say(app);
