import { type ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, onTestFinished } from 'vitest';
import type { App } from './conflicts.js';
import { client, tempDir } from './helpers.js';

export const ENV = () => ({ ...process.env, TSX_TSCONFIG_PATH: path.resolve(import.meta.dirname, '../tsconfig.json') });
/** Atlas in its own program. `when` names the exact statement at which it dies; without it, `kill` ends it. */
export async function fragile(file: string, when: { before?: string; after?: string } | null = null, nth = 1) {
  const [moment, statement] = when ? Object.entries(when)[0]! : [];
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, 'crash-atlas.ts'), file, path.join(path.dirname(file), 'worktrees'), ...(moment ? [moment, statement!, String(nth)] : [])], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: ENV() });
  onTestFinished(() => void child.kill('SIGKILL'));
  let text = '';
  const gone = new Promise<void>((r) => child.on('exit', () => r()));
  const port = await new Promise<number>((resolve, reject) => {
    const read = (d: Buffer) => {
      text += d;
      const found = /PORT (\d+)/.exec(text);
      if (found) resolve(Number(found[1]));
    };
    child.stdout!.on('data', read);
    child.stderr!.on('data', read);
    child.on('exit', () => reject(new Error(`Atlas did not start: ${text}`)));
  });
  /** Only Atlas itself: a crash does not stop what it started. */
  const kill = async () => {
    child.kill('SIGKILL');
    await gone;
  };
  return { ...client(port), kill, gone } as unknown as App & { kill(): Promise<void>; gone: Promise<void> };
}
/** What must be true whatever happened. */
export function whole(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT number FROM tasks t WHERE status = 'Done' AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.task_id = t.id AND r.result = 'Approved')").all()).toEqual([]);
  } finally {
    db.close();
  }
}
export const place = () => path.join(tempDir(), 'atlas.sqlite');
