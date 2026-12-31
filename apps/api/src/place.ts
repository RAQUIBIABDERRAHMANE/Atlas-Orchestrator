import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { saveCopy } from './database.js';

const own = () => path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), '.local/share'), 'Atlas');
/** One place for the data, whatever starts Atlas: a terminal, the desktop application, or a new copy of the program. */
export const defaultDatabase = () => path.join(own(), 'data', 'atlas.sqlite');

/**
 * Copies the data of an older Atlas, which kept them beside its program, to their place. Only once: data already there
 * are never replaced, and the old ones stay where they are. Returns false when there was nothing to do.
 */
export function moveIn(oldFolder: string, file: string): boolean {
  const old = path.join(oldFolder, 'atlas.sqlite');
  if (existsSync(file) || !existsSync(old) || path.resolve(old) === path.resolve(file)) return false;
  const folder = path.dirname(file);
  mkdirSync(folder, { recursive: true });
  const open = new Set(['', '-wal', '-shm', '-journal'].map((s) => path.resolve(old + s)));
  cpSync(oldFolder, folder, { recursive: true, filter: (from) => !open.has(path.resolve(from)) });
  // Last, whole and checked: once it has its name, the move is done.
  // Read only: closing it otherwise could still write what an abrupt stop left in the -wal file.
  const sql = new DatabaseSync(old, { readOnly: true });
  try {
    saveCopy(sql, file);
  } finally {
    sql.close();
  }
  return true;
}

/** Another Atlas may be running with the data that would be copied. */
export const free = (port: number) =>
  new Promise<boolean>((resolve) => {
    const probe = createServer().once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
