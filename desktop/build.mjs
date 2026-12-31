// Builds Atlas for Windows: node build.mjs [--test] [--no-installer] [--app-only]
// --test makes « Atlas Essai », with its own name, ports, settings and data, to try the application beside a real Atlas.
// --app-only keeps the Atlas of the last build, and only remakes the application around it.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { build, Platform } from 'electron-builder';

const here = import.meta.dirname;
const root = path.resolve(here, '..');
const trial = process.argv.includes('--test');
const installer = !process.argv.includes('--no-installer');
const appOnly = process.argv.includes('--app-only');
const config = trial
  ? { trial, name: 'Atlas Essai', id: 'atlas.orchestrator.essai', webPort: 4680, apiPort: 4690 }
  : { trial, name: 'Atlas', id: 'atlas.orchestrator', webPort: 4600, apiPort: 4610 };
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;

/** Atlas runs on its own Node, so it does not depend on the one of the PC. */
const NODE = { version: '26.15.1', sha256: 'd2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e' };

const out = path.join(here, 'out', trial ? 'test' : 'app');
const engine = path.join(out, 'engine');
const app = path.join(out, 'files');
const web = path.join(root, 'apps/web');
const say = (text) => console.log(`\n— ${text}`);
const npm = (args, cwd, env = {}) =>
  new Promise((done, fail) =>
    spawn(process.execPath, [process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), ...args], { cwd, env: { ...process.env, ...env }, stdio: 'inherit' })
      .on('error', fail)
      .on('exit', (code) => (code ? fail(new Error(`npm ${args.join(' ')}: ${code}`)) : done())),
  );
const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true });

for (const dir of appOnly ? ['dist', 'files'] : ['']) rmSync(path.join(out, dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
mkdirSync(app, { recursive: true });
if (!appOnly) {
  mkdirSync(engine, { recursive: true });
  await node();
  say('Atlas and its website');
  await npm(['run', 'build', '-w', '@atlas/shared'], root);
  await Promise.all([api(), website()]);
  lighten();
  forgetPlace();
}

async function node() {
  say('Node');
  const cache = path.join(here, 'out/cache');
  const zip = path.join(cache, `node-v${NODE.version}-win-x64.zip`);
  if (!existsSync(zip)) {
    const url = `https://nodejs.org/dist/v${NODE.version}/${path.basename(zip)}`;
    console.log(url);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    mkdirSync(cache, { recursive: true });
    writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  }
  if (createHash('sha256').update(readFileSync(zip)).digest('hex') !== NODE.sha256) {
    rmSync(zip);
    throw new Error('The Node that was downloaded is not the expected one. Start again.');
  }
  // Windows' own tar reads zip files.
  const name = path.basename(zip, '.zip');
  execFileSync(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', zip, '-C', engine, '--strip-components=1', `${name}/node.exe`, `${name}/LICENSE`]);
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
  const person = new RegExp(`[\\\\/]${RegExp.escape(Buffer.from(path.basename(homedir())).toString('latin1'))}[\\\\/]`, 'i');
  for (const e of readdirSync(engine, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || e.name === 'node.exe') continue;
    const file = path.join(e.parentPath, e.name);
    const text = readFileSync(file, 'latin1');
    const clean = forms.reduce((t, form) => t.replaceAll(Buffer.from(form).toString('latin1'), 'atlas'), text);
    if (clean !== text) writeFileSync(file, clean, 'latin1');
    if (person.test(clean)) throw new Error(`${file} still holds a folder of this PC`);
  }
}

say('The application');
copy(path.join(here, 'app'), app);
writeFileSync(path.join(app, 'config.json'), JSON.stringify(config));
writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: trial ? 'atlas-essai' : 'atlas', productName: config.name, version, description: 'Atlas', author: 'Atlas', type: 'module', main: 'main.js' }));
const sharp = createRequire(path.join(root, 'package.json'))('sharp');
await sharp(path.join(web, 'app/icon.svg'), { density: 1152 }).resize(512, 512).png().toFile(path.join(app, 'icon.png'));

await build({
  targets: Platform.WINDOWS.createTarget(installer ? 'nsis' : 'dir'),
  projectDir: here,
  publish: 'never',
  config: {
    appId: config.id,
    productName: config.name,
    electronVersion: JSON.parse(readFileSync(path.join(here, 'node_modules/electron/package.json'), 'utf8')).version,
    directories: { app, output: path.join(out, 'dist'), buildResources: here },
    files: ['**/*'],
    extraResources: [{ from: engine, to: 'engine', filter: ['**/*'] }],
    electronLanguages: ['fr', 'en-US'],
    npmRebuild: false,
    // The trial version stays open to its test.
    electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: trial, onlyLoadAppFromAsar: true, enableEmbeddedAsarIntegrityValidation: true },
    win: { icon: path.join(app, 'icon.png') },
    // A zip is written straight to its place; the usual archive is unpacked elsewhere, then copied.
    nsis: { differentialPackage: false, useZip: true, oneClick: true, perMachine: false, deleteAppDataOnUninstall: false, include: path.join(here, 'installer.nsh'), artifactName: `${config.name.replaceAll(' ', '-')}-Setup-${version}.exe`, installerLanguages: ['fr_FR'], language: '1036' },
  },
});

// Packagers leave files out silently. Everything that Atlas needs must be there.
const list = (dir) => new Set(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name))));
const packed = list(path.join(out, 'dist/win-unpacked/resources/engine'));
const missing = [...list(engine)].filter((f) => !packed.has(f));
if (missing.length) throw new Error(`${missing.length} files are missing from the application, such as ${missing.slice(0, 5).join(', ')}`);
say(`${packed.size} files checked. ${path.join(out, 'dist')}`);
