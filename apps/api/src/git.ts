import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ChangedFile, Commit, ConflictFile, FileChange, FileDiff } from '@atlas/shared';
import { capture, childEnv } from './processes.js';
import { redact } from './redact.js';

export class GitProblem extends Error {}

/** Where to run Git. In a working copy both paths are explicit: the `.git` file inside it can be rewritten by an agent. */
export type Place = { repo: string } | { gitDir: string; workTree: string };

const NO_HOOKS = path.join(tmpdir(), 'atlas-no-hooks');
/** Atlas runs Git outside any sandbox on files an agent wrote, so nothing in the repository may start a program. */
const SAFE = ['core.fsmonitor=false', 'core.quotepath=false', 'core.longpaths=true', 'commit.gpgsign=false', 'gc.auto=0', 'maintenance.auto=false', 'advice.detachedHead=false'];

export async function git(place: Place, args: string[], options: { timeoutMs?: number; accept?: number[]; input?: string; config?: string[] } = {}): Promise<string> {
  mkdirSync(NO_HOOKS, { recursive: true });
  const where = 'repo' in place ? ['-C', place.repo] : ['--git-dir', place.gitDir, '--work-tree', place.workTree];
  const cwd = 'repo' in place ? place.repo : place.workTree;
  if (!existsSync(cwd)) throw new GitProblem(`Dossier introuvable : ${cwd}`);
  const { code, stdout, stderr, problem } = await capture(
    { command: 'git', args: [...where, ...[...SAFE, `core.hooksPath=${NO_HOOKS}`, ...(options.config ?? [])].flatMap((c) => ['-c', c]), ...args] },
    { cwd, timeoutMs: options.timeoutMs ?? 60_000, input: options.input, env: { ...childEnv(), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, LC_ALL: 'C' } },
  );
  if (problem === 'missing') throw new GitProblem('Git est introuvable sur ce PC.');
  if (problem === 'timeout') throw new GitProblem('Git n’a pas répondu à temps.');
  if (code !== 0 && !options.accept?.includes(code ?? -1)) throw new GitProblem(`Git a refusé (${args[0]}) : ${redact(stderr.trim() || `code ${code}`).slice(0, 500)}`);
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
export async function checkout(place: Place, untracked: 'all' | 'normal' = 'all'): Promise<Checkout> {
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

/** The commit that joins both, made without any working folder. A list of files when they contradict each other. */
export async function join(place: Place, ours: string, theirs: string, message: string): Promise<{ commit: string } | { conflicts: string[] }> {
  if (await contains(place, ours, theirs)) return { commit: ours };
  if (await contains(place, theirs, ours)) return { commit: theirs };
  const merge = ['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', ours, theirs];
  const [tree, ...conflicts] = nul(await git(place, merge, { accept: [1] }));
  if (conflicts.length) return { conflicts: [...new Set(conflicts)] };
  // Refuses here if Git reported a problem without naming a file.
  await git(place, merge);
  const commit = await git(place, ['commit-tree', tree!, '-p', ours, '-p', theirs, '-F', '-'], { input: message, config: ['user.name=Atlas', 'user.email=atlas@localhost'] });
  return { commit: commit.trim() };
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
export const merging = (gitDir: string) => existsSync(path.join(gitDir, 'MERGE_HEAD'));

/** Starts joining `theirs` in a working copy and leaves the disagreements in its files. No agent's program or Git hook runs. */
export async function beginMerge(place: { gitDir: string; workTree: string }, theirs: string): Promise<ConflictFile[]> {
  await git(place, ['merge', '--no-commit', '--no-ff', '--no-verify', '-q', theirs], { accept: [1], timeoutMs: 300_000, config: ['merge.conflictStyle=diff3', 'rerere.enabled=false', 'user.name=Atlas', 'user.email=atlas@localhost'] });
  if (!merging(place.gitDir) && !(await contains(place, 'HEAD', theirs))) throw new GitProblem('Git n’a pas pu commencer à réunir les deux travaux dans la copie.');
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
export const SETTINGS_CHANGED = 'Les réglages Git ou les hooks du dépôt ont changé.';
/** Differences in plain words. The owner may have made them: Atlas cannot tell. */
export function unexpected(before: RepositorySnapshot, after: RepositorySnapshot): string[] {
  const names = [...new Set([...Object.keys(before.refs), ...Object.keys(after.refs)])].filter((r) => before.refs[r] !== after.refs[r]).map((r) => r.replace(/^refs\/(heads|remotes|tags)\//, ''));
  const seen = [
    ...(names.length ? [`Des branches ou étiquettes ont changé : ${names.slice(0, 10).join(', ')}.`] : []),
    ...(before.head !== after.head && !names.length ? ['Le dossier principal a changé de branche.'] : []),
    ...(before.status !== after.status ? ['Des fichiers du dossier principal ont changé.'] : []),
    ...(before.config !== after.config ? [SETTINGS_CHANGED] : []),
  ];
  return seen.map((s) => `Hors de la copie de travail, pendant l’exécution : ${s} Si ce n’est pas toi, vérifie-le.`);
}
