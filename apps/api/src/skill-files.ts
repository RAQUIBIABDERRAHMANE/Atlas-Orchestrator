import { createHash } from 'node:crypto';
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { type SkillContent, tr } from '@atlas/shared';

export const MAIN = 'SKILL.md';
const MAX_FILES = 500;
const MAX_BYTES = 8_000_000;
/** Never part of a skill: other people's packages, history, and files that often hold keys. */
const SKIP = /^(\.git|node_modules|__pycache__|\.venv|\.ds_store|thumbs\.db|\.env.*)$/i;
const SCRIPT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|exe|dll|com|msi|vbs|py|js|mjs|cjs|ts|mts|rb|pl|php|lua|jar)$/i;

export type Files = Map<string, Buffer>;
export class SkillProblem extends Error {}

/** The few lines of YAML at the top of a SKILL.md: plain, quoted, or folded over several lines. */
export function headerOf(text: string): Record<string, string> {
  const lines = (/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '').split(/\r?\n/);
  const values: Record<string, string> = {};
  let key = '';
  for (const line of lines) {
    const start = /^([\w-]+):\s*(.*)$/.exec(line);
    if (start) {
      key = start[1]!.toLowerCase();
      values[key] = /^[|>][+-]?\d*$/.test(start[2]!.trim()) ? '' : start[2]!.trim();
    } else if (key && /^\s/.test(line) && line.trim()) values[key] = `${values[key]} ${line.trim()}`.trim();
  }
  for (const [k, v] of Object.entries(values)) {
    const quoted = /^(["'])([\s\S]*)\1$/.exec(v);
    if (quoted) values[k] = quoted[1] === '"' ? quoted[2]!.replace(/\\(["\\])/g, '$1') : quoted[2]!.replaceAll("''", "'");
  }
  return values;
}

/** Every file of a skill. The folder itself may be a link, as Claude Code allows; what is inside may not lead elsewhere. */
function walk(root: string): { path: string; full: string; size: number }[] {
  const found: { path: string; full: string; size: number }[] = [];
  let bytes = 0;
  const visit = (folder: string, prefix: string) => {
    for (const name of readdirSync(folder).sort()) {
      if (SKIP.test(name)) continue;
      const full = path.join(folder, name);
      const s = lstatSync(full);
      if (s.isSymbolicLink()) throw new SkillProblem(tr`Elle contient un lien vers un autre endroit (${prefix}${name}).`);
      if (s.isDirectory()) visit(full, `${prefix}${name}/`);
      else if (s.isFile()) {
        bytes += s.size;
        found.push({ path: `${prefix}${name}`, full, size: s.size });
        if (found.length > MAX_FILES) throw new SkillProblem(tr`Elle contient plus de ${MAX_FILES} fichiers.`);
        if (bytes > MAX_BYTES) throw new SkillProblem(tr`Elle dépasse ${MAX_BYTES / 1_000_000} Mo.`);
      }
    }
  };
  visit(realpathSync.native(root), '');
  return found;
}

/** Windows does not tell "skill.md" from "SKILL.md": both are its text, kept under one name. */
export const isMain = (name: string) => name.toUpperCase() === MAIN.toUpperCase();

export function readSkill(root: string): Files {
  return new Map(walk(root).map((f) => [isMain(f.path) ? MAIN : f.path, readFileSync(f.full)]));
}
/** Why a folder cannot be installed, without reading all of it. */
export function problemOf(root: string): string | null {
  try {
    walk(root);
    return null;
  } catch (error) {
    return error instanceof SkillProblem ? error.message : tr('Elle ne peut pas être lue.');
  }
}
/** The header of a SKILL.md; null when there is none here. */
export function peek(root: string): Record<string, string> | null {
  try {
    const name = readdirSync(root).find(isMain);
    if (!name) return null;
    const file = path.join(root, name);
    if (!statSync(file).isFile()) return null;
    const start = Buffer.alloc(16_000);
    const handle = openSync(file, 'r');
    try {
      return headerOf(start.subarray(0, readSync(handle, start)).toString('utf8'));
    } finally {
      closeSync(handle);
    }
  } catch {
    return null;
  }
}

export function contentOf(files: Files, fallback: string): SkillContent {
  const text = files.get(MAIN)?.toString('utf8') ?? '';
  const header = headerOf(text);
  return {
    name: (header.name || fallback).slice(0, 64),
    description: (header.description ?? '').slice(0, 1000),
    files: [...files].map(([p, content]) => ({ path: p, size: content.length })),
    scripts: [...files.keys()].filter((p) => SCRIPT.test(p)),
    asksForRights: 'allowed-tools' in header || 'hooks' in header || /(^|\s)!`[^`]+`/m.test(text),
    text,
  };
}

export function checksumOf(files: Files): string {
  const hash = createHash('sha256');
  for (const [p, content] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${p}\0${content.length}\0`).update(content);
  return hash.digest('hex');
}

const line = (text: string) => JSON.stringify(text.replace(/\s+/g, ' ').trim());
export const write = (name: string, description: string, instructions: string): Files => new Map([[MAIN, Buffer.from(`---\nname: ${line(name)}\ndescription: ${line(description)}\n---\n\n${instructions.trim()}\n`)]]);
export const instructionsOf = (text: string) => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n*/, '');
