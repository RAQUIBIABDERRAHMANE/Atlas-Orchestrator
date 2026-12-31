import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Injectable, type OnApplicationShutdown } from '@nestjs/common';

/** Copied into the build, so a running Atlas never applies a migration that is still being written. */
export const MIGRATIONS = path.join(import.meta.dirname, 'migrations');

/** Waits until the disk has everything. */
export function flush(file: string) {
  const written = openSync(file, 'r+');
  try {
    fsyncSync(written);
  } finally {
    closeSync(written);
  }
}

/** A whole copy of the data in one file. It gets its name only once it is complete: a copy cut by a crash never passes for a good one. */
export function saveCopy(sql: DatabaseSync, file: string) {
  const part = `${file}.part`;
  rmSync(part, { force: true });
  try {
    sql.prepare('VACUUM INTO ?').run(part);
    const copy = new DatabaseSync(part, { readOnly: true });
    try {
      if (copy.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error(`The copy ${file} is not readable.`);
    } finally {
      copy.close();
    }
    flush(part);
    renameSync(part, file);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}

@Injectable()
export class Database implements OnApplicationShutdown {
  readonly sql: DatabaseSync;

  /** `keepCopy`: off for a file that is itself a copy. */
  constructor(file: string, migrationsDir = MIGRATIONS, keepCopy = true) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.sql = new DatabaseSync(file);
    try {
      this.sql.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
      if (keepCopy) this.backup(file, migrationsDir);
      // Off while migrating, so a table can be rebuilt; the result is checked before it is kept.
      this.sql.exec('PRAGMA foreign_keys = OFF');
      this.migrate(migrationsDir);
      this.sql.exec('PRAGMA foreign_keys = ON');
    } catch (error) {
      this.sql.close();
      throw error;
    }
  }

  /** Runs `work` atomically. `work` must be synchronous. */
  transaction<T>(work: () => T): T {
    this.sql.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.sql.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.sql.isTransaction) this.sql.exec('ROLLBACK');
      throw error;
    }
  }

  onApplicationShutdown() {
    if (this.sql.isOpen) this.sql.close();
  }

  /** Keeps a copy of existing data before the schema changes. */
  private backup(file: string, dir: string) {
    if (file === ':memory:' || !this.sql.prepare("SELECT 1 FROM sqlite_master WHERE name = 'schema_migrations'").get()) return;
    const applied = new Set(this.sql.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
    const next = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().find((f) => !applied.has(f));
    if (!applied.size || !next) return;
    const copy = `${file}.before-${path.basename(next, '.sql')}`;
    if (!existsSync(copy)) this.saveTo(copy);
  }

  saveTo(file: string) {
    saveCopy(this.sql, file);
  }

  private migrate(dir: string) {
    this.sql.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    this.transaction(() => {
      const applied = new Map(this.sql.prepare('SELECT name, checksum FROM schema_migrations').all().map((r) => [r.name as string, r.checksum as string]));
      for (const name of applied.keys()) {
        if (!files.includes(name)) throw new Error(`These data come from a newer or different version of Atlas (step ${name} is unknown here). Nothing was changed. Start the version that made them, or give this one its own data with ATLAS_DB_PATH.`);
      }
      for (const name of files) {
        // Line endings must not change the checksum: Git may convert them.
        const source = readFileSync(path.join(dir, name), 'utf8').replaceAll('\r\n', '\n');
        const checksum = createHash('sha256').update(source).digest('hex');
        const known = applied.get(name);
        if (known === checksum) continue;
        if (known) throw new Error(`Migration ${name} was edited after it was applied. Restore it and add a new migration instead.`);
        this.sql.exec(source);
        const broken = this.sql.prepare('PRAGMA foreign_key_check').get();
        if (broken) throw new Error(`Migration ${name} leaves broken references in ${broken.table}.`);
        this.sql.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(name, checksum, new Date().toISOString());
      }
    });
  }
}
