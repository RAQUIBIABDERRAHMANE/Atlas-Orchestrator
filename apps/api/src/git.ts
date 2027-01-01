import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type ChangedFile, type Commit, type ConflictFile, type FileChange, type FileDiff, later, tr } from '@atlas/shared';
import { capture, childEnv } from './processes.js';
import { redact } from './redact.js';

export class GitProblem extends Error {}

/** Where to run Git. In a working copy both paths are explicit: the `.git` file inside it can be rewritten by an agent. */
export type Place = { repo: string } | { gitDir: string; workTree: string };

const NO_HOOKS = path.join(tmpdir(), 'atlas-no-hooks');
/** Atlas runs Git outside any sandbox on files an agent wrote, so nothing in the repository may start a program. */
const SAFE = ['core.fsmonitor=false', 'core.quotepath=false', 'core.longpaths=true', 'commit.gpgsign=false', 'gc.auto=0', 'maintenance.auto=false', 'advice.detachedHead=false'];

export async function git(place: Place, args: string[], options: { timeoutMs?: number; accept?: number[]; input?: string; config?: string[]; env?: Record<string, string> } = {}): Promise<string> {
  mkdirSync(NO_HOOKS, { recursive: true });
  const where = 'repo' in place ? ['-C', place.repo] : ['--git-dir', place.gitDir, '--work-tree', place.workTree];
  const cwd = 'repo' in place ? place.repo : place.workTree;
  if (!existsSync(cwd)) throw new GitProblem(tr`Dossier introuvable : ${cwd}`);
  const { code, stdout, stderr, problem } = await capture(
    { command: 'git', args: [...where, ...[...SAFE, `core.hooksPath=${NO_HOOKS}`, ...(options.config ?? [])].flatMap((c) => ['-c', c]), ...args] },
    { cwd, timeoutMs: options.timeoutMs ?? 60_000, input: options.input, env: { ...childEnv(), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, LC_ALL: 'C', ...options.env } },
  );
  if (problem === 'missing') throw new GitProblem(tr('Git est introuvable sur ce PC.'));
  if (problem === 'timeout') throw new GitProblem(tr('Git n’a pas répondu à temps.'));
  if (code !== 0 && !options.accept?.includes(code ?? -1)) throw new GitProblem(tr`Git a refusé (${args[0]}) : ${redact(stderr.trim() || tr`code ${code}`).slice(0, 500)}`);
  return stdout;
}

const nul = (text: string) => text.split('\0').filter(Boolean);

export interface Checkout {
  /** Null before the first commit. */
  commit: string | null;
  /** Null when no branch is checked out. */
  branch: string | null;
  /** Uncommitted changes, new files included. */
  files: FileChange[];
}
/** Commit, branch and uncommitted changes in one call: each Git start costs more than what it does. */
export async function checkout(place: Place, untracked: 'all' | 'normal' | 'no' = 'all'): Promise<Checkout> {
  const lines = nul(await git(place, ['status', '--porcelain=v2', '--branch', '-z', `--untracked-files=${untracked}`, '--no-renames']));
  const header = (name: string) => lines.find((l) => l.startsWith(`# branch.${name} `))?.slice(name.length + 10);
  const [oid, branch] = [header('oid'), header('head')];
  const files = lines.flatMap((l): FileChange[] => {
    if (l.startsWith('? ')) return [{ change: 'A', path: l.slice(2) }];
    // "1 XY …" has 8 fields before the path, "u XY …" has 10.
    if (!/^[1u] /.test(l)) return [];
    const parts = l.split(' ');
    return [{ change: parts[1]!.replaceAll('.', '')[0]!, path: parts.slice(l[0] === '1' ? 8 : 10).join(' ') }];
  });
  return { commit: !oid || oid === '(initial)' ? null : oid, branch: !branch || branch === '(detached)' ? null : branch, files };
}

export async function changedBetween(place: Place, from: string, to: string): Promise<FileChange[]> {
  const parts = nul(await git(place, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-status', '-z', from, to]));
  return parts.flatMap((_, i) => (i % 2 ? [] : [{ change: parts[i]![0]!, path: parts[i + 1]! }]));
}

/** Files that decide what the project's checks run. */
const AFFECTS_CHECKS = /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|makefile|pyproject\.toml|[^/]*config[^/]*\.[cm]?[jt]s(on)?|tsconfig[^/]*\.json|\.npmrc|\.git(attributes|ignore|modules)|\.eslintrc[^/]*|conftest\.py)$|(^|\/)(tests?|__tests__|specs?|scripts|\.github|\.husky)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$/i;
/** `--text`: an agent can mark a file as binary in .gitattributes to hide what it changed. */
const HONEST = ['--no-ext-diff', '--no-textconv', '--no-renames', '--text', '--ignore-submodules=none'];
export async function changedLines(place: Place, from: string, to: string): Promise<ChangedFile[]> {
  const [files, counts] = await Promise.all([changedBetween(place, from, to), git(place, ['diff', ...HONEST, '--numstat', '-z', from, to])]);
  const lines = new Map(nul(counts).map((l) => l.split('\t')).map(([a, d, ...p]) => [p.join('\t'), [Number(a) || 0, Number(d) || 0]] as const));
  return files.map((f) => ({ ...f, additions: lines.get(f.path)?.[0] ?? 0, deletions: lines.get(f.path)?.[1] ?? 0, affectsChecks: AFFECTS_CHECKS.test(f.path) }));
}
const DIFF_LIMIT = 300_000;
export async function diffOf(place: Place, from: string, to: string, file: string): Promise<FileDiff> {
  const text = await git(place, ['--literal-pathspecs', 'diff', ...HONEST, '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--unified=3', from, to, '--', file]);
  const binary = text.includes('\0');
  return { path: file, text: binary ? '' : text.slice(0, DIFF_LIMIT), binary, truncated: !binary && text.length > DIFF_LIMIT };
}

export async function commitsBetween(place: Place, from: string, to: string): Promise<Commit[]> {
  const parts = nul(await git(place, ['log', '-z', '--max-count=100', '--format=%H %s', `${from}..${to}`]));
  return parts.map((p) => ({ hash: p.slice(0, p.indexOf(' ')), subject: redact(p.slice(p.indexOf(' ') + 1)).slice(0, 200) }));
}

export const head = async (place: Place) => (await git(place, ['rev-parse', '--verify', 'HEAD'])).trim();
/** True when `commit` is already part of `ref`. */
export async function contains(place: Place, ref: string, commit: string): Promise<boolean> {
  const count = await git(place, ['rev-list', '--count', '--max-count=1', commit, `^${ref}`], { accept: [128] });
  return count.trim() === '0';
}

/** The commit that joins both, made without any working folder. A list of files when they contradict each other. The same `at` (in seconds) gives the same commit again. `known`: what both already have, when history does not say it. */
export async function join(place: Place, ours: string, theirs: string, message: string, { at, known }: { at?: number; known?: string } = {}): Promise<{ commit: string } | { conflicts: string[] }> {
  if (await contains(place, ours, theirs)) return { commit: ours };
  if (await contains(place, theirs, ours)) return { commit: theirs };
  const merge = ['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', ...(known ? [`--merge-base=${known}`] : []), ours, theirs];
  const [tree, ...conflicts] = nul(await git(place, merge, { accept: [1] }));
  if (conflicts.length) return { conflicts: [...new Set(conflicts)] };
  // Refuses here if Git reported a problem without naming a file.
  await git(place, merge);
  const commit = await git(place, ['commit-tree', tree!, '-p', ours, '-p', theirs, '-F', '-'], { input: message, config: ['user.name=Atlas', 'user.email=atlas@localhost'], ...(at && { env: { GIT_AUTHOR_DATE: `${at} +0000`, GIT_COMMITTER_DATE: `${at} +0000` } }) });
  return { commit: commit.trim() };
}

export async function mergeBase(place: Place, one: string, other: string): Promise<string | null> {
  return (await git(place, ['merge-base', one, other], { accept: [1] })).trim() || null;
}
/** How many commits of the owner are searched for work that came back squashed into one. */
const SEARCHED = 60;
/** The commit of `branch` that already holds everything in `work`: by history, or because joining it there would change nothing. */
export async function landing(place: Place, branch: string, work: string): Promise<string | null> {
  if (await contains(place, branch, work)) return branch;
  const since = await mergeBase(place, branch, work);
  if (!since) return null;
  // Oldest first: once the owner changes that code again, joining it no longer says anything.
  const commits = (await git(place, ['log', '--first-parent', '--reverse', '--format=%H %T', `${since}..${branch}`])).split('\n').filter(Boolean).slice(-SEARCHED);
  for (const line of commits) {
    const [commit, tree] = line.split(' ') as [string, string];
    if (nul(await git(place, ['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', commit, work], { accept: [1] })).join() === tree) return commit;
  }
  return null;
}

/** Files that contradict each other, without writing anything. */
export async function contradiction(place: Place, ours: string, theirs: string): Promise<string[]> {
  if ((await contains(place, ours, theirs)) || (await contains(place, theirs, ours))) return [];
  return [...new Set(nul(await git(place, ['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', ours, theirs], { accept: [1] })).slice(1))];
}
/** Content and mode of each file in a commit. A missing file has no entry. */
export async function blobs(place: Place, commit: string, paths: string[]): Promise<Map<string, string>> {
  const lines = nul(await git(place, ['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', commit, '--', ...paths]));
  return new Map(lines.map((l) => [l.slice(l.indexOf('\t') + 1), l.slice(0, l.indexOf('\t'))]));
}

const MARKS = /^(<{7}|\|{7}|>{7})( |\r?$)/m;
/** Conflict marks left in files. Links are not followed: an agent may have made them. */
export function marked(root: string, files: string[]): string[] {
  return files.filter((f) => {
    const file = path.join(root, f);
    return lstatSync(file, { throwIfNoEntry: false })?.isFile() && MARKS.test(readFileSync(file, 'utf8'));
  });
}
/** The same, plus a lone separator that neither original version had: some documents contain one. */
export async function unfinished(place: { gitDir: string; workTree: string }, files: string[], sides: string[]): Promise<string[]> {
  const line = /^={7}\r?$/m;
  const left = new Set(marked(place.workTree, files));
  for (const f of files) {
    const file = path.join(place.workTree, f);
    if (left.has(f) || !lstatSync(file, { throwIfNoEntry: false })?.isFile() || !line.test(readFileSync(file, 'utf8'))) continue;
    const before = await Promise.all(sides.map((c) => git(place, ['cat-file', 'blob', `${c}:${f}`], { accept: [128] })));
    if (!before.some((text) => line.test(text))) left.add(f);
  }
  return [...left];
}
/** Which of these names are files of the project. A name without a folder may be in any of them. */
export async function tracked(place: Place, names: string[]): Promise<string[]> {
  if (!names.length) return [];
  const files = nul(await git(place, ['ls-files', '-z'])).map((f) => f.toLowerCase());
  return names.filter((n) => files.some((f) => f === n || f.endsWith(`/${n}`)));
}
/**
 * Folder links above files of the copy. Git for Windows goes through them: recording the work would copy files from
 * elsewhere, and putting the copy back would then delete them there.
 */
export async function folderLinks(place: { gitDir: string; workTree: string }): Promise<string[]> {
  const [present, recorded] = await Promise.all([git(place, ['ls-files', '-z', '-c', '-o', '--exclude-standard']), git(place, ['ls-tree', '-r', '-z', '--name-only', 'HEAD'])]);
  const folders = new Set<string>();
  for (const file of [...nul(present), ...nul(recorded)]) for (let d = path.posix.dirname(file); d !== '.' && !folders.has(d); d = path.posix.dirname(d)) folders.add(d);
  const links: string[] = [];
  for (const d of [...folders].toSorted()) if (!links.some((l) => d.startsWith(`${l}/`)) && lstatSync(path.join(place.workTree, d), { throwIfNoEntry: false })?.isSymbolicLink()) links.push(d);
  return links;
}

/** Scripts that a package manager starts by itself while it installs. */
const INSTALL_SCRIPTS = /^(pre|post)?(install|prepare)$|^prepublish$/;
const INSTALL_SETTINGS = /(^|\/)(\.npmrc|\.yarnrc|\.yarnrc\.yml|\.pnpmfile\.cjs|pnpm-workspace\.yaml|binding\.gyp|setup\.py|composer\.json)$/;
/** A library from an address, a file or a Git repository. The usual registry and folders of the project are not. */
const elsewhere = (from: string) => /[:/]/.test(from) && !/^(npm|workspace|catalog):/.test(from) && !/^(file|link|portal):(?!.*\.t(ar\.)?gz$)/.test(from);
/**
 * What `command` would run in this copy because of work that is not in the owner's own branch yet. An agent wrote it,
 * and preparing a copy is not isolated: it needs the Internet. Reads the files as they are now, recorded or not.
 */
export async function newInstallSteps(place: { gitDir: string; workTree: string }, command: string, owner: string): Promise<string[]> {
  const parse = (text: string) => {
    try {
      const { scripts, dependencies, devDependencies, optionalDependencies } = JSON.parse(text) as Record<string, object | undefined>;
      return { scripts: Object.entries(scripts ?? {}), libraries: Object.entries({ ...dependencies, ...devDependencies, ...optionalDependencies }) };
    } catch {
      return { scripts: [], libraries: [] };
    }
  };
  // `npm run x` can start any of them.
  const all = /\b(run|run-script)\b|\byarn\s+(?!install\b|add\b|-)\w/.test(command);
  const called = command.replaceAll('\\', '/');
  const [changed, added] = await Promise.all([git(place, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', owner]), git(place, ['ls-files', '-o', '--exclude-standard', '-z'])]);
  const steps: string[] = [];
  for (const file of new Set([...nul(changed), ...nul(added)])) {
    const here = path.join(place.workTree, file);
    if (!lstatSync(here, { throwIfNoEntry: false })?.isFile()) continue;
    if (/(^|\/)package\.json$/.test(file)) {
      const before = parse(await git(place, ['cat-file', 'blob', `${owner}:${file}`], { accept: [128] }));
      const after = parse(readFileSync(here, 'utf8'));
      const same = (list: [string, unknown][], [name, value]: [string, unknown]) => list.some(([n, v]) => n === name && v === value);
      for (const s of after.scripts) if ((all || INSTALL_SCRIPTS.test(s[0])) && !same(before.scripts, s)) steps.push(tr`${file}, « ${s[0]} » : ${String(s[1]).slice(0, 200)}`);
      for (const l of after.libraries) if (elsewhere(String(l[1])) && !same(before.libraries, l)) steps.push(tr`${file}, bibliothèque « ${l[0]} » : ${String(l[1]).slice(0, 200)}`);
    } else if (INSTALL_SETTINGS.test(file) || called.includes(file)) steps.push(file);
  }
  return steps;
}
export const merging = (gitDir: string) => existsSync(path.join(gitDir, 'MERGE_HEAD'));

/** Starts joining `theirs` in a working copy and leaves the disagreements in its files. No agent's program or Git hook runs. */
export async function beginMerge(place: { gitDir: string; workTree: string }, theirs: string): Promise<ConflictFile[]> {
  await git(place, ['merge', '--no-commit', '--no-ff', '--no-verify', '-q', theirs], { accept: [1], timeoutMs: 300_000, config: ['merge.conflictStyle=diff3', 'rerere.enabled=false', 'user.name=Atlas', 'user.email=atlas@localhost'] });
  if (!merging(place.gitDir) && !(await contains(place, 'HEAD', theirs))) throw new GitProblem(tr('Git n’a pas pu commencer à réunir les deux travaux dans la copie.'));
  const stages = new Map<string, string>();
  for (const l of nul(await git(place, ['ls-files', '-u', '-z']))) {
    const file = l.slice(l.indexOf('\t') + 1);
    stages.set(file, (stages.get(file) ?? '') + l.slice(0, l.indexOf('\t')).split(' ')[2]);
  }
  return [...stages].map(([file, s]) => {
    const kind = !s.includes('3') ? 'deleted-theirs' : !s.includes('2') ? 'deleted-ours' : marked(place.workTree, [file]).length ? 'text' : 'whole';
    return { path: file, kind };
  });
}

/** What an agent has no reason to touch. Compared after each attempt. */
export interface RepositorySnapshot {
  /** Every ref except the working branches Atlas creates. */
  refs: Record<string, string>;
  head: string;
  status: string;
  /** Repository settings and hooks: they can make Git run programs. */
  config: string;
}
export async function snapshot(repo: string): Promise<RepositorySnapshot> {
  const place = { repo };
  const [refList, commonDir, { branch, commit, files }] = await Promise.all([
    git(place, ['for-each-ref', '--format=%(refname) %(objectname)']), git(place, ['rev-parse', '--git-common-dir']), checkout(place, 'normal'),
  ]);
  const refs = Object.fromEntries(refList.split('\n').filter((l) => l && !l.startsWith('refs/heads/atlas/')).map((l) => l.split(' ') as [string, string]));
  const common = path.resolve(repo, commonDir.trim());
  const hash = createHash('sha256');
  for (const file of ['config', 'config.worktree', 'info/attributes']) hash.update(existsSync(path.join(common, file)) ? readFileSync(path.join(common, file)) : '-');
  const hooks = path.join(common, 'hooks');
  if (existsSync(hooks)) for (const e of readdirSync(hooks, { withFileTypes: true })) hash.update(e.isFile() ? `${e.name}${readFileSync(path.join(hooks, e.name), 'base64')}` : e.name);
  const status = createHash('sha256').update(JSON.stringify(files)).digest('hex');
  return { refs, head: `${branch} ${commit}`, status, config: hash.digest('hex') };
}
/** A branch that Atlas itself moved, because the owner asked for it. */
export interface Move {
  ref: string;
  /** Null when the branch did not exist. */
  from: string | null;
  to: string;
}
/** `before`, with what Atlas did since on the owner's request: that is no surprise. */
export function expected(before: RepositorySnapshot, after: RepositorySnapshot, moves: Move[]): RepositorySnapshot {
  const leads = (ref: string, from: string | undefined, to: string | undefined) => {
    let at = from ?? null;
    for (const m of moves) if (m.ref === ref && m.from === at) if ((at = m.to) === to) return true;
    return false;
  };
  const refs = { ...before.refs };
  for (const { ref } of moves) if (after.refs[ref] && leads(ref, before.refs[ref], after.refs[ref])) refs[ref] = after.refs[ref];
  const [was, is] = [before.head, after.head].map((h) => ({ branch: h.slice(0, h.lastIndexOf(' ')), commit: h.slice(h.lastIndexOf(' ') + 1) }));
  const same = was!.branch === is!.branch && leads(`refs/heads/${was!.branch}`, was!.commit, is!.commit);
  return { ...before, refs, head: same ? after.head : before.head };
}
export const SETTINGS_CHANGED = later('Les réglages Git ou les hooks du dépôt ont changé.');
/** Differences in plain words. The owner may have made them: Atlas cannot tell. */
export function unexpected(before: RepositorySnapshot, after: RepositorySnapshot): string[] {
  const names = [...new Set([...Object.keys(before.refs), ...Object.keys(after.refs)])].filter((r) => before.refs[r] !== after.refs[r]).map((r) => r.replace(/^refs\/(heads|remotes|tags)\//, ''));
  const seen = [
    ...(names.length ? [tr`Des branches ou étiquettes ont changé : ${names.slice(0, 10).join(', ')}.`] : []),
    ...(before.head !== after.head && !names.length ? [tr('Le dossier principal a changé de branche.')] : []),
    ...(before.status !== after.status ? [tr('Des fichiers du dossier principal ont changé.')] : []),
    ...(before.config !== after.config ? [tr(SETTINGS_CHANGED)] : []),
  ];
  return seen.map((s) => tr`Hors de la copie de travail, pendant l’exécution : ${s} Si ce n’est pas toi, vérifie-le.`);
}
