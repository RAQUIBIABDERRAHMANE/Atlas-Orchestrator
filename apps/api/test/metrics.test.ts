import type { Dashboard, Metric, Metrics } from '@atlas/shared';
import { expect, it } from 'vitest';
import { startApp } from './helpers.js';
import { setup } from './runtime.js';

const byKey = (m: Metrics) => Object.fromEntries(m.metrics.map((x) => [x.key, x])) as Record<string, Metric>;

it('measures nothing instead of inventing 0 % when there is no history', async () => {
  const app = await startApp();
  const { id } = (await app.call('POST', '/api/projects', { name: 'Vide' })).body;
  const m = byKey((await app.call('GET', `/api/metrics?projectId=${id}&days=30`)).body);
  for (const key of ['cycle', 'success', 'rework', 'blocked', 'agents', 'stability', 'evidence']) expect(m[key]!.value, key).toBeNull();
  expect(m.throughput!.value).toBe(0);
  expect((await app.call('GET', '/api/metrics?days=0')).status).toBe(400);
  expect((await app.call('GET', `/api/dashboard?projectId=${id}`)).body).toMatchObject({ projects: [{ done: 0, total: 0 }], milestones: [], signals: [] });
});

it('counts exactly what it links to', async () => {
  const app = await startApp();
  const s = await setup(app);
  const milestone = (await app.call('POST', `/api/projects/${s.id}/milestones`, { title: 'V1', targetDate: '2020-01-31' })).body;
  const good = await s.add('Bien faite', { milestoneId: milestone.id });
  const again = await s.add('Reprise', { milestoneId: milestone.id });
  const stuck = await s.add('Coincée', { risk: 'high' });
  const late = await s.add('Changée');
  await s.run(good);
  await s.approve(good);
  await s.run(again);
  await s.decide(again, 'Changes Requested', { feedback: 'Encore' });
  await s.run(again);
  await s.approve(again, { criteria: [{ verdict: 'unverified' }], overrideReason: 'Suffisant' });
  await s.move(stuck, 'Blocked', { reason: 'Accès manquant' });
  await app.call('PATCH', `/api/tasks/${late.id}`, { version: (await s.task(late)).version, title: 'Changée depuis' });
  const m = byKey((await app.call('GET', `/api/metrics?projectId=${s.id}`)).body);

  expect(m.throughput!.value).toBe(2);
  expect(m.cycle!.value).toBeGreaterThan(0);
  expect(m.success).toMatchObject({ value: 100, counted: 3, total: 3 });
  expect(m.rework).toMatchObject({ value: 50, counted: 1, total: 2 });
  expect(m.rework!.groups[0]!.sources[0]).toMatchObject({ kind: 'task', id: again.id, detail: '2 tentatives, 1 revue demandant une reprise' });
  expect(m.evidence).toMatchObject({ value: 50, counted: 1, total: 2 });
  expect(m.blocked!.groups[0]!.sources.map((x) => [x.id, x.detail])).toEqual([[stuck.id, 'encore bloquée']]);
  expect(m.stability!.groups.map((g) => [g.label, g.sources.length])).toEqual([['Contenu modifié', 1]]);
  for (const x of Object.values(m)) {
    if (x.unit === 'percent' && x.value !== null) expect(x.counted, x.key).toBe(x.groups[0]!.sources.length);
    if (x.key === 'blocked' || x.key === 'agents') expect(x.groups.flatMap((g) => g.sources).reduce((n, y) => n + (y.ms ?? 0), 0)).toBe(x.value);
  }

  const d = (await app.call('GET', `/api/dashboard?projectId=${s.id}`)).body as Dashboard;
  expect(d.projects[0]).toMatchObject({ done: 2, total: 4, percent: 50 });
  expect(d.milestones).toMatchObject([{ title: 'V1', done: 2, total: 2, percent: 100 }]);
  expect(d.signals.map((x) => [x.kind, x.source.id])).toEqual([['blocked', stuck.id], ['risk', stuck.id]]);

  // Reopened: no longer finished, and its next acceptance counts once.
  await s.move(good, 'In Progress', { reason: 'Oubli' });
  expect(byKey((await app.call('GET', `/api/metrics?projectId=${s.id}`)).body).throughput!.value).toBe(1);
  const after = (await app.call('GET', `/api/dashboard?projectId=${s.id}`)).body as Dashboard;
  expect(after.signals.map((x) => x.kind)).toEqual(['blocked', 'review', 'late', 'risk']);
}, 60_000);
