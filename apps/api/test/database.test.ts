import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished } from 'vitest';
import { Database } from '../src/database.js';
import { tempDir } from './helpers.js';

function open(...args: ConstructorParameters<typeof Database>) {
  const db = new Database(...args);
  onTestFinished(() => db.onApplicationShutdown());
  return db;
}

it('makes the audit trail append-only in the database itself', () => {
  const { sql } = open(':memory:');
  sql.exec("INSERT INTO audit_events (at, actor, action, object_type, object_id, object_label) VALUES ('t', 'owner', 'a', 'settings', 'x', 'x')");
  expect(() => sql.exec("UPDATE audit_events SET actor = 'other'")).toThrow(/append-only/);
  expect(() => sql.exec('DELETE FROM audit_events')).toThrow(/append-only/);
});

it('rolls back everything when a transaction fails', () => {
  const db = open(':memory:');
  expect(() =>
    db.transaction(() => {
      db.sql.exec(`INSERT INTO settings (id, "values", version, updated_at) VALUES (1, '{}', 1, 't')`);
      throw new Error('boom');
    }),
  ).toThrow('boom');
  expect(db.sql.prepare('SELECT count(*) AS n FROM settings').get()!.n).toBe(0);
});

it('applies each migration once, and refuses edited, failed or unknown ones', () => {
  const dir = tempDir();
  const file = path.join(dir, 'db.sqlite');
  const migration = (name: string, sql: string) => writeFileSync(path.join(dir, name), sql);
  const reopen = () => new Database(file, dir).onApplicationShutdown();

  migration('0001_a.sql', 'CREATE TABLE a (x INTEGER);\n');
  reopen();
  migration('0001_a.sql', 'CREATE TABLE a (x INTEGER);\r\n'); // a Git line-ending conversion is not an edit
  reopen();
  migration('0002_b.sql', 'CREATE TABLE b (x INTEGER); CREATE TABLE a (y INTEGER);');
  expect(reopen).toThrow(/already exists/);
  migration('0002_b.sql', 'CREATE TABLE b (x INTEGER);'); // works because the failed attempt left nothing behind
  reopen();
  migration('0001_a.sql', 'CREATE TABLE a (z INTEGER);');
  expect(reopen).toThrow(/edited/);
  migration('0001_a.sql', 'CREATE TABLE a (x INTEGER);\n');
  expect(() => new Database(file, path.resolve(import.meta.dirname, '../src/migrations'))).toThrow(/newer or different version/);
});

it('copies existing data before a new migration, and only then', () => {
  const dir = tempDir();
  const file = path.join(dir, 'a.sqlite');
  const migrations = path.join(dir, 'm');
  mkdirSync(migrations);
  writeFileSync(path.join(migrations, '0001_a.sql'), 'CREATE TABLE a (x INTEGER); INSERT INTO a VALUES (7);');
  new Database(file, migrations).sql.close();
  new Database(file, migrations).sql.close();
  expect(readdirSync(dir).filter((f) => f.includes('.before-'))).toEqual([]);
  writeFileSync(path.join(migrations, '0002_b.sql'), 'DROP TABLE a;');
  new Database(file, migrations).sql.close();
  const copy = new DatabaseSync(path.join(dir, 'a.sqlite.before-0002_b'));
  expect(copy.prepare('SELECT x FROM a').get()).toEqual({ x: 7 });
  copy.close();
});
