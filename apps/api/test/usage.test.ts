import type { Usage } from '@atlas/shared';
import { expect, it } from 'vitest';
import { Database } from '../src/database.js';
import { startApp } from './helpers.js';
import { setup } from './runtime.js';

it('adds up what the agents declared, by project, agent and day, and estimates nothing', async () => {
  const app = await startApp();
  const s = await setup(app);
  const usage = async (query = '') => (await app.call('GET', `/api/usage${query}`)).body as Usage;
  expect(await usage()).toMatchObject({ since: null, total: { input: 0, output: 0, sessions: 0, unknown: 0 }, projects: [], agents: [], days: [] });

  // An agent on a task, then Atlas itself in the chat.
  const task = await s.add('Bien faite');
  await s.run(task);
  const other = (await app.call('POST', '/api/projects', { name: 'Autre' })).body.id as string;
  const conversation = (await app.call('POST', `/api/projects/${other}/conversations`)).body.id as string;
  await app.call('POST', `/api/conversations/${conversation}/messages`, { content: 'Bonjour' });
  await app.until(`/api/conversations/${conversation}`, (d) => d.run && !['Queued', 'Running'].includes(d.run.status));

  const all = await usage();
  expect(all.total).toEqual({ input: 1010, cached: 900, output: 70, sessions: 2, unknown: 0 });
  expect(all.projects.map((p) => [p.name, p.input, p.output])).toEqual([['Autre', 1000, 50], [expect.any(String), 10, 20]]);
  expect(all.agents.map((a) => [a.id, a.input])).toEqual([['atlas', 1000], ['claude', 10]]);
  const now = new Date();
  expect(all.days.map((d) => [d.id, d.sessions])).toEqual([[`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, 2]]);
  expect((await usage(`?projectId=${s.id}&days=7`)).total).toMatchObject({ input: 10, sessions: 1 });

  // A call from before this count, and one of a past month.
  const { sql } = app.app.get(Database);
  sql.prepare('UPDATE runs SET usage = NULL').run();
  expect((await usage()).total).toEqual({ input: 10, cached: 0, output: 20, sessions: 2, unknown: 1 });
  sql.prepare("UPDATE runs SET ended_at = '2020-01-15T12:00:00.000Z'").run();
  expect((await usage('?days=30')).total).toMatchObject({ sessions: 1, unknown: 0 });
  expect((await usage()).days.map((d) => d.id).at(-1)).toBe('2020-01-15');

  // An archived project is still counted: what it used was used.
  const project = (await app.call('GET', `/api/projects/${other}`)).body;
  expect((await app.call('POST', `/api/projects/${other}/archive`, { version: project.version })).status).toBeLessThan(300);
  expect((await usage()).projects.find((p) => p.id === other)).toMatchObject({ archived: true, sessions: 1 });
  expect((await app.call('GET', '/api/usage?days=0')).status).toBe(400);
}, 60_000);
