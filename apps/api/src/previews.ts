import { createReadStream, existsSync, readFileSync, realpathSync, type Stats, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, type OnModuleDestroy, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { type PreviewState, type Project, startPreviewSchema, tr, type Task } from '@atlas/shared';
import type { z } from 'zod';
import { Checks } from './checks.js';
import { Database } from './database.js';
import { checkout, GitProblem } from './git.js';
import { ZodPipe } from './http.js';
import { Live } from './live.js';
import { Planning } from './planning.js';
import { Projects } from './projects.js';
import { placeOf, Workspaces, type WorkspaceRow } from './workspaces.js';

interface Served {
  server: Server;
  url: string;
  workspaceId: string;
  commit: string;
  /** Attempts made on the task when it was opened. */
  attempts: number;
}

/** Where the usual tools put the website they build. The sources come last: they often have an index.html that needs a build. */
const BUILT = ['dist', 'build', 'out', '_site', '.output/public', 'www', 'public', '.'];
const WEB = /^(vite|astro|gatsby|parcel|webpack|react-scripts|next|nuxt|vitepress|vuepress|@angular\/core|@11ty\/eleventy|@sveltejs\/kit|@docusaurus\/core|@vue\/cli-service)$/;
const MAX_OPEN = 4;
const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json', map: 'application/json',
  webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', xml: 'application/xml', wasm: 'application/wasm', pdf: 'application/pdf', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
};

const inside = (root: string, file: string) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
/** The real place of a file, when it is in the folder and not hidden: a link, or a short Windows name, must lead nowhere else. */
function real(root: string, file: string): { file: string; stat: Stats } | null {
  try {
    const found = realpathSync.native(file);
    if (!inside(root, found) || path.relative(root, found).split(path.sep).some((s) => s.startsWith('.') && s !== '.well-known')) return null;
    return { file: found, stat: statSync(found) };
  } catch {
    return null;
  }
}

/**
 * Shows the website an agent made, before the work is accepted. The pages were written by an agent, so they get an
 * address of their own, with no right on the ones of Atlas, and only the files of their folder.
 */
@Injectable()
export class Previews implements OnModuleDestroy {
  private readonly served = new Map<string, Served>();
  /** Tasks whose build the owner waits for. */
  private readonly wanted = new Set<string>();

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Planning) private readonly planning: Planning,
    @Inject(Workspaces) private readonly workspaces: Workspaces,
    @Inject(Checks) private readonly checks: Checks,
    @Inject(Live) private readonly pages: Live,
  ) {
    checks.onPreview((taskId, run) => {
      if (this.wanted.delete(taskId) && run.status === 'Passed') void this.open(taskId, run.commit).catch(() => {});
    });
  }
  async onModuleDestroy() {
    await Promise.all([...this.served.keys()].map((id) => this.close(id)));
  }

  private find(taskId: string): { task: Task; project: Project; w: WorkspaceRow | null } {
    const { task } = this.planning.task(taskId);
    const w = this.workspaces.ofTask(taskId);
    return { task, project: this.projects.get(this.db.sql.prepare('SELECT project_id FROM tasks WHERE id = ?').get(taskId)!.project_id as string), w: w && existsSync(w.path) ? w : null };
  }

  /** What the owner wrote in the settings, or what the files of the project say. */
  private command(project: Project, w: WorkspaceRow): string | null {
    if (project.preview.command) return project.preview.command;
    try {
      const pack = JSON.parse(readFileSync(path.join(w.path, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown>; dependencies?: object; devDependencies?: object };
      if (typeof pack.scripts?.build !== 'string') return null;
      const web = Object.keys({ ...pack.dependencies, ...pack.devDependencies }).some((d) => WEB.test(d)) || ['index.html', 'src/index.html', 'public/index.html'].some((f) => existsSync(path.join(w.path, f)));
      if (!web) return null;
      const tool = existsSync(path.join(w.path, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(path.join(w.path, 'yarn.lock')) ? 'yarn' : existsSync(path.join(w.path, 'bun.lock')) ? 'bun' : 'npm';
      return `${tool} run build`;
    } catch {
      return null;
    }
  }
  /** The folder that holds the first page, from the top of the working copy. */
  private folder(project: Project, w: WorkspaceRow, built: boolean): string | null {
    const root = realpathSync.native(w.path);
    const good = (folder: string) => {
      try {
        // The folder itself may be hidden, as some tools do. What it holds may not.
        const dir = realpathSync.native(path.join(root, folder));
        return inside(root, dir) && !path.relative(root, dir).split(path.sep).includes('.git') && !!real(dir, path.join(dir, 'index.html'))?.stat.isFile();
      } catch {
        return false;
      }
    };
    if (project.preview.folder) return good(project.preview.folder) ? project.preview.folder : null;
    return (built ? BUILT : ['.', 'public', 'docs', 'src']).find(good) ?? null;
  }

  async state(taskId: string): Promise<PreviewState> {
    const { task, project, w } = this.find(taskId);
    const s: PreviewState = { possible: false, blocker: null, command: null, folder: null, isolated: project.preview.isolated, commit: null, url: null, build: null, problem: null };
    if (!w) return s;
    s.command = this.command(project, w);
    s.folder = s.command ? null : this.folder(project, w, false);
    s.possible = !!s.command || !!s.folder || !!project.preview.folder;
    if (!s.possible) return s;
    try {
      s.commit = (await checkout(placeOf(w))).commit;
    } catch (error) {
      if (!(error instanceof GitProblem)) throw error;
      s.blocker = error.message;
      return s;
    }
    if (!s.commit) return { ...s, possible: false };
    s.build = s.command ? this.checks.latestPreview(taskId, s.commit, s.command, project.preview.isolated) : null;
    s.blocker = this.checks.unavailable(task, project);
    if (s.build?.status === 'Passed') s.folder = this.folder(project, w, true);
    const open = this.served.get(taskId);
    if (open && (open.commit !== s.commit || !this.current(taskId, open))) await this.close(taskId);
    s.url = this.served.get(taskId)?.url ?? null;
    if (!s.folder && (!s.command || s.build?.status === 'Passed')) s.problem = this.nothing(project);
    return s;
  }
  private nothing = (project: Project) =>
    project.preview.folder
      ? tr`Le dossier « ${project.preview.folder} » ne contient pas de page index.html. Corrige-le dans les réglages du projet.`
      : tr('La construction a réussi, mais Atlas ne trouve pas de page index.html. Indique le dossier du site dans les réglages du projet. Un site qui a besoin de son propre serveur ne peut pas encore être montré ici.');

  async start(taskId: string, { commit }: z.output<typeof startPreviewSchema>): Promise<PreviewState> {
    const { task, project, w } = this.find(taskId);
    const blocker = this.checks.unavailable(task, project);
    if (blocker || !w) throw new ConflictException(blocker ?? tr('Cette tâche n’a pas de copie de travail.'));
    const unclean = await this.checks.unclean(w, commit);
    if (unclean) throw new ConflictException(unclean);
    const command = this.command(project, w);
    const built = command ? this.checks.latestPreview(taskId, commit, command, project.preview.isolated) : null;
    // The same commit built the same way is the same website, as long as it is still there.
    if (command && !(built?.status === 'Passed' && this.folder(project, w, true))) {
      await this.close(taskId);
      this.wanted.add(taskId);
      try {
        await this.checks.buildPreview(taskId, commit, command, project.preview.isolated);
      } catch (error) {
        this.wanted.delete(taskId);
        throw error;
      }
    } else await this.open(taskId, commit);
    return this.state(taskId);
  }

  async stop(taskId: string): Promise<PreviewState> {
    this.wanted.delete(taskId);
    this.checks.stopPreview(taskId);
    await this.close(taskId);
    this.pages.changed();
    return this.state(taskId);
  }

  /** An agent at work changes the files, and a removed copy has none. */
  private current(taskId: string, s: Pick<Served, 'workspaceId' | 'attempts'>) {
    return this.workspaces.ofTask(taskId)?.id === s.workspaceId && this.attempts(taskId) === s.attempts;
  }
  private attempts = (taskId: string) => this.db.sql.prepare('SELECT count(*) AS n FROM executions WHERE task_id = ?').get(taskId)!.n as number;

  private async open(taskId: string, commit: string) {
    const { project, w } = this.find(taskId);
    const folder = w && this.folder(project, w, !!this.command(project, w));
    if (!w || !folder) throw new ConflictException(this.nothing(project));
    await this.close(taskId);
    // The oldest gives its place.
    for (const id of [...this.served.keys()].slice(0, Math.max(0, this.served.size - MAX_OPEN + 1))) await this.close(id);
    const root = realpathSync.native(path.join(w.path, folder));
    const attempts = this.attempts(taskId);
    let host = '';
    const server = createServer((req, res) => {
      if (!this.current(taskId, { workspaceId: w.id, attempts })) {
        void this.close(taskId);
        return say(res, 410, tr('Cet aperçu est fermé. Reviens à Atlas pour le rouvrir.'));
      }
      answer(root, host, req, res);
    });
    await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done));
    host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    this.served.set(taskId, { server, url: `http://${host}/`, workspaceId: w.id, commit, attempts });
    this.pages.changed();
  }
  private async close(taskId: string) {
    const open = this.served.get(taskId);
    if (!open) return;
    this.served.delete(taskId);
    const done = new Promise((resolve) => open.server.close(resolve));
    open.server.closeAllConnections();
    await done;
  }
}

const say = (res: ServerResponse, status: number, text: string) => void res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', connection: 'close' }).end(text);

/** Files only: nothing runs here. */
function answer(root: string, host: string, req: IncomingMessage, res: ServerResponse) {
  // Another website must not reach these files by giving this address a name of its own.
  if (req.headers.host !== host) return say(res, 403, 'Forbidden');
  if (req.method !== 'GET' && req.method !== 'HEAD') return say(res, 405, 'Method Not Allowed');
  // It would outlive the preview, and answer in the place of the next one at this address.
  if (req.headers['service-worker']) return say(res, 404, 'Not Found');
  let url: URL;
  let wanted: string;
  try {
    url = new URL(req.url ?? '/', `http://${host}`);
    wanted = decodeURIComponent(url.pathname);
  } catch {
    return say(res, 400, 'Bad Request');
  }
  const parts = wanted.split('/').filter(Boolean);
  // No hidden file, no way up, no Windows stream or device.
  const allowed = !/[\0\\:]/.test(wanted) && !parts.some((p) => p.startsWith('.') && p !== '.well-known');
  const at = path.join(root, ...(allowed ? parts : []));
  let status = 200;
  let found = allowed ? real(root, at) : null;
  if (found?.stat.isDirectory()) {
    // Without the slash, the links of the page would start from the folder above.
    if (!wanted.endsWith('/')) return void res.writeHead(302, { location: `/${parts.map(encodeURIComponent).join('/')}/${url.search}`, 'cache-control': 'no-store' }).end();
    found = real(root, path.join(at, 'index.html'));
  } else if (!found && allowed && parts.length) found = real(root, `${at}.html`);
  if (!found?.stat.isFile()) {
    // An address made by the page itself, as applications of one page do. A missing image stays missing.
    if (!allowed || !String(req.headers.accept ?? '').includes('text/html')) return say(res, 404, 'Not Found');
    const own = real(root, path.join(root, '404.html'));
    status = own ? 404 : 200;
    found = own ?? real(root, path.join(root, 'index.html'));
    if (!found?.stat.isFile()) return say(res, 404, 'Not Found');
  }
  res.writeHead(status, {
    'content-type': TYPES[path.extname(found.file).slice(1).toLowerCase()] ?? 'application/octet-stream', 'content-length': found.stat.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin', 'content-security-policy': 'frame-ancestors http://127.0.0.1:* http://localhost:*', 'referrer-policy': 'no-referrer',
  });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(found.file).on('error', () => res.destroy()).pipe(res).on('error', () => {});
}

@Controller('api/tasks/:id/preview')
export class PreviewsController {
  constructor(@Inject(Previews) private readonly previews: Previews) {}
  @Get()
  state(@Param('id', ParseUUIDPipe) id: string) {
    return this.previews.state(id);
  }
  @Post()
  @HttpCode(200)
  start(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(startPreviewSchema)) b: z.output<typeof startPreviewSchema>) {
    return this.previews.start(id, b);
  }
  @Post('stop')
  @HttpCode(200)
  stop(@Param('id', ParseUUIDPipe) id: string) {
    return this.previews.stop(id);
  }
}
