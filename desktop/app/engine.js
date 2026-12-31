// Starts Atlas, or joins the one that already runs. Stops only what it started.
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { closeSync, mkdirSync, openSync, readFileSync, renameSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';

const HOST = '127.0.0.1';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A reason that the owner can act on. */
export class Problem extends Error {}

const taken = (port) =>
  new Promise((resolve) => {
    const socket = connect({ port, host: HOST }, () => (socket.destroy(), resolve(true))).on('error', () => resolve(false));
    socket.setTimeout(2000, () => (socket.destroy(), resolve(true)));
  });
const health = async (port) => {
  try {
    const r = await fetch(`http://${HOST}:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
    return await r.json();
  } catch {
    return null;
  }
};
const isAtlas = (h) => h?.app === 'atlas';

/** Emits `lost` when Atlas stops without having been asked to. */
export class Engine extends EventEmitter {
  api = null;
  web = null;
  stopping = false;

  constructor({ root, config, logs, env = {} }) {
    super();
    Object.assign(this, { root, config, logs, env });
    this.node = path.join(root, 'node.exe');
    this.base = `http://${HOST}:${config.webPort}`;
  }

  /** Atlas belongs to this application: closing one stops the other. */
  get own() {
    return !!this.api;
  }
  answers = async () => isAtlas(await health(this.config.webPort));

  /** Resolves once the pages can be shown. Can be called again after a stop: it starts only what is missing. */
  async start() {
    const { apiPort, webPort } = this.config;
    this.stopping = false;
    if (!this.api) {
      const found = await health(apiPort);
      if (isAtlas(found)) return this.join();
      if (found?.status === 'ok') throw new Problem('Une version plus ancienne d’Atlas est ouverte, sans doute dans un terminal. Ferme-la, puis réessaie.');
      for (const port of this.web ? [apiPort] : [apiPort, webPort]) if (await taken(port)) throw new Problem(`Un autre programme de ton PC utilise l’adresse dont Atlas a besoin (port ${port}). Ferme-le, puis réessaie.`);
      this.api = this.run('atlas', [path.join('api', 'apps', 'api', 'dist', 'main.js')], { ATLAS_API_PORT: apiPort, ATLAS_WEB_PORT: webPort, ATLAS_PARENT: '1' });
      await this.until(() => health(apiPort).then(isAtlas), this.api, 'atlas');
    }
    if (!this.web) this.web = this.run('site', ['web.mjs'], { PORT: webPort, HOSTNAME: HOST, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: 1 });
    await this.until(this.answers, this.web, 'site');
  }

  /** The website may still be starting beside it. */
  async join() {
    const end = Date.now() + 40_000;
    while (!(await this.answers())) {
      if (Date.now() > end) throw new Problem('Atlas est déjà lancé sur ce PC, mais son site ne répond pas. Ferme cet Atlas, puis réessaie.');
      await wait(500);
    }
  }

  run(name, args, env) {
    const { NODE_OPTIONS: _, ELECTRON_RUN_AS_NODE: __, ...rest } = process.env;
    mkdirSync(this.logs, { recursive: true });
    const file = this.log(name);
    try {
      renameSync(file, `${file}.old`);
    } catch {
      // none yet
    }
    const log = openSync(file, 'a');
    const child = spawn(this.node, args, { cwd: this.root, env: { ...rest, NO_COLOR: '1', ...this.env, ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, String(v)])) }, stdio: ['ignore', log, log, 'ipc'], windowsHide: true });
    closeSync(log);
    const gone = () => {
      if (child.over) return;
      child.over = true;
      if (this.api === child) this.api = null;
      if (this.web === child) this.web = null;
      if (child.ready && !this.stopping) this.emit('lost', name);
    };
    child.on('error', gone).on('exit', gone);
    return child;
  }
  log = (name) => path.join(this.logs, `${name}.log`);

  async until(ready, child, name) {
    // Opening the data after an update can take a while: a copy of them is made first.
    const end = Date.now() + 180_000;
    while (!(await ready())) {
      if (child.over) {
        let last = '';
        try {
          last = readFileSync(this.log(name), 'utf8').trim().split('\n').slice(-6).join('\n');
        } catch {
          // no log
        }
        await this.stop();
        throw new Problem(`Atlas n’a pas pu démarrer.\n${last}`.trim());
      }
      if (Date.now() > end) {
        await this.stop();
        throw new Problem('Atlas ne répond pas après 3 minutes.');
      }
      await wait(200);
    }
    child.ready = true;
  }

  /** Atlas writes down what it was doing and stops its agents, then goes. An Atlas that was only joined stays. */
  async stop() {
    this.stopping = true;
    const { api, web } = this;
    const over = (child, ms) => new Promise((done) => (child.over ? done() : (child.once('exit', done), setTimeout(done, ms).unref())));
    if (api) {
      if (api.connected) api.send('stop', () => {});
      await over(api, 30_000);
      if (!api.over) spawnSync('taskkill', ['/pid', String(api.pid), '/t', '/f'], { windowsHide: true });
    }
    if (web && !web.over) {
      web.kill();
      await over(web, 5000);
    }
  }
}
