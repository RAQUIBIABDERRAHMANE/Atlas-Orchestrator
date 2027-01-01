// Runs before each tool call of a Claude Code coding session (PreToolUse hook). It narrows what the session may do;
// it is not a sandbox: a program the agent writes and runs is not inspected (risk R1). What it refuses, nobody can allow.
// Every other command is a question for Atlas, which asks the owner unless it already knows the answer.
// Almost self-contained on purpose: Node starts this file directly, before each call.
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Language, later, setLanguage, tr } from '@atlas/shared/i18n';

/** Git commands that only read, or only touch the files of the working copy. Atlas makes the commits. */
const GIT = new Set(['status', 'diff', 'log', 'show', 'ls-files', 'ls-tree', 'grep', 'blame', 'rev-parse', 'rev-list', 'cat-file', 'describe', 'shortlog', 'merge-base', 'diff-tree', 'check-ignore', 'name-rev', 'help', 'version', 'add', 'rm', 'mv', 'restore', 'apply']);
const DEPLOY = new Set(['gh', 'glab', 'vercel', 'netlify', 'wrangler', 'flyctl', 'fly', 'heroku', 'firebase', 'railway', 'supabase', 'neonctl', 'hostinger', 'kubectl', 'helm', 'terraform', 'pulumi', 'aws', 'az', 'gcloud', 'twine', 'ssh', 'scp', 'sftp', 'rsync']);
const SYSTEM = new Set(['winget', 'choco', 'scoop', 'msiexec', 'reg', 'regedit', 'schtasks', 'sc', 'netsh', 'setx', 'shutdown', 'diskpart', 'format', 'bcdedit', 'takeown', 'icacls', 'net', 'runas', 'sudo', 'crontab', 'systemctl', 'stop-service', 'set-executionpolicy']);
const WRAPPERS = new Set(['env', 'command', 'builtin', 'exec', 'time', 'nohup', 'nice', 'timeout', 'xargs', 'start', 'npx', 'pnpx', 'bunx', 'winpty', 'stdbuf', 'then', 'do', 'else', '!', '{']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'cmd', 'powershell', 'pwsh', 'eval', 'iex', 'invoke-expression']);
const PACKAGES = new Set(['npm', 'pnpm', 'yarn', 'bun', 'cargo', 'docker', 'podman', 'poetry', 'uv', 'gem', 'dotnet']);

/** The only tools a coding session may use. A call to any other one is refused, whatever the session was started with. */
export const TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep'];

const NEVER = later('Atlas ne l’autorise jamais, même avec un accord. Dis dans ton compte rendu ce que le propriétaire doit faire lui-même.');

const words = (segment: string) => (segment.match(/"(?:\\.|[^"\\])*"|'[^']*'|[^\s"']+(?:"[^"]*"|'[^']*'|[^\s"']+)*/g) ?? []).map((w) => w.replace(/^(["'])([\s\S]*)\1$/, '$2'));

export interface Limits {
  cwd: string;
  /** Ports of Atlas itself: an agent must not approve its own work. */
  ports: string[];
}

/** An absolute, home or parent path that leaves the working copy. */
function outside(word: string, cwd: string): string | null {
  let p = word.replace(/^[^=\s]*=(?=[~/\\.]|[A-Za-z]:)/, '').replace(/^\d*>{1,2}/, '').replace(/^["']|["']$/g, '');
  if (/^\w[\w+.-]+:\/\//.test(p)) return null; // a URL
  if (/^(~|\$\{?HOME|\$\{?USERPROFILE|\$env:|%\w+%)/i.test(p)) return p;
  // Other ways to write a drive or another PC in Git Bash.
  p = p.replace(/^(\/proc)?\/cygdrive(?=\/)/i, '');
  if (/^(\/\/|\\\\)[^\\/]+[\\/]./.test(p)) return p;
  const drive = /^\/([a-zA-Z])(\/|$)/.exec(p);
  if (drive) p = `${drive[1]}:/${p.slice(3)}`;
  if (!/^[A-Za-z]:[\\/]/.test(p) && !/(^|[\\/])\.\.([\\/]|$)/.test(p)) return null;
  const relative = path.win32.relative(path.win32.resolve(cwd), path.win32.resolve(cwd, p));
  return relative === '..' || relative.startsWith('..\\') || path.win32.isAbsolute(relative) ? p : null;
}

/** Where a path really leads. What does not exist yet follows its nearest folder. */
function real(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(real(parent), path.basename(p));
  }
}

/** A relative path that a folder link takes out of the copy. The text alone does not show it. */
function throughLink(word: string, cwd: string): string | null {
  if (/^-|^\w[\w+.-]+:\/\//.test(word)) return null;
  const first = path.join(cwd, word.split(/[\\/]/).find((p) => p && p !== '.') ?? '');
  return existsSync(first) && outside(real(path.join(cwd, word)), real(cwd)) ? word : null;
}

function segmentProblem(segment: string, limits: Limits, depth: number): string | null {
  const all = words(segment.trim());
  let i = 0;
  while (i < all.length && (/^\w+=/.test(all[i]!) || /^[-\d]/.test(all[i]!) || WRAPPERS.has(all[i]!.toLowerCase()))) i++;
  const [first = '', ...rest] = all.slice(i);
  const program = first.split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  const args = rest.map((a) => a.toLowerCase());

  if (SHELLS.has(program)) {
    const inner = rest.filter((a) => !/^[-/]+\w+$/.test(a)).join(' ');
    const found = inner && depth < 4 ? problemWith(inner, limits, depth + 1) : null;
    if (found) return found;
  }
  if (program === 'git') {
    let g = 0;
    while (g < rest.length && rest[g]!.startsWith('-')) g += /^(-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--super-prefix)$/.test(rest[g]!) ? 2 : 1;
    const sub = rest[g] ?? 'help';
    const tail = rest.slice(g + 1);
    const readOnly = GIT.has(sub) || (sub === 'branch' && tail.every((a) => /^(-a|-r|-v|-vv|--all|--list|--show-current|--remotes)$/.test(a))) || (sub === 'stash' && tail[0] === 'list') || (sub === 'remote' && tail.every((a) => a === '-v')) || (sub === 'worktree' && tail[0] === 'list');
    if (!readOnly) return tr`« git ${sub} » : c’est Atlas qui gère les commits, les branches et les envois. Laisse simplement les fichiers modifiés.`;
  }
  if (DEPLOY.has(program)) return tr`« ${program} » agit hors de ce PC. ${tr(NEVER)}`;
  if (PACKAGES.has(program) && args.some((a) => /^(publish|login|adduser|token|push|unpublish|deprecate)$/.test(a))) return tr`« ${program} ${args[0]} » publie ou connecte un compte. ${tr(NEVER)}`;
  if (PACKAGES.has(program) && args.some((a) => a === '-g' || a === '--global' || a === '--location=global')) return tr('Une installation globale modifie ce PC : installe dans le projet, ou signale le besoin.');
  if (SYSTEM.has(program)) return tr`« ${program} » modifie ce PC. ${tr(NEVER)}`;
  if (/^(killall|pkill)$/.test(program) || (program === 'taskkill' && args.some((a) => /^\/+(im|fi)$/.test(a))) || (/^(stop-process|spps)$/.test(program) && args.some((a) => /^-(n|name|inputobject)/.test(a)))) return tr('Arrêter des programmes par leur nom pourrait arrêter ceux du propriétaire. Arrête seulement ce que tu as lancé, par son numéro.');
  for (const word of all) {
    const leaves = outside(word, limits.cwd) ?? throughLink(word, limits.cwd);
    if (leaves) return tr`« ${leaves} » est hors de la copie de travail.`;
  }
  return null;
}

/** Splits a command line into simple commands. Quoted text stays whole, except what the shell runs inside double quotes. */
function split(command: string): { parts: string[]; background: boolean } {
  const parts = [''];
  let quote = '';
  let background = false;
  const next = () => void parts.push('');
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (c === '\\' && quote !== "'" && /["'\\$`&;|() ]/.test(command[i + 1] ?? '')) {
      parts[parts.length - 1] += c + command[++i];
    } else if (quote === "'") {
      if (c === "'") quote = '';
      parts[parts.length - 1] += c;
    } else if (c === '`' || (c === '$' && command[i + 1] === '(')) {
      if (c === '$') i++;
      next();
    } else if (c === '"') {
      quote = quote ? '' : '"';
      parts[parts.length - 1] += c;
    } else if (quote) {
      parts[parts.length - 1] += c;
    } else if (c === "'") {
      quote = c;
      parts[parts.length - 1] += c;
    } else if (c === '&' && command[i + 1] !== '&' && command[i - 1] !== '&' && command[i - 1] !== '>' && command[i + 1] !== '>') {
      background = true;
      next();
    } else if (/[&|;\n()]/.test(c) && !(c === '&' && command[i - 1] === '>')) {
      next();
    } else parts[parts.length - 1] += c;
  }
  return { parts, background };
}

/** Why a shell command is refused; null when it may run. */
export function problemWith(command: string, limits: Limits, depth = 0): string | null {
  if (limits.ports.length && new RegExp(`(127\\.0\\.0\\.1|localhost|0\\.0\\.0\\.0|\\[::1?\\]):(${limits.ports.join('|')})\\b`, 'i').test(command)) return tr('L’adresse d’Atlas n’est pas accessible aux agents.');
  // The body of a here-document is text, unless a shell reads it.
  const text = command.replace(/^(.*)<<-?\s*(["']?)(\w+)\2(.*)\n[\s\S]*?\n\s*\3[ \t]*$/gm, (all, before: string, _q, _tag, after: string) => (/\b(sh|bash|zsh|cmd|powershell|pwsh)\b/i.test(before) ? all : `${before} ${after}`));
  const { parts, background } = split(text);
  if (background) return tr('Pas de programme laissé en arrière-plan : lance-le, attends-le, puis termine.');
  for (const part of parts) {
    const problem = part.trim() ? segmentProblem(part, limits, depth) : null;
    if (problem) return problem;
  }
  return null;
}

export function verdict(call: { tool_name?: unknown; tool_input?: unknown }, limits: Limits): string | null {
  const input = (call.tool_input ?? {}) as Record<string, unknown>;
  if (!TOOLS.includes(String(call.tool_name))) return tr`L’outil « ${String(call.tool_name)} » n’est pas permis ici.`;
  if (call.tool_name === 'Bash') {
    if (input.run_in_background === true) return tr('Pas de programme laissé en arrière-plan : lance-le, attends-le, puis termine.');
    return problemWith(String(input.command ?? ''), limits);
  }
  // A search pattern can hold a path too, and several at once: {a,../b}.
  if (call.tool_name === 'Glob') {
    const from = path.resolve(limits.cwd, typeof input.path === 'string' ? input.path : '.');
    const pattern = String(input.pattern ?? '');
    for (const [i, piece] of pattern.split(/[{},]/).entries()) {
      const whole = path.isAbsolute(piece) && (i === 0 || /^[A-Za-z]:/.test(piece)) ? piece : path.join(from, piece);
      // Up to its first wildcard, it is a real folder.
      if (outside(whole, limits.cwd) || outside(real(whole.split(/[*?[]/)[0]!), real(limits.cwd))) return tr`« ${pattern} » est hors de la copie de travail.`;
    }
  }
  const file = input.file_path ?? input.path ?? input.notebook_path;
  if (typeof file === 'string') {
    const whole = path.isAbsolute(file) ? file : path.join(limits.cwd, file);
    // Also through a link: the text of a path does not say where it leads.
    const leaves = outside(whole, limits.cwd) ?? outside(real(whole), real(limits.cwd));
    if (leaves) return tr`« ${leaves} » est hors de la copie de travail.`;
    if (call.tool_name !== 'Read' && /(^|[\\/])\.git([\\/]|$)/.test(file)) return tr('Le dossier .git est géré par Atlas.');
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let text = '';
  if (process.argv[4]) setLanguage(process.argv[4] as Language);
  try {
    for await (const chunk of process.stdin) text += chunk;
    const call = JSON.parse(text);
    const reason = verdict(call, { cwd: process.argv[2]!, ports: (process.argv[3] ?? '').split(',').filter(Boolean) });
    if (reason) {
      process.stderr.write(tr`Refusé par Atlas : ${reason}`);
      process.exitCode = 2;
    } else if (call.tool_name === 'Bash') {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'Atlas' } }));
    }
  } catch {
    process.stderr.write(tr('Refusé par Atlas : contrôle impossible.'));
    process.exitCode = 2;
  }
}
