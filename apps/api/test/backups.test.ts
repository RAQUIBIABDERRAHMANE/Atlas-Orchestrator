import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BackupState } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { applyRestore, Backups } from '../src/backups.js';
import { at, lines, TWO } from './conflicts.js';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

type App = Awaited<ReturnType<typeof startApp>>;
const place = () => path.join(tempDir(), 'atlas.sqlite');
const folder = (file: string) => path.join(path.dirname(file), 'backups');
const state = async (app: App): Promise<BackupState> => (await app.call('GET', '/api/backups')).body;
const save = async (app: App): Promise<string> => {
  const r = await app.call('POST', '/api/backups');
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.backups.find((b: { kind: string }) => b.kind === 'manual').name;
};
const restore = (app: App, name: string) => app.call('POST', `/api/backups/${encodeURIComponent(name)}/restore`);
const project = async (app: App, name: string) => (await app.call('POST', '/api/projects', { name })).body.id as string;
const names = async (app: App) => (await app.call('GET', '/api/projects')).body.map((p: { name: string }) => p.name).toSorted();
const change = (file: string, sql: string) => {
  const db = new DatabaseSync(file);
  db.exec(sql);
  db.close();
};

describe('copies of the data', () => {
  it('makes one a day, keeps seven of them, and never touches the others', async () => {
    const file = place();
    mkdirSync(folder(file));
    const old = Array.from({ length: 9 }, (_, i) => `atlas-auto-2026-01-0${i + 1}.sqlite`);
    for (const name of [...old, 'atlas-manuelle-2026-01-01-10h00m00.sqlite', 'mes notes.txt']) writeFileSync(path.join(folder(file), name), 'x');
    const app = await startApp(file);
    const kept = readdirSync(folder(file));
    expect(kept.filter((f) => f.startsWith('atlas-auto-'))).toHaveLength(7);
    expect(kept.filter((f) => old.slice(0, 3).includes(f))).toEqual([]);
    expect(kept).toEqual(expect.arrayContaining(['atlas-manuelle-2026-01-01-10h00m00.sqlite', 'mes notes.txt', ...old.slice(3)]));
    const [today] = (await state(app)).backups;
    expect(today).toMatchObject({ kind: 'auto' });
    const before = readFileSync(path.join(folder(file), today!.name));
    await project(app, 'Plus tard');
    app.app.get(Backups).daily();
    expect(readFileSync(path.join(folder(file), today!.name)).equals(before)).toBe(true);
    // The PC stays on past midnight.
    vi.setSystemTime(Date.now() + 86_400_000);
    app.app.get(Backups).daily();
    vi.useRealTimers();
    expect(readdirSync(folder(file)).filter((f) => f.startsWith('atlas-auto-'))).toHaveLength(7);
    expect(readdirSync(folder(file)).filter((f) => old.slice(3, 4).includes(f))).toEqual([]);
  });

  it('says when the daily one fails, without stopping Atlas', async () => {
    const file = place();
    writeFileSync(folder(file), 'un fichier à la place du dossier');
    const app = await startApp(file);
    expect((await state(app)).problem).toContain('sauvegarde du jour');
    expect((await app.call('POST', '/api/projects', { name: 'Marche' })).status).toBe(201);
  });
});

describe('going back to a copy', () => {
  it('brings everything back, keeps what was there, and starts paused', async () => {
    const file = place();
    const app = await startApp(file);
    await project(app, 'Avant');
    const name = await save(app);
    await project(app, 'Après');
    const r = await restore(app, name);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await names(app)).toEqual(['Après', 'Avant']); // nothing moves while Atlas uses its data
    await app.close();
    const next = await startApp(file);
    expect(await names(next)).toEqual(['Avant']);
    expect((await next.call('GET', '/api/runtime')).body.globalPause.reason).toContain('Données restaurées');
    expect((await next.call('GET', '/api/audit')).body.events[0]).toMatchObject({ action: 'data.restored', after: { file: name } });
    expect(existsSync(`${file}.restore`)).toBe(false);
    // And back again.
    const kept = (await state(next)).backups.find((b) => b.kind === 'before-restore')!;
    expect((await restore(next, kept.name)).status).toBe(200);
    await next.close();
    expect(await names(await startApp(file))).toEqual(['Après', 'Avant']);
  });

  it('refuses a file that would not work, and changes nothing', async () => {
    const file = place();
    const app = await startApp(file);
    await project(app, 'Là');
    const good = readFileSync(path.join(folder(file), await save(app)));
    const put = (name: string, content: Buffer | string, sql?: string) => {
      writeFileSync(path.join(folder(file), name), content);
      if (sql) change(path.join(folder(file), name), sql);
    };
    put('texte.sqlite', 'bonjour');
    put('vide.sqlite', '');
    put('coupe.sqlite', good.subarray(0, 40_960));
    put('autre.sqlite', '', 'CREATE TABLE a (x)');
    put('plus-recente.sqlite', good, "INSERT INTO schema_migrations VALUES ('0099_futur.sql', 'x', 't')");
    put('modifiee.sqlite', good, "UPDATE schema_migrations SET checksum = 'x' WHERE name LIKE '0004%'");
    put('trouee.sqlite', good, "PRAGMA foreign_keys = OFF; INSERT INTO documents VALUES ('d', 'personne', 'prd', 't')");
    const said = async (name: string) => {
      const r = await restore(app, name);
      expect(existsSync(`${file}.restore`), name).toBe(false);
      return `${r.status} ${r.body.message}`;
    };
    for (const name of ['texte.sqlite', 'coupe.sqlite', 'vide.sqlite', 'autre.sqlite']) expect(await said(name), name).toMatch(/^409 (Ce fichier n’est pas une sauvegarde|Cette sauvegarde est abîmée)/);
    for (const name of ['plus-recente.sqlite', 'modifiee.sqlite']) expect(await said(name), name).toContain('plus récente ou modifiée');
    expect(await said('trouee.sqlite')).toContain('incomplète');
    for (const name of ['../atlas.sqlite', 'inconnue.sqlite']) expect(await said(name), name).toMatch(/^404/);
    expect(readdirSync(path.dirname(file)).filter((f) => f.includes('.restore'))).toEqual([]);
    await app.close();
    expect(await names(await startApp(file))).toEqual(['Là']);
  });

  it('waits for agents to finish', async () => {
    const file = place();
    const app = await startApp(file);
    const p = await setup(app);
    const e = await p.start(await p.add('LENT'));
    await p.status(e, 'Running');
    const name = await save(app);
    expect((await restore(app, name)).body.message).toContain('en cours');
    await app.call('POST', `/api/executions/${e.id}/cancel`);
    await p.ended(e);
    expect((await restore(app, name)).status).toBe(200);
    await app.close();
    // The copy was made while the agent worked: it comes back as interrupted, and starts nothing.
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${e.id}`)).body.status).toBe('Interrupted');
  });

  it('finishes after a crash in the middle, with an unreadable database too', async () => {
    const file = place();
    const app = await startApp(file);
    await project(app, 'Sauvé');
    const name = await save(app);
    expect((await restore(app, name)).status).toBe(200);
    await app.close();
    // Data that cannot be read, with a log that must not be mixed with the restored ones.
    writeFileSync(file, 'abîmé');
    writeFileSync(`${file}-wal`, 'reste');
    applyRestore(file);
    expect(existsSync(`${file}-wal`)).toBe(false);
    expect(readdirSync(folder(file)).filter((f) => f.includes('.illisible'))).toHaveLength(2);
    applyRestore(file); // nothing left to do
    expect(await names(await startApp(file))).toEqual(['Sauvé']);
  });

  it('reads a copy from an older Atlas, with its own update', async () => {
    const file = place();
    const app = await startApp(file);
    await project(app, 'Ancien');
    const name = await save(app);
    // What an update leaves next to the data.
    const update = `${file}.before-0011_attachments`;
    writeFileSync(update, readFileSync(path.join(folder(file), name)));
    const all = readdirSync(path.resolve(import.meta.dirname, '../src/migrations')).toSorted();
    const undone = all.slice(all.findIndex((n) => n.includes('_attachments')));
    // A change added later is undone here too.
    expect(undone.map((n) => n.slice(5))).toEqual(['attachments.sql', 'usage.sql', 'preview.sql']);
    change(update, `DELETE FROM schema_migrations WHERE name >= '${undone[0]}'; ALTER TABLE runs DROP COLUMN usage; ALTER TABLE projects DROP COLUMN preview; ALTER TABLE check_runs DROP COLUMN preview; DROP TABLE task_attachments; DROP TABLE message_attachments; DROP TABLE attachments; DROP TABLE attachment_contents;`);
    utimesSync(update, new Date(), new Date());
    expect((await state(app)).backups.map((b) => b.kind)).toContain('update');
    expect((await restore(app, path.basename(update))).status).toBe(200);
    await app.close();
    const next = await startApp(file);
    expect(await names(next)).toEqual(['Ancien']);
    expect((await next.call('GET', '/api/runtime')).body.globalPause).not.toBeNull();
  });
});

describe('after going back, Git is ahead of the data', () => {
  it('names the later commits of a task before its branch goes back', async () => {
    const file = place();
    const app = await startApp(file);
    const p = await setup(app);
    const t = await p.add('A');
    const first = await p.run(t);
    const copy = first.workspacePath!;
    const name = await save(app);
    // The copy was made in the middle of a conflict, that was then settled with more work.
    change(path.join(folder(file), name), `
      INSERT INTO executions (id, project_id, task_id, workspace_id, attempt, agent, timeout_minutes, definition_checksum, status, created_at) SELECT '11111111-1111-4111-8111-111111111111', project_id, task_id, workspace_id, 2, agent, 5, 'x', 'Running', '2026-01-01' FROM executions;
      INSERT INTO conflicts (execution_id, project_id, task_id, ours, theirs) SELECT id, project_id, task_id, '${first.commits.at(-1)!.hash}', '${git(p.repo, 'rev-parse', 'main')}' FROM executions WHERE attempt = 2;`);
    writeFileSync(path.join(copy, 'apres.txt'), 'plus tard');
    git(copy, 'add', '.');
    git(copy, 'commit', '-qm', 'après');
    const later = git(copy, 'rev-parse', 'HEAD');
    expect((await restore(app, name)).status).toBe(200);
    await app.close();
    await startApp(file);
    expect(git(copy, 'rev-parse', 'HEAD')).toBe(first.commits.at(-1)!.hash);
    expect(git(p.repo, 'rev-parse', `${first.branch}-recent-${later.slice(0, 8)}`)).toBe(later);
  });

  it('keeps every newer branch and commit, and goes on beside them', async () => {
    const file = place();
    const app = await startApp(file);
    const checks = [{ name: 'Tests', command: 'exit 0' }];
    const p = await setup(app, { checks });
    const ids: { id: string; version: number }[] = [];
    for (const { title } of TWO('')) ids.push((await app.call('POST', `/api/projects/${p.id}/tasks`, { title, agent: 'claude', acceptanceCriteria: ['ok'] })).body);
    const early = await save(app); // before anything was built
    expect((await app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: ids.map(({ id, version }) => ({ id, version })), start: true })).status).toBe(200);
    const seen = at(app, p.id, p.repo);
    await app.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.length === 2 && s.work.every((w: { problem: string | null }) => !w.problem));
    expect(lines(await seen.file())).toBe(2);
    await app.until('/api/runtime', (r) => r.busySessions === 0 && r.running === 0);
    const refs = () => git(p.repo, 'for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads').split('\n').toSorted();
    const before = refs();
    await vi.waitFor(async () => expect((await restore(app, early)).status).toBe(200), { timeout: 30_000, interval: 300 });
    await app.close();

    const next = await startApp(file);
    expect(refs()).toEqual(before);
    await next.call('POST', '/api/runtime/pause', { projectId: null, paused: false });
    expect((await next.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: ids.map(({ id, version }) => ({ id, version })), start: true })).status).toBe(200);
    const again = at(next, p.id, p.repo);
    await next.until(`/api/projects/${p.id}/autopilot`, (s) => s.work.length === 2 && s.work.every((w: { problem: string | null }) => !w.problem));
    expect((await again.state()).branch).toBe('atlas/ensemble-2');
    expect(refs()).toEqual(expect.arrayContaining(before)); // still there, and unmoved
  });
});
