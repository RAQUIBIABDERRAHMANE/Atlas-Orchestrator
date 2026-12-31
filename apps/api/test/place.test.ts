import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { Database } from '../src/database.js';
import { free, moveIn } from '../src/place.js';
import { tempDir } from './helpers.js';

const names = (file: string) => {
  const sql = new DatabaseSync(file, { readOnly: true });
  try {
    return sql.prepare('SELECT name FROM projects ORDER BY name').all().map((r) => r.name);
  } finally {
    sql.close();
  }
};
const add = (db: Database, name: string) => db.sql.prepare("INSERT INTO projects (id, name, description, status, created_at, updated_at) VALUES (?, ?, '', 'Idea', 'x', 'x')").run(name, name);

describe('the place of the data', () => {
  it('copies what an older Atlas left beside its program, once, and changes nothing there', () => {
    const [old, place] = [path.join(tempDir(), 'data'), path.join(tempDir(), 'Atlas/data')];
    const [from, to] = [path.join(old, 'atlas.sqlite'), path.join(place, 'atlas.sqlite')];
    const db = new Database(from);
    add(db, 'Un'); // still in the -wal file: a plain copy would miss it
    mkdirSync(path.join(old, 'backups'));
    writeFileSync(path.join(old, 'backups/atlas-auto-2026-01-01.sqlite'), 'x');
    expect(moveIn(old, to)).toBe(true);
    expect(names(to)).toEqual(['Un']);
    expect(readFileSync(path.join(place, 'backups/atlas-auto-2026-01-01.sqlite'), 'utf8')).toBe('x');
    expect(existsSync(`${to}-wal`)).toBe(false);

    add(db, 'Deux');
    db.sql.close();
    expect(moveIn(old, to)).toBe(false);
    expect([names(to), names(from)]).toEqual([['Un'], ['Deux', 'Un']]);
    expect(moveIn(path.join(old, 'rien'), path.join(place, 'autre.sqlite'))).toBe(false);
  });

  it('takes what an abrupt stop left beside the old data, without writing to them', () => {
    const [live, old, place] = [tempDir(), tempDir(), tempDir()];
    const db = new Database(path.join(live, 'atlas.sqlite'));
    db.sql.exec('PRAGMA wal_autocheckpoint = 0');
    add(db, 'Un');
    for (const s of ['', '-wal']) copyFileSync(path.join(live, `atlas.sqlite${s}`), path.join(old, `atlas.sqlite${s}`));
    db.sql.close();
    const bytes = () => ['', '-wal'].map((s) => createHash('sha256').update(readFileSync(path.join(old, `atlas.sqlite${s}`))).digest('hex'));
    const before = bytes();
    expect(moveIn(old, path.join(place, 'atlas.sqlite'))).toBe(true);
    expect([names(path.join(place, 'atlas.sqlite')), bytes()]).toEqual([['Un'], before]);
  });

  it('leaves no data behind when the old ones cannot be read', () => {
    const [old, place] = [tempDir(), tempDir()];
    writeFileSync(path.join(old, 'atlas.sqlite'), 'pas une base de données, mais assez longue pour y croire un instant'.repeat(20));
    expect(() => moveIn(old, path.join(place, 'atlas.sqlite'))).toThrow();
    expect(existsSync(path.join(place, 'atlas.sqlite'))).toBe(false);
  });

  it('sees that another Atlas is running', async () => {
    const other = createServer();
    const port = await new Promise<number>((r) => other.listen(0, '127.0.0.1', () => r((other.address() as { port: number }).port)));
    expect(await free(port)).toBe(false);
    await new Promise((r) => other.close(r));
    expect(await free(port)).toBe(true);
  });
});
