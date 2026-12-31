// Atlas for Windows: a window, an icon near the clock and alerts, around the same Atlas as the website.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, screen, session, shell, Tray } from 'electron';
import { Alerts } from './alerts.js';
import { Engine, Problem } from './engine.js';
import { follow } from './live.js';

const here = import.meta.dirname;
/** Written by the build: the name, the ports, and for a trial version its own place for the data. */
const config = JSON.parse(readFileSync(path.join(here, 'config.json'), 'utf8'));
const own = path.join(process.env.LOCALAPPDATA ?? app.getPath('appData'), config.name);
app.setName(config.name);
app.setAppUserModelId(config.id);
app.setPath('userData', path.join(app.getPath('appData'), config.name));

if (process.argv.includes('--quit')) void askToQuit();
// The one already open was told, and shows itself.
else if (!app.requestSingleInstanceLock({})) app.exit(0);
else void run();

/** For the installer: closes the Atlas that is open, as « Quitter » does, and waits. Fails when the owner keeps it open. */
async function askToQuit() {
  const end = Date.now() + 120_000;
  let free = app.requestSingleInstanceLock({ quit: true });
  while (!free && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 500));
    free = app.requestSingleInstanceLock({ waiting: true });
  }
  app.exit(free ? 0 : 1);
}

async function run() {
  const optionsFile = path.join(app.getPath('userData'), 'options.json');
  let options = { alerts: true, told: false, bounds: null, maximized: false };
  try {
    options = { ...options, ...JSON.parse(readFileSync(optionsFile, 'utf8')) };
  } catch {
    // first start, or a damaged file: the usual choices
  }
  const keep = (patch) => {
    options = { ...options, ...patch };
    try {
      writeFileSync(optionsFile, JSON.stringify(options));
    } catch (error) {
      console.error(error);
    }
  };

  const engine = new Engine({
    root: path.join(process.resourcesPath, 'engine'),
    config,
    logs: path.join(app.getPath('userData'), 'logs'),
    env: config.trial ? { ATLAS_DB_PATH: path.join(own, 'data', 'atlas.sqlite'), ATLAS_WORKTREES_PATH: path.join(own, 'worktrees') } : {},
  });
  const { base } = engine;
  const icon = nativeImage.createFromPath(path.join(here, 'icon.png'));
  const alerts = new Alerts();
  let win = null;
  let tray = null;
  let ready = false;
  let leaving = false;
  let stopFollowing = () => {};
  let working = 0;

  const get = async (url) => {
    const r = await fetch(`${base}/api${url}`, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`${url} ${r.status}`);
    return r.json();
  };

  // The window

  const inside = (url) => URL.canParse(url) && new URL(url).origin === base;
  const outside = (url) => /^https?:$/.test(URL.canParse(url) ? new URL(url).protocol : '') && void shell.openExternal(url);
  const loading = (problem) => win?.loadFile(path.join(here, 'loading.html'), problem ? { query: { problem } } : {}).catch(() => {});

  function create() {
    const onScreen = options.bounds && screen.getAllDisplays().some(({ workArea: w }) => options.bounds.x < w.x + w.width - 80 && options.bounds.x + options.bounds.width > w.x + 80 && options.bounds.y >= w.y - 20 && options.bounds.y < w.y + w.height - 80);
    win = new BrowserWindow({
      width: 1440, height: 900, ...(onScreen && options.bounds), minWidth: 420, minHeight: 480,
      title: config.name, icon, show: false, autoHideMenuBar: true, backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b0f19' : '#ffffff',
      // Spelling is off: Electron would download its dictionaries, and nothing leaves this PC by itself.
      webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    if (options.maximized) win.maximize();
    const { webContents } = win;
    webContents.setWindowOpenHandler(({ url }) => {
      outside(url); // GitHub, and the files of the chat, open in the browser
      return { action: 'deny' };
    });
    webContents.on('will-navigate', (event) => {
      if (inside(event.url)) return;
      event.preventDefault();
      outside(event.url);
    });
    webContents.on('did-fail-load', (_, code, __, url, main) => {
      if (main && code !== -3 && inside(url) && ready) void open(new URL(url).pathname); // -3: replaced by another page
    });
    win.on('app-command', (_, command) => {
      const { navigationHistory: h } = webContents;
      if (command === 'browser-backward' && h.canGoBack()) h.goBack();
      if (command === 'browser-forward' && h.canGoForward()) h.goForward();
    });
    const place = () => keep({ bounds: win.getNormalBounds(), maximized: win.isMaximized() });
    win.on('close', (event) => {
      place();
      if (leaving) return;
      event.preventDefault();
      win.hide();
      if (!options.told) {
        keep({ told: true });
        notify({ title: 'Atlas reste ouvert près de l’horloge', body: 'Les agents continuent. Pour tout arrêter : clic droit sur l’icône d’Atlas, puis « Quitter ».', path: null });
      }
    });
    win.on('query-session-end', () => void leave());
  }
  function show() {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  const visit = (where) => {
    show();
    if (ready && where) void win.loadURL(base + where).catch(() => {});
  };

  // Atlas itself

  let opening = null;
  /** Starts or joins Atlas, then shows `where`. One at a time. */
  function open(where = '/') {
    opening ??= (async () => {
      ready = false;
      stopFollowing();
      loading();
      try {
        await engine.start();
        if (leaving) return;
        ready = true;
        stopFollowing = follow(base, { changed: look, down: recover });
        await win.loadURL(base + where).catch(() => {});
      } catch (error) {
        console.error(error);
        loading(error instanceof Problem ? error.message : 'Une erreur inattendue s’est produite. Le journal en dit plus.');
        show();
      } finally {
        opening = null;
        draw();
      }
    })();
    return opening;
  }

  const falls = [];
  /** Atlas stopped by itself. It starts again, but not for ever. The page stays where it is and follows by itself. */
  async function recover() {
    if (leaving || opening || (await engine.answers())) return;
    const now = Date.now();
    falls.push(now);
    if (falls.filter((at) => now - at < 600_000).length > 3) {
      ready = false;
      stopFollowing();
      loading('Atlas s’est arrêté plusieurs fois de suite. Ce qui était écrit est conservé.');
      return show();
    }
    try {
      await engine.start();
    } catch (error) {
      ready = false;
      stopFollowing();
      loading(error instanceof Problem ? error.message : String(error));
      show();
    }
  }
  engine.on('lost', () => void recover());

  // Alerts and the icon near the clock

  const shown = new Set();
  function notify({ title, body, path: where }) {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, icon });
    shown.add(n); // kept until it closes: a collected notification no longer answers a click
    n.on('click', () => visit(where));
    n.on('close', () => shown.delete(n));
    n.on('failed', (_, error) => (shown.delete(n), console.error(error)));
    if (config.trial) {
      const told = { title, body, shown: false, click: () => n.emit('click') };
      (globalThis.atlasTrial.alerts ??= []).push(told);
      n.on('show', () => (told.shown = true));
    }
    n.show();
  }
  let soon = null;
  /** A little later, once Atlas has finished with what it is doing. */
  function look() {
    soon ??= setTimeout(async () => {
      soon = null;
      try {
        const [attention, { executions }] = await Promise.all([get('/attention'), get('/executions?active=true&limit=200')]);
        working = executions.filter((e) => e.status !== 'Queued').length;
        const news = alerts.look(attention, executions.map((e) => e.taskId));
        if (options.alerts && !(win?.isVisible() && win.isFocused())) news.forEach(notify);
        draw(attention.length);
      } catch (error) {
        console.error(error);
      }
    }, 1500);
  }
  function draw(waiting = 0) {
    if (!tray) return;
    const agents = working ? `${working} agent${working > 1 ? 's travaillent' : ' travaille'}` : 'Aucun agent ne travaille';
    tray.setToolTip([config.name, ready ? agents : 'arrêté', waiting && `${waiting} à traiter`].filter(Boolean).join(' · '));
    tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Ouvrir Atlas', click: show }, { type: 'separator' }, { label: ready ? agents : 'Atlas est arrêté', enabled: false }, { type: 'separator' }, { label: 'Quitter', click: () => void quit() }]));
  }

  // Leaving

  let asking = false;
  async function quit() {
    if (leaving || asking) return;
    if (engine.own && ready) {
      const busy = await get('/executions?active=true&limit=200').then((x) => x.executions.filter((e) => e.status !== 'Queued').length, () => 0);
      if (busy) {
        show();
        asking = true;
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning', title: config.name, buttons: ['Quitter', 'Annuler'], defaultId: 1, cancelId: 1, noLink: true,
          message: busy > 1 ? `${busy} agents travaillent.` : 'Un agent travaille.',
          detail: 'Quitter les arrête. Ce qu’ils ont déjà écrit est conservé, et tu pourras les relancer.\nPour qu’ils continuent, ferme seulement la fenêtre.',
        });
        asking = false;
        if (response !== 0) return;
      }
    }
    await leave();
  }
  let gone = null;
  function leave() {
    gone ??= (async () => {
      leaving = true;
      stopFollowing();
      win?.hide();
      tray?.setToolTip(`${config.name} se ferme…`);
      await engine.stop().catch(console.error);
      tray?.destroy();
      app.exit(0);
    })();
    return gone;
  }

  app.on('second-instance', (_, __, ___, data) => (data?.quit ? void quit() : data?.waiting || show()));
  app.on('before-quit', (event) => {
    if (leaving) return;
    event.preventDefault();
    void quit();
  });
  app.on('window-all-closed', () => {});

  // What a page may ask

  const mayAsk = (event) => {
    const url = event.senderFrame?.url ?? '';
    if (event.senderFrame !== win?.webContents.mainFrame || !(inside(url) || url.startsWith('file:'))) throw new Error('Refused');
  };
  const atLogin = () => app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
  const describe = () => ({ version: app.getVersion(), alerts: options.alerts, startWithWindows: atLogin(), own: engine.own });
  const answer = (name, work) => ipcMain.handle(name, (event, value) => (mayAsk(event), work(value)));
  answer('options', describe);
  answer('change', (patch) => {
    if (typeof patch?.alerts === 'boolean') keep({ alerts: patch.alerts });
    if (typeof patch?.startWithWindows === 'boolean') app.setLoginItemSettings({ openAtLogin: patch.startWithWindows, args: ['--hidden'] });
    return describe();
  });
  answer('retry', () => void open());
  answer('logs', () => void shell.openPath(engine.logs));

  await app.whenReady();
  if (config.trial) globalThis.atlasTrial = { engine, visit, quit, leave, tray: () => tray, window: () => win };
  // Copying to the clipboard is all that Atlas needs.
  const allowed = (permission) => permission === 'clipboard-sanitized-write';
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(allowed(permission)));
  session.defaultSession.setPermissionCheckHandler((_, permission) => allowed(permission));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { label: 'Atlas', submenu: [{ label: 'Accueil', accelerator: 'Alt+Home', click: () => visit('/') }, { type: 'separator' }, { label: 'Fermer la fenêtre', accelerator: 'Ctrl+W', click: () => win?.close() }, { label: 'Quitter', accelerator: 'Ctrl+Q', click: () => void quit() }] },
      { label: 'Édition', submenu: [{ role: 'undo', label: 'Annuler' }, { role: 'redo', label: 'Rétablir' }, { type: 'separator' }, { role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' }] },
      { label: 'Affichage', submenu: [{ role: 'reload', label: 'Recharger' }, { type: 'separator' }, { role: 'zoomIn', label: 'Agrandir', accelerator: 'Ctrl+=' }, { role: 'zoomOut', label: 'Réduire' }, { role: 'resetZoom', label: 'Taille normale' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Plein écran' }] },
    ]),
  );
  tray = new Tray(icon.resize({ width: 32, height: 32 }));
  tray.on('click', show);
  create();
  draw();
  // Started with Windows: only the icon near the clock.
  if (!process.argv.includes('--hidden')) win.once('ready-to-show', show);
  await open();
}
