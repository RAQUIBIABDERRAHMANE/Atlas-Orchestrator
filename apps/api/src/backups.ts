import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConflictException, Controller, Get, HttpCode, Inject, Injectable, Logger, NotFoundException, type OnModuleDestroy, Param, Post } from '@nestjs/common';
import { type Backup, type BackupState, tr } from '@atlas/shared';
import { Audit } from './audit.js';
import { Database, flush, MIGRATIONS, saveCopy } from './database.js';

export const DATABASE_FILE = Symbol('DATABASE_FILE');
/** Closes Atlas and opens it again in the same process. */
export const RESTART = Symbol('RESTART');

const DAYS_KEPT = 7;
const HOUR = 3_600_000;
const pad = (n: number) => String(n).padStart(2, '0');
/** In the PC's own time: the owner reads these names. */
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = (d = new Date()) => `${today(d)}-${pad(d.getHours())}h${pad(d.getMinutes())}m${pad(d.getSeconds())}`;
const AUTO = /^atlas-auto-\d{4}-\d\d-\d\d\.sqlite$/;

export const backupsFolder = (file: string) => path.join(path.dirname(file), 'backups');
const waitingFor = (file: string) => `${file}.restore`;
/** A name that is free: two copies can be asked for in the same second. */
function free(folder: string, name: string) {
  let n = 1;
  const of = () => path.join(folder, `${name}${n > 1 ? `-${n}` : ''}.sqlite`);
  while (existsSync(of())) n++;
  return of();
}
const removeAll = (file: string) => ['', '-wal', '-shm', '-journal'].forEach((s) => rmSync(file + s, { force: true }));

/** Why this copy cannot be used by this Atlas; null when it can. */
function problemWith(sql: DatabaseSync): string | null {
  if (sql.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') return tr('Cette sauvegarde est abîmée. Choisis-en une autre.');
  if (!sql.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()) return tr('Ce fichier n’est pas une sauvegarde d’Atlas.');
  const known = new Map(readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).map((f) => [f, createHash('sha256').update(readFileSync(path.join(MIGRATIONS, f), 'utf8').replaceAll('\r\n', '\n')).digest('hex')]));
  const applied = sql.prepare('SELECT name, checksum FROM schema_migrations').all();
  if (!applied.length) return tr('Ce fichier n’est pas une sauvegarde d’Atlas.');
  if (applied.some((m) => known.get(m.name as string) !== m.checksum)) return tr('Cette sauvegarde vient d’une version d’Atlas plus récente ou modifiée. Celle-ci ne peut pas la lire.');
  if (sql.prepare('PRAGMA foreign_key_check').get()) return tr('Cette sauvegarde est incomplète. Choisis-en une autre.');
  return null;
}

/**
 * Makes `source` ready to replace the data, without touching them: checked, brought up to date, and paused, since agents
 * must not go on by themselves from an older state. It counts only once it has its final name.
 */
function prepare(source: string, file: string, label: string) {
  const part = `${file}.restore.part`;
  removeAll(part);
  try {
    let from: DatabaseSync | undefined;
    try {
      from = new DatabaseSync(source, { readOnly: true });
      const problem = problemWith(from);
      if (problem) throw new ConflictException(problem);
      saveCopy(from, part);
    } catch (error) {
      throw error instanceof ConflictException ? error : new ConflictException(tr('Ce fichier n’est pas une sauvegarde lisible.'));
    } finally {
      from?.close();
    }
    const db = new Database(part, MIGRATIONS, false);
    try {
      const now = new Date().toISOString();
      db.transaction(() => {
        db.sql.prepare("INSERT INTO pauses (scope, reason, at) VALUES ('global', ?, ?) ON CONFLICT (scope) DO UPDATE SET reason = excluded.reason, at = excluded.at").run(tr('Données restaurées. Vérifie tes projets, puis reprends.'), now);
        db.sql.prepare("INSERT INTO audit_events (at, actor, action, object_type, object_id, object_label, \"after\") VALUES (?, 'owner', 'data.restored', 'data', ?, 'Données d’Atlas', ?)").run(now, label, JSON.stringify({ file: label }));
      });
      db.sql.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE;');
    } finally {
      db.sql.close();
    }
    flush(part);
    renameSync(part, waitingFor(file));
  } catch (error) {
    removeAll(part);
    throw error;
  }
}

/** Before the data are opened: puts a prepared copy in their place, and keeps what was there. After a crash here, the next start does it again. */
export function applyRestore(file: string) {
  if (file === ':memory:' || !existsSync(waitingFor(file))) return;
  if (existsSync(file)) {
    mkdirSync(backupsFolder(file), { recursive: true });
    const kept = free(backupsFolder(file), `atlas-avant-restauration-${stamp()}`);
    // As they are first: when SQLite cannot read the data, opening them already changes what is on the disk.
    const raw = `${kept}.illisible`;
    for (const s of ['', '-wal']) if (existsSync(file + s)) copyFileSync(file + s, raw + s);
    let now: DatabaseSync | undefined;
    try {
      now = new DatabaseSync(file);
      saveCopy(now, kept);
      removeAll(raw);
    } catch {
      // Not readable, perhaps why the owner restores: the raw files stay.
    } finally {
      now?.close();
    }
  }
  // These belong to the old data: with the new ones, they would destroy them. Windows refuses while another Atlas uses them.
  for (const s of ['-wal', '-shm']) rmSync(file + s, { force: true });
  renameSync(waitingFor(file), file);
}

/** Whole copies of Atlas's data, on this PC only: one a day while Atlas is open, and whenever the owner asks. */
@Injectable()
export class Backups implements OnModuleDestroy {
  private readonly logger = new Logger('Backups');
  private readonly startedAt = new Date().toISOString();
  private timer: NodeJS.Timeout | undefined;
  private problem: string | null = null;
  private restoring = false;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(DATABASE_FILE) private readonly file: string,
    @Inject(RESTART) private readonly restart: () => void,
  ) {}

  start() {
    this.daily();
    this.timer = setInterval(() => this.daily(), HOUR).unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private get folder() {
    return backupsFolder(this.file);
  }

  daily() {
    if (this.file === ':memory:' || !this.db.sql.isOpen) return;
    try {
      const file = path.join(this.folder, `atlas-auto-${today()}.sqlite`);
      if (!existsSync(file)) {
        mkdirSync(this.folder, { recursive: true });
        this.db.saveTo(file);
      }
      // Only the daily ones, and only once today's is there.
      for (const old of readdirSync(this.folder).filter((f) => AUTO.test(f)).toSorted().slice(0, -DAYS_KEPT)) rmSync(path.join(this.folder, old), { force: true });
      this.problem = null;
    } catch (error) {
      this.logger.error(error);
      this.problem = tr('La sauvegarde du jour n’a pas pu être faite. Vérifie la place libre sur le disque. Atlas réessaie dans une heure.');
    }
  }

  state(): BackupState {
    return { folder: this.file === ':memory:' ? null : this.folder, backups: this.list().map(({ path: _, ...b }) => b), problem: this.problem, startedAt: this.startedAt };
  }

  private list(): (Backup & { path: string })[] {
    if (this.file === ':memory:') return [];
    const found = (folder: string, keep: (name: string) => boolean) => (statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(folder) : []).filter(keep).map((name) => ({ name, path: path.join(folder, name) }));
    // Also the copies made before an update of Atlas, next to the data.
    return [...found(this.folder, (n) => n.endsWith('.sqlite')), ...found(path.dirname(this.file), (n) => n.startsWith(`${path.basename(this.file)}.before-`) && !n.endsWith('.part'))]
      .flatMap((f) => {
        const s = statSync(f.path, { throwIfNoEntry: false });
        const kind = AUTO.test(f.name) ? 'auto' : f.name.startsWith('atlas-manuelle-') ? 'manual' : f.name.startsWith('atlas-avant-restauration-') ? 'before-restore' : f.name.includes('.before-') ? 'update' : 'other';
        return s?.isFile() ? [{ ...f, kind, createdAt: s.mtime.toISOString(), bytes: s.size } as const] : [];
      })
      .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  create(): BackupState {
    if (this.file === ':memory:') throw new ConflictException(tr('Ces données ne sont pas dans un fichier.'));
    const file = free(this.folder, `atlas-manuelle-${stamp()}`);
    try {
      mkdirSync(this.folder, { recursive: true });
      this.db.saveTo(file);
    } catch (error) {
      this.logger.error(error);
      throw new ConflictException(tr('La sauvegarde n’a pas pu être faite. Vérifie la place libre sur le disque.'));
    }
    this.audit.record({ action: 'data.saved', objectType: 'data', objectId: path.basename(file), objectLabel: tr('Données d’Atlas'), projectId: null, before: null, after: { file: path.basename(file) } }, new Date().toISOString());
    return this.state();
  }

  restore(name: string): BackupState {
    if (this.restoring) throw new ConflictException(tr('Une restauration est déjà en cours.'));
    // Only what the list shows: a name can never lead to another folder.
    const source = this.list().find((b) => b.name === name);
    if (!source) throw new NotFoundException(tr('Cette sauvegarde n’existe plus. Recharge la page.'));
    const busy = this.db.sql
      .prepare("SELECT (SELECT count(*) FROM executions WHERE status IN ('Starting', 'Running')) + (SELECT count(*) FROM check_runs WHERE status = 'Running') + (SELECT count(*) FROM runs WHERE status = 'Running') AS n")
      .get()!.n as number;
    if (busy) throw new ConflictException(tr('Un agent, une vérification ou une réponse d’Atlas est en cours. Attends la fin ou arrête-les, puis restaure.'));
    prepare(source.path, this.file, name);
    this.restoring = true;
    // Once the answer has left.
    setTimeout(() => this.restart(), 200);
    return this.state();
  }
}

@Controller('api/backups')
export class BackupsController {
  constructor(@Inject(Backups) private readonly backups: Backups) {}
  @Get()
  get() {
    return this.backups.state();
  }
  @Post()
  create() {
    return this.backups.create();
  }
  @Post(':name/restore')
  @HttpCode(200)
  restore(@Param('name') name: string) {
    return this.backups.restore(name);
  }
}
