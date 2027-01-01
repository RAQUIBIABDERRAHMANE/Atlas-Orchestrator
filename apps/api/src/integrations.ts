import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { Body, ConflictException, Controller, Get, HttpCode, Inject, Injectable, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { type ChangedFile, type CheckRun, integrateSchema, type Integration, later, type Project, tr, undoSchema } from '@atlas/shared';
import type { z } from 'zod';
import { Audit } from './audit.js';
import { Checks } from './checks.js';
import { Combined } from './combined.js';
import { Database } from './database.js';
import { changedLines, checkout, contains, git, GitProblem, join, landing, mergeBase, type Place } from './git.js';
import { ZodPipe } from './http.js';
import { Live } from './live.js';
import { Projects } from './projects.js';
import { Updates } from './updates.js';

type Row = Record<string, string | number | null>;
type Seen = z.output<typeof integrateSchema>;
interface Accepted {
  id: string;
  number: number;
  title: string;
  commit: string;
  runs: (CheckRun | null)[];
}
/** What the branch would become. Making it again gives the same commits; it is kept because that takes many calls to Git. */
interface Built {
  key: string;
  head: string;
  tasks: Accepted[];
  aside: Integration['aside'];
  files: ChangedFile[];
  verified: boolean;
}
interface Remote {
  name: string;
  /** « owner/name » on GitHub. */
  repository: string;
  target: string;
}

const PUSH_MS = 5 * 60_000;
const refs = (numbers: number[]) => numbers.map((n) => `T-${n}`).join(', ');
const few = (files: string[]) => `${files.slice(0, 5).join(', ')}${files.length > 5 ? tr` et ${files.length - 5} autres` : ''}`;
const FAILED = new Set(['Failed', 'Timed Out']);
const MOVED = later('Quelque chose a changé depuis l’affichage. Relis la carte, puis confirme de nouveau.');

/** « owner/name » when this address is on GitHub, whatever its form. A name or token inside it is left out. */
export function onGitHub(address: string): string | null {
  const m = /^(?:https?:\/\/(?:[^@/\s]*@)?github\.com\/|ssh:\/\/(?:[^@/\s]*@)?github\.com(?::\d+)?\/|(?:[^@/\s]+@)?github\.com:)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(address.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * Takes accepted work out of Atlas: into the owner's branch, or to GitHub. Only on the owner's request, for exactly what
 * they were shown. Never rewrites a branch: it only moves forward, except to take back its own last merge.
 */
@Injectable()
export class Integrations {
  private readonly built = new Map<string, Built>();
  /** Requests that were not in the branch yet at this commit of it: no need to look again. */
  private readonly absent = new Map<string, string>();
  /** Under way in this process, by project. */
  private readonly going = new Map<string, string>();
  /** Tests put a folder in the place of GitHub. */
  onGitHub = onGitHub;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Checks) private readonly checks: Checks,
    @Inject(Combined) private readonly combined: Combined,
    @Inject(Updates) private readonly updates: Updates,
    @Inject(Live) private readonly pages: Live,
  ) {}

  async state(projectId: string): Promise<Integration> {
    const project = this.projects.get(projectId);
    const none: Integration = { branch: null, base: null, seal: '', tasks: [], aside: [], waiting: [], files: [], verified: false, blocker: null, github: null, undo: null, sent: null };
    if (project.repositoryState !== 'git') return none;
    try {
      return (await this.look(project)).state;
    } catch (error) {
      if (!(error instanceof GitProblem)) throw error;
      return { ...none, blocker: error.message };
    }
  }

  /** Only what the owner accepted, at the commit they accepted, and not what they changed their mind about. */
  private accepted(project: Project): (Omit<Accepted, 'runs'> & { problem: string | null })[] {
    return (this.db.sql
      .prepare(
        `SELECT t.id, t.number, t.title, r.commit_hash, c.problem FROM tasks t
         JOIN reviews r ON r.id = (SELECT id FROM reviews WHERE task_id = t.id ORDER BY number DESC LIMIT 1)
         JOIN workspaces w ON w.rowid = (SELECT max(rowid) FROM workspaces WHERE task_id = t.id)
         LEFT JOIN combined_work c ON c.task_id = t.id AND c.removed_at IS NULL
         WHERE t.project_id = ? AND t.status = 'Done' AND r.result = 'Approved' AND r.commit_hash IS NOT NULL AND w.repository_path = ?
         ORDER BY c.seq IS NULL, c.seq, r.rowid`,
      )
      .all(project.id, path.resolve(project.repositoryPath!)) as Row[]).map((r) => ({ id: r.id as string, number: r.number as number, title: r.title as string, commit: r.commit_hash as string, problem: r.problem as string | null }));
  }

  private async look(project: Project) {
    const place = { repo: project.repositoryPath! };
    await this.settle(project, place);
    const now = await checkout(place, 'no');
    const gathered = this.combined.of(project.id);
    const branch = (gathered?.repo === project.repositoryPath ? gathered?.baseBranch : null) ?? now.branch;
    const base = branch ? (await git(place, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], { accept: [1] })).trim() || null : null;
    const open = this.db.sql
      .prepare("SELECT DISTINCT t.number FROM combined_work c JOIN tasks t ON t.id = c.task_id WHERE c.project_id = ? AND c.removed_at IS NULL AND c.problem IS NULL AND t.status NOT IN ('Done', 'Cancelled') ORDER BY t.number")
      .all(project.id).map((r) => r.number as number);
    const landed = base ? await this.landed(project, place, base) : [];
    const built = base ? await this.build(project, place, base, landed) : null;
    const remote = branch && base ? await this.remote(place, branch) : null;
    const clean = !now.files.length ? null : tr`Ton dossier contient ${now.files.length > 1 ? tr`${now.files.length} fichiers modifiés` : tr('un fichier modifié')} et pas encore enregistré${now.files.length > 1 ? 's' : ''} (${few(now.files.map((f) => f.path))}). Pour fusionner, enregistre-les dans un commit ou annule-les d’abord.`;
    const elsewhere = branch && now.branch !== branch ? tr`Ton dossier est sur ${now.branch ? tr`la branche ${now.branch}` : tr('aucune branche')}, alors que ce travail part de ${branch}. Pour fusionner, reviens d’abord sur ${branch}.` : null;
    const blocker =
      project.status === 'Archived' ? tr('Ce projet est archivé.')
      : !branch ? tr('Aucune branche n’est ouverte dans le dossier du projet. Reviens d’abord sur ta branche.')
      : !base ? tr`La branche ${branch} n’existe plus dans le dépôt.`
      : (elsewhere ?? clean);
    const tasks = built?.tasks ?? [];
    const state: Integration = {
      branch, base, blocker, waiting: open, aside: built?.aside ?? [], files: built?.files ?? [], verified: built?.verified ?? false,
      // The result itself, the checks they saw and where it would go. What Atlas does meanwhile around it does not matter.
      seal: createHash('sha256').update(JSON.stringify([branch, built?.head, tasks.map((t) => [t.id, project.checks.map((c, i) => [c.name, t.runs[i]?.status ?? null])]), remote])).digest('hex').slice(0, 32),
      tasks: tasks.map((t) => ({ id: t.id, number: t.number, title: t.title, checks: project.checks.map((c, i) => ({ name: c.name, status: t.runs[i]?.status ?? null })) })),
      github: remote && { repository: remote.repository, target: remote.target, ahead: await this.ahead(place, remote, base!) },
      undo: await this.undoable(project, place, now, elsewhere ?? clean),
      sent: null,
    };
    const last = this.last(project.id, 'pull');
    if (last?.status === 'Done' && !landed.includes(last.to_commit as string) && tasks.length && built && (await contains(place, built.head, last.to_commit as string))) state.sent = { branch: last.branch as string, url: last.url as string, at: last.ended_at as string, current: last.to_commit === built.head };
    return { state, built, remote, place, landed };
  }

  /**
   * What GitHub gave back to the branch. A squashed request leaves no trace in history, and the owner may change that code
   * afterwards: once found, it is remembered, for as long as the branch holds the commit where it was found.
   */
  private async landed(project: Project, place: Place, base: string): Promise<string[]> {
    const found: string[] = [];
    for (const p of this.db.sql.prepare("SELECT id, to_commit, landed FROM integrations WHERE project_id = ? AND repository_path = ? AND kind = 'pull' AND status = 'Done' ORDER BY rowid").all(project.id, path.resolve(project.repositoryPath!)) as Row[]) {
      const [id, work] = [p.id as string, p.to_commit as string];
      if (p.landed && (await contains(place, base, p.landed as string))) {
        found.push(work);
        continue;
      }
      if (this.absent.get(id) === base) continue;
      const where = await landing(place, base, work);
      if (where) {
        this.db.sql.prepare('UPDATE integrations SET landed = ? WHERE id = ?').run(where, id);
        found.push(work);
      } else this.absent.set(id, base);
    }
    return found;
  }

  /** Joins the accepted work one piece after the other, without touching any folder or branch. */
  private async build(project: Project, place: Place & { repo: string }, base: string, landed: string[]): Promise<Built> {
    const all = this.accepted(project).map((a) => ({ ...a, runs: this.checks.latest(a.id, a.commit, project) }));
    const unread = this.db.sql.prepare("SELECT DISTINCT c.commit_hash FROM combined_work c JOIN tasks t ON t.id = c.task_id WHERE c.project_id = ? AND t.status <> 'Done' ORDER BY 1").all(project.id).map((r) => r.commit_hash);
    const key = createHash('sha256').update(JSON.stringify([base, landed, all.map((a) => [a.id, a.title, a.commit, a.problem, a.runs.map((r) => r?.status ?? null)]), unread])).digest('hex');
    const known = this.built.get(project.id);
    if (known?.key === key) return known;

    // What is not in the branch yet, in one question to Git.
    const outside = all.length ? new Set((await git(place, ['rev-list', '--ignore-missing', ...new Set(all.map((a) => a.commit)), ...[base, ...landed].map((c) => `^${c}`)])).split('\n')) : new Set<string>();
    const tree = async (commit: string) => (await git(place, ['rev-parse', `${commit}^{tree}`])).trim();
    const madeAt = async (commit: string) => Number(await git(place, ['log', '-1', '--format=%ct', commit]));
    const aside: Built['aside'] = [];
    const tasks: Accepted[] = [];
    const failed: Accepted[] = [];
    let head = base;
    let files = await tree(base);
    for (const { problem, ...a } of all.filter((x) => outside.has(x.commit))) {
      const put = (reason: string) => aside.push({ number: a.number, title: a.title, reason });
      const bad = project.checks.filter((_, i) => FAILED.has(a.runs[i]?.status ?? '')).map((c) => tr`« ${c.name} »`);
      if (bad.length) {
        failed.push(a);
        put(tr`La vérification ${bad.join(', ')} a échoué sur ce travail. Rouvre la tâche pour la faire corriger.`);
        continue;
      }
      const carries = await this.combined.carried(project.id, place.repo, a.commit, a.id);
      if (carries.length) {
        put(tr`Ce travail est construit sur ${refs(carries)}, que tu n’as pas encore accepté.`);
        continue;
      }
      const under: number[] = [];
      for (const f of failed) if (await contains(place, a.commit, f.commit)) under.push(f.number);
      if (under.length) {
        put(tr`Ce travail est construit sur ${refs(under)}, dont une vérification a échoué.`);
        continue;
      }
      const joined = await join(place, head, a.commit, tr`T-${a.number} : ${a.title}\n\nRéuni par Atlas.\n`, { at: await madeAt(a.commit), known: await this.known(place, head, a.commit, landed) });
      if ('conflicts' in joined) {
        put(problem ?? tr`Il contredit ta branche ou un autre travail, dans : ${few(joined.conflicts)}.`);
        continue;
      }
      const after = await tree(joined.commit);
      // Already there under another commit, as after a squashed pull request.
      if (after === files) continue;
      [head, files] = [joined.commit, after];
      tasks.push(a);
    }
    let verified = false;
    for (const a of tasks.toReversed()) if (!verified && a.runs.length && a.runs.every((r) => r?.status === 'Passed')) verified = (await tree(a.commit)) === files;
    const built = { key, head, tasks, aside, files: tasks.length ? await changedLines(place, base, head) : [], verified };
    this.built.set(project.id, built);
    return built;
  }

  /** Work built on a squashed request holds what is in it: only the rest is new. */
  private async known(place: Place, head: string, commit: string, landed: string[]): Promise<string | undefined> {
    if (!landed.length) return undefined;
    const since = await mergeBase(place, head, commit);
    for (const l of landed.toReversed()) {
      const shared = await mergeBase(place, l, commit);
      if (shared && shared !== since && (!since || (await contains(place, shared, since)))) return shared;
    }
    return undefined;
  }

  private async remote(place: Place, branch: string): Promise<Remote | null> {
    const setting = async (name: string) => (await git(place, ['config', '--get', name], { accept: [1] })).trim();
    const names = (await git(place, ['remote'])).split('\n').map((n) => n.trim()).filter((n) => /^[\w][\w./-]*$/.test(n));
    const own = await setting(`branch.${branch}.remote`);
    const name = names.find((n) => n === own) ?? names.find((n) => n === 'origin') ?? (names.length === 1 ? names[0] : undefined);
    if (!name) return null;
    // Git sends to all of them: with several, part of the work would go where nobody said.
    const addresses = (await git(place, ['remote', 'get-url', '--push', '--all', name])).split('\n').filter((a) => a.trim());
    const repository = addresses.length === 1 ? this.onGitHub(addresses[0]!) : null;
    if (!repository) return null;
    const follows = own === name ? /^refs\/heads\/(.+)$/.exec(await setting(`branch.${branch}.merge`))?.[1] : null;
    return { name, repository, target: follows ?? branch };
  }
  private async ahead(place: Place, { name, target }: Remote, base: string): Promise<number | null> {
    const count = await git(place, ['rev-list', '--count', base, `^refs/remotes/${name}/${target}`], { accept: [128] });
    return count.trim() ? Number(count) : null;
  }

  private last = (projectId: string, kind: 'merge' | 'pull') => this.db.sql.prepare('SELECT * FROM integrations WHERE project_id = ? AND kind = ? ORDER BY rowid DESC LIMIT 1').get(projectId, kind) as Row | undefined;

  /** The last merge, as long as nothing was added after it and nobody else has it. */
  private async undoable(project: Project, place: Place, now: { branch: string | null; commit: string | null }, dirty: string | null): Promise<Integration['undo']> {
    const m = this.last(project.id, 'merge');
    if (m?.status !== 'Done' || now.commit !== m.to_commit || now.branch !== m.branch) return null;
    if (m.repository_path !== path.resolve(project.repositoryPath!)) return null;
    if ((await git(place, ['for-each-ref', '--count=1', '--contains', m.to_commit as string, 'refs/remotes/'])).trim()) return null;
    return { id: m.id as string, branch: m.branch as string, tasks: JSON.parse(m.tasks as string), at: m.ended_at as string, blocker: dirty };
  }

  /** What a stop of Atlas left without an answer: Git knows. */
  private async settle(project: Project, place: Place) {
    for (const r of this.db.sql.prepare("SELECT * FROM integrations WHERE project_id = ? AND status = 'Started' ORDER BY rowid").all(project.id) as Row[]) {
      if (this.going.get(project.id) === r.id) continue;
      const tip = r.kind === 'pull' ? null : (await git(place, ['rev-parse', '--verify', '--quiet', `refs/heads/${r.branch}`], { accept: [1] })).trim();
      if (tip && tip === r.to_commit) this.close(project, r.id as string, null);
      else this.close(project, r.id as string, tr('Atlas s’est arrêté avant la fin.'));
    }
  }

  private begin(project: Project, row: { kind: 'merge' | 'undo' | 'pull'; branch: string; remote?: string; url?: string; from: string | null; to: string; tasks: number[] }): string {
    if (this.going.has(project.id)) throw new ConflictException(tr('Une fusion ou un envoi est déjà en cours dans ce projet.'));
    const id = randomUUID();
    this.db.sql
      .prepare('INSERT INTO integrations (id, project_id, repository_path, kind, branch, remote, url, from_commit, to_commit, tasks, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, project.id, path.resolve(project.repositoryPath!), row.kind, row.branch, row.remote ?? null, row.url ?? null, row.from, row.to, JSON.stringify(row.tasks), new Date().toISOString());
    this.going.set(project.id, id);
    return id;
  }

  /** Records how it went, once. */
  private close(project: Project, id: string, error: string | null) {
    const r = this.db.sql.prepare('SELECT * FROM integrations WHERE id = ?').get(id) as Row;
    if (r.status !== 'Started') return;
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.sql.prepare('UPDATE integrations SET status = ?, error = ?, ended_at = ? WHERE id = ?').run(error ? 'Failed' : 'Done', error, now, id);
      if (error) return;
      const tasks = (JSON.parse(r.tasks as string) as number[]).map((n) => `T-${n}`);
      const action = ({ merge: 'work.merged', undo: 'work.unmerged', pull: 'work.sent' } as const)[r.kind as 'merge'];
      this.audit.record({ action, objectType: 'project', objectId: project.id, objectLabel: project.name, projectId: project.id, before: null, after: { branch: r.branch as string, commit: r.to_commit as string, tasks } }, now);
    });
    if (error) return;
    const work = (JSON.parse(r.tasks as string) as number[]).map((n) => `T-${n}`).join(', ');
    this.updates.say(project.id, `integration:${id}`, {
      merge: tr`J’ai fusionné ${work} dans **${r.branch}**, comme tu l’as demandé. Rien n’est envoyé ailleurs. Tant que tu n’ajoutes rien après, tu peux l’annuler depuis la page Git du projet.`,
      undo: tr`J’ai annulé la dernière fusion : **${r.branch}** est revenue comme avant. Le travail de ${work} est intact et attend de nouveau.`,
      pull: tr`J’ai envoyé ${work} sur GitHub, dans la branche **${r.branch}**. Ta branche n’a pas bougé. [Ouvre la demande sur GitHub](${r.url}) pour la relire et la créer.`,
    }[r.kind as 'merge']);
  }

  /** Does it, then says how it went. A refusal of Git leaves everything as it was. */
  private async carry(project: Project, id: string, work: () => Promise<unknown>) {
    try {
      await work();
      this.close(project, id, null);
    } catch (error) {
      if (this.db.sql.isOpen) this.close(project, id, error instanceof Error ? error.message : String(error));
      throw error instanceof GitProblem ? new ConflictException(error.message) : error;
    } finally {
      this.going.delete(project.id);
      this.pages.changed();
    }
  }

  private async confirmed(project: Project, seen: Seen) {
    if (project.repositoryState !== 'git') throw new ConflictException(tr('Le dossier du projet n’est pas un dépôt Git.'));
    const found = await this.look(project).catch((error: unknown) => {
      throw error instanceof GitProblem ? new ConflictException(error.message) : error;
    });
    if (found.state.base !== seen.base || found.state.seal !== seen.seal) throw new ConflictException(tr(MOVED));
    if (!found.built?.tasks.length) throw new ConflictException(tr('Aucun travail accepté n’attend.'));
    return { ...found, built: found.built, numbers: found.built.tasks.map((t) => t.number) };
  }

  merge(projectId: string, seen: Seen): Promise<Integration> {
    const project = this.projects.getOpen(projectId);
    return this.combined.inTurn(project, async () => {
      const { state, built, place, numbers } = await this.confirmed(project, seen);
      if (state.blocker) throw new ConflictException(state.blocker);
      const id = this.begin(project, { kind: 'merge', branch: state.branch!, from: state.base!, to: built.head, tasks: numbers });
      await this.carry(project, id, async () => {
        try {
          // Forward only: Git refuses if the branch moved, or if a file that it does not know would be replaced, ignored ones included.
          await git(place, ['merge', '--ff-only', '--no-overwrite-ignore', '--no-autostash', '--no-verify-signatures', '-q', built.head], { timeoutMs: PUSH_MS });
        } catch (error) {
          throw error instanceof GitProblem ? new GitProblem(inTheWay(error.message) ?? error.message) : error;
        }
      });
      return this.state(projectId);
    });
  }

  undo(projectId: string, { id: wanted }: z.output<typeof undoSchema>): Promise<Integration> {
    const project = this.projects.getOpen(projectId);
    return this.combined.inTurn(project, async () => {
      const { undo } = await this.state(projectId);
      if (undo?.id !== wanted) throw new ConflictException(tr('Cette fusion ne peut plus être annulée : quelque chose a été ajouté après, ou elle a déjà été partagée.'));
      if (undo.blocker) throw new ConflictException(undo.blocker);
      const m = this.db.sql.prepare('SELECT * FROM integrations WHERE id = ?').get(wanted) as Row;
      const id = this.begin(project, { kind: 'undo', branch: undo.branch, from: m.to_commit as string, to: m.from_commit as string, tasks: undo.tasks });
      // --keep: refuses rather than lose a change that is not recorded.
      await this.carry(project, id, () => git({ repo: project.repositoryPath! }, ['reset', '-q', '--keep', m.from_commit as string], { timeoutMs: PUSH_MS }));
      return this.state(projectId);
    });
  }

  /** Sends a branch of its own to GitHub. The owner creates the request there, so Atlas holds no password. */
  async pull(projectId: string, seen: Seen): Promise<{ url: string; state: Integration }> {
    const project = this.projects.getOpen(projectId);
    const { url, id, send } = await this.combined.inTurn(project, async () => {
      const { state, built, remote, place, numbers, landed } = await this.confirmed(project, seen);
      if (!remote) throw new ConflictException(tr('Ce projet n’est pas relié à GitHub.'));
      const { branch, from } = await this.name(project, place, remote, built.head, landed);
      const url = page(remote, branch, project, built, state);
      const id = this.begin(project, { kind: 'pull', branch, remote: remote.name, url, from, to: built.head, tasks: numbers });
      // No force: if the branch holds something else there, GitHub refuses.
      // The sign-in kept by Git is chosen by these, which programs started by Atlas do not get otherwise.
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(GCM_|GIT_SSH|SSH_)/i.test(k))) as Record<string, string>;
      const push = ['push', '--no-verify', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', remote.name, `${built.head}:refs/heads/${branch}`];
      return { url, id, send: () => git(place, push, { timeoutMs: PUSH_MS, env }) };
    });
    // Outside the turn: the network can be slow, and agents must not wait for it.
    await this.carry(project, id, async () => {
      try {
        await send();
      } catch (error) {
        throw error instanceof GitProblem ? new GitProblem(refusedBy(error.message)) : error;
      }
    });
    return { url, state: await this.state(projectId) };
  }

  /** The branch of the last request while its work is still waiting, or a new one. */
  private async name(project: Project, place: Place, remote: Remote, head: string, landed: string[]): Promise<{ branch: string; from: string | null }> {
    const last = this.last(project.id, 'pull');
    if (last?.status === 'Done' && last.remote === remote.name && !landed.includes(last.to_commit as string) && (await contains(place, head, last.to_commit as string))) return { branch: last.branch as string, from: last.to_commit as string };
    const taken = new Set([
      ...(this.db.sql.prepare("SELECT branch FROM integrations WHERE repository_path = ? AND kind = 'pull' AND status <> 'Failed'").all(path.resolve(project.repositoryPath!)) as Row[]).map((r) => r.branch),
      ...(await git(place, ['for-each-ref', '--format=%(refname:lstrip=3)', `refs/remotes/${remote.name}/atlas/`])).split('\n'),
    ]);
    // Two people can use Atlas on the same repository: the commit makes the name their own.
    for (let n = 1; ; n++) {
      const branch = `atlas/travail-${head.slice(0, 8)}${n > 1 ? `-${n}` : ''}`;
      if (!taken.has(branch)) return { branch, from: null };
    }
  }
}

/** Files of the owner that Git does not know and that the work would replace. */
function inTheWay(message: string): string | null {
  if (!/would be overwritten by merge/.test(message)) return null;
  const files = message.split('\n').filter((l) => l.startsWith('\t')).map((l) => l.trim());
  return tr`Ces fichiers de ton dossier ne sont pas dans Git et seraient remplacés : ${few(files)}. Déplace-les, puis recommence. Rien n’a été changé.`;
}
function refusedBy(message: string): string {
  if (/could not read Username|Authentication failed|Permission denied|terminal prompts disabled|\b403\b|\b401\b/i.test(message)) return tr('GitHub a refusé l’accès. Connecte Git à ton compte GitHub une fois (par exemple avec « git push » dans un terminal), puis recommence. Rien n’a été envoyé.');
  if (/Repository not found|does not exist|\b404\b/i.test(message)) return tr('GitHub ne trouve pas ce dépôt, ou ton compte n’y a pas accès. Rien n’a été envoyé.');
  if (/Could not resolve host|unable to access|timed out|connection/i.test(message)) return tr('GitHub ne répond pas. Vérifie ta connexion, puis recommence.');
  return message;
}

/** GitHub's own page to create a request, already filled in. It takes a long address, but not an endless one. */
function page(remote: Remote, branch: string, project: Project, built: Built, state: Integration): string {
  const one = built.tasks.length === 1 ? built.tasks[0]! : null;
  const title = one ? `T-${one.number} : ${one.title}` : tr`${project.name} : ${built.tasks.length} tâches`;
  const passed = project.checks.map((c, i) => ({ name: c.name, all: built.tasks.every((t) => t.runs[i]?.status === 'Passed') })).filter((c) => c.all).map((c) => c.name);
  const lines = [
    ...built.tasks.map((t) => `- T-${t.number} : ${t.title}`),
    '',
    ...(passed.length ? [tr`Vérifications réussies ${state.verified ? tr('sur l’ensemble') : tr('sur chaque tâche')} : ${passed.join(', ')}.`] : []),
    tr`${state.files.length} {0|fichier modifié|fichiers modifiés}. Préparé avec Atlas.`,
  ];
  const whole = (n: number) => {
    const body = n < lines.length ? [...lines.slice(0, n), '- …'] : lines;
    return `https://github.com/${remote.repository}/compare/${[remote.target, branch].map((b) => b.split('/').map(encodeURIComponent).join('/')).join('...')}?${new URLSearchParams({ quick_pull: '1', title: title.slice(0, 200), body: body.join('\n') })}`;
  };
  let n = lines.length;
  while (n > 1 && whole(n).length > 6000) n--;
  return whole(n);
}

const Id = () => Param('id', ParseUUIDPipe);

@Controller('api/projects/:id/integration')
export class IntegrationsController {
  constructor(@Inject(Integrations) private readonly integrations: Integrations) {}
  @Get()
  state(@Id() id: string) {
    return this.integrations.state(id);
  }
  @Post('merge')
  @HttpCode(200)
  merge(@Id() id: string, @Body(new ZodPipe(integrateSchema)) b: Seen) {
    return this.integrations.merge(id, b);
  }
  @Post('pull')
  @HttpCode(200)
  pull(@Id() id: string, @Body(new ZodPipe(integrateSchema)) b: Seen) {
    return this.integrations.pull(id, b);
  }
  @Post('undo')
  @HttpCode(200)
  undo(@Id() id: string, @Body(new ZodPipe(undoSchema)) b: z.output<typeof undoSchema>) {
    return this.integrations.undo(id, b);
  }
}
