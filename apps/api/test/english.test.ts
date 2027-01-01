import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { CLAUDE_MODELS, type CommandRequest, type DeskExtras, type DocumentSummary, type Plan } from '@atlas/shared';
import { FIRST_LANGUAGE, firstLanguage, setLanguage } from '@atlas/shared/i18n';
import { afterEach, expect, it, vi } from 'vitest';
import { ENGLISH } from '../../../packages/shared/src/english.js';
import { Database } from '../src/database.js';
import { redact } from '../src/redact.js';
import { type App, plan } from './conflicts.js';
import { startApp, tempDir } from './helpers.js';
import { accepted } from './integrations.js';
import { git } from './runtime.js';

afterEach(() => {
  vi.restoreAllMocks();
  setLanguage('fr');
});

/** What the stand-ins say, in the place of agents that would answer in English. */
const FAKE = ['claude.mjs', 'codex.mjs'].map((f) => readFileSync(path.resolve(import.meta.dirname, '../../../tools/fakes', f), 'utf8')).join('\n');
/** The notes of the models are kept in French, and translated by the page that shows them. */
const NOTES = CLAUDE_MODELS.map((m) => m.note);
/** The parts of the French texts that say something, without their values. */
const FRENCH = Object.entries(ENGLISH).flatMap(([fr, en]) => fr.split(/\{\d+(?:\|[^{}]*)?\}/).map((t) => t.trim()).filter((t) => t.length > 9 && / /.test(t) && !en.includes(t) && !FAKE.includes(t) && !NOTES.includes(t)));
const french = (text: string) => FRENCH.filter((t) => text.includes(t));
/** Everything that is written down, but what agents are told: their orders are in French, whatever the owner speaks. */
function written(app: App) {
  const { sql } = app.app.get(Database);
  const left: string[] = [];
  let texts = 0;
  for (const { name } of sql.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND sql NOT LIKE '%VIRTUAL%' AND name NOT LIKE '%fts%'").all() as { name: string }[])
    for (const row of sql.prepare(`SELECT * FROM "${name}"`).all())
      for (const [column, value] of Object.entries(row)) {
        if (typeof value !== 'string' || column === 'prompt') continue;
        texts++;
        for (const t of french(value)) left.push(`${name}.${column}: ${t}`);
      }
  return { left: [...new Set(left)], texts };
}
const english = async () => {
  const app = await startApp(path.join(tempDir(), 'atlas.sqlite'));
  const { version } = (await app.call('GET', '/api/settings')).body;
  expect((await app.call('PATCH', '/api/settings', { version, language: 'en' })).status).toBe(200);
  return app;
};

it('speaks the language of the PC until the owner chooses', () => {
  vi.stubEnv('ATLAS_LANGUAGE', '');
  const pc = (locale: string) => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ locale } as Intl.ResolvedDateTimeFormatOptions);
    return firstLanguage();
  };
  expect(['fr-FR', 'fr-CA', 'en-US', 'de-DE', 'ar-MA'].map(pc)).toEqual(FIRST_LANGUAGE === 'pc' ? ['fr', 'fr', 'en', 'en', 'en'] : Array(5).fill(FIRST_LANGUAGE));
  vi.stubEnv('ATLAS_LANGUAGE', 'en');
  expect(pc('fr-FR')).toBe('en');
});

it('leads a project from the idea to its work without a word of French', async () => {
  const app = await english();
  const { id } = (await app.call('POST', '/api/projects', { name: 'Recipes' })).body;
  const c = (await app.call('POST', `/api/projects/${id}/conversations`)).body.id;
  const say = async (content: string) => {
    await app.call('POST', `/api/conversations/${c}/messages`, { content });
    return app.until(`/api/conversations/${c}`, (d) => d.run && !['Queued', 'Running'].includes(d.run.status));
  };
  await say('CRASH');
  await say('RECAP');
  const desk = async (): Promise<DeskExtras> => (await app.call('GET', `/api/projects/${id}/desk`)).body;
  const items = ((await app.call('GET', `/api/projects/${id}/items`)).body as { id: number; kind: string; text: string; status: string }[]).filter((i) => i.status === 'proposed' && i.kind !== 'question');
  expect((await app.call('POST', `/api/recaps/${(await desk()).recap!.id}/confirm`, { items: items.map(({ id: i, text }) => ({ id: i, text })) })).status).toBe(200);
  const documents = `/api/projects/${id}/documents`;
  await app.call('POST', `${documents}/batch`, { types: ['prd', 'architecture'] });
  await app.until(documents, (l: DocumentSummary[]) => ['prd', 'architecture'].every((t) => l.find((d) => d.type === t)?.latest));
  await app.until(`/api/projects/${id}/desk`, (d: DeskExtras) => !d.batch);
  for (const type of ['prd', 'architecture']) for (const step of ['submit', 'approve']) expect((await app.call('POST', `${documents}/${type}/versions/1/${step}`)).status).toBe(200);
  const ready: Plan = await app.until(`/api/projects/${id}/plan`, (x) => x.tasks.length);
  expect((await app.call('POST', `/api/projects/${id}/plan/approve`, { tasks: ready.tasks.map(({ id: t, version }) => ({ id: t, version })), start: false, checksRunId: ready.proposedChecks!.runId })).status).toBeLessThan(300);
  const { left, texts } = written(app);
  expect(texts).toBeGreaterThan(100);
  expect(left).toEqual([]);
});

it('runs, checks, joins, refuses, merges and exports in English', async () => {
  const app = await english();
  // Two works in conflict, solved by the agent; then a choice that only the owner can make.
  const solved = await plan(app, { checks: [{ name: 'Tests', command: 'exit 0' }] }, [{ title: 'COMMUN x' }, { title: 'COMMUN y' }]);
  await solved.start();
  await solved.told('the conflict is settled');
  const torn = await plan(app, { checks: [{ name: 'Tests', command: 'exit 0' }] }, [{ title: 'COMMUN CHOIX x' }, { title: 'COMMUN CHOIX y' }]);
  await torn.start();
  await app.until(`/api/projects/${torn.id}/autopilot`, (s) => s.conflicts.length && s.conflicts.some((x: { question?: string | null }) => x.question));
  // A check that fails, and the one retry.
  const failing = await plan(app, { checks: [{ name: 'Tests', command: 'exit 3' }] }, [{ title: 'Page' }]);
  await failing.start();
  await app.until(`/api/executions?taskId=${failing.ids[0]!.id}`, (b) => b.executions.length === 2 && b.executions.every((e: { endedAt: string | null }) => e.endedAt));
  await app.until(`/api/tasks/${failing.ids[0]!.id}/review`, (s) => !s.checking && s.checks[0]?.run?.endedAt);
  // A command to allow, one to refuse, an agent that is stopped, corrections, a refusal.
  const p = await accepted(app, ['First'], { checks: [{ name: 'Tests', command: 'exit 0' }] });
  const asking = await p.add('Screen AUTORISE');
  const run = await p.start(asking);
  for (const allow of [true, false]) {
    const [r] = (await app.until('/api/commands', (l: CommandRequest[]) => l.length > 0)) as CommandRequest[];
    await app.call('POST', `/api/commands/${r!.id}/answer`, allow ? { answer: 'once' } : { answer: 'refuse', note: 'no' });
    await app.until('/api/commands', (l: CommandRequest[]) => l.every((x) => x.id !== r!.id));
  }
  await p.ended(run);
  const slow = await p.add('Work LENT');
  const s = await p.start(slow);
  await p.status(s, 'Running');
  expect((await app.call('POST', `/api/executions/${s.id}/cancel`)).status).toBeLessThan(300);
  await p.ended(s);
  const page = await p.add('Page');
  await p.run(page);
  expect((await p.decide(page, 'Changes Requested', { feedback: 'Add the title.' })).status).toBe(200);
  await p.run(page);
  expect((await p.decide(page, 'Rejected', { feedback: 'Wrong way.' })).status).toBe(200);
  expect((await p.press('merge')).status).toBeLessThan(300);

  for (const url of [`/api/projects/${p.id}/autopilot`, `/api/projects/${failing.id}/autopilot`, `/api/projects/${torn.id}/autopilot`, '/api/attention', '/api/runtime', '/api/agents', '/api/metrics?days=30', `/api/projects/${p.id}/integration`]) {
    const r = await app.call('GET', url);
    expect(r.status, url).toBe(200);
    expect(french(JSON.stringify(r.body)), url).toEqual([]);
  }
  expect(french(git(p.repo, 'log', '--all', '--format=%B') + git(solved.repo, 'log', '--all', '--format=%B'))).toEqual([]);
  const exported = (await app.call('POST', `/api/projects/${p.id}/export`)).body.folder as string;
  for (const f of readdirSync(exported, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.md'))) expect(french(readFileSync(path.join(exported, f), 'utf8')), f).toEqual([]);
  expect(written(app).left).toEqual([]);
  expect(redact('password: abcdefgh')).toBe('password: [hidden]');
}, 300_000);
