import { expect, test } from 'vitest';
import { Alerts } from '../app/alerts.js';

const item = (more) => ({ kind: 'review', projectId: 'p', projectName: 'Démo', taskId: 'a', taskNumber: 1, executionId: null, title: 'Accueil', reason: 'Prête.', since: '1', path: '/x', ...more });

test('only what is new gives an alert', () => {
  const alerts = new Alerts();
  expect(alerts.look([item()], [], 0)).toEqual([]); // already there when Atlas opened
  expect(alerts.look([item({ since: '2' })], [], 1000)).toEqual([]);
  expect(alerts.look([item(), item({ kind: 'blocked', taskId: 'b', taskNumber: 2 })], [], 2000)).toEqual([{ title: 'T-2 est bloquée', body: 'Démo · Accueil\nPrête.', path: '/x' }]);
});

test('something that goes and comes back at once is told once, and again much later', () => {
  const alerts = new Alerts();
  alerts.look([], [], 0);
  expect(alerts.look([item()], [], 1000)).toHaveLength(1);
  alerts.look([], [], 2000);
  expect(alerts.look([item()], [], 5000)).toEqual([]);
  alerts.look([], [], 6000);
  expect(alerts.look([item()], [], 200_000)).toHaveLength(1);
});

test('each command is a new question, and what does not hurry stays silent', () => {
  const alerts = new Alerts();
  alerts.look([], [], 0);
  const command = (since) => item({ kind: 'command', executionId: 'e', since });
  expect(alerts.look([command('1')], [], 1)).toHaveLength(1);
  expect(alerts.look([command('2')], [], 2)).toHaveLength(1);
  expect(alerts.look([command('2'), item({ kind: 'prerequisite' }), item({ kind: 'idle' })], [], 3)).toEqual([]);
});

test('many at once make one alert', () => {
  const alerts = new Alerts();
  alerts.look([], [], 0);
  const found = alerts.look([1, 2, 3, 4].map((n) => item({ taskId: String(n), taskNumber: n })), [], 1);
  expect(found).toHaveLength(1);
  expect(found[0]).toMatchObject({ title: '4 choses t’attendent dans Atlas', path: '/' });
});

test('a quick correction that ends within two minutes is told', () => {
  const alerts = new Alerts();
  alerts.look([], [], 0);
  expect(alerts.look([item()], [], 1000)).toHaveLength(1);
  alerts.look([], ['a'], 5000); // sent back, and an agent works on it
  expect(alerts.look([item()], [], 40_000)).toHaveLength(1);
});
