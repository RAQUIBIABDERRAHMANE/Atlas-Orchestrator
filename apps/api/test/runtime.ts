import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Execution, ExecutionEvent, ReviewState, Task, TaskTransition, Workspace } from '@atlas/shared';
import { expect } from 'vitest';
import { type startApp, tempDir } from './helpers.js';

type App = Awaited<ReturnType<typeof startApp>>;
export const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function repository() {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(dir, 'README.md'), '# Démo\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'init');
  return dir;
}

/** A project with a real Git repository and helpers to run its tasks. */
export async function setup(app: App, extra: object = {}, repo = repository()) {
  const { id } = (await app.call('POST', '/api/projects', { name: 'Démo', repositoryPath: repo })).body;
  if (Object.keys(extra).length) expect((await app.call('PATCH', `/api/projects/${id}`, { version: 1, ...extra })).status).toBe(200);
  const task = async (t: { id: string }): Promise<Task> => (await app.call('GET', `/api/tasks/${t.id}`)).body.task;
  const history = async (t: { id: string }): Promise<TaskTransition[]> => (await app.call('GET', `/api/tasks/${t.id}`)).body.transitions;
  const add = async (title: string, input: object = {}): Promise<Task> => {
    const t = (await app.call('POST', `/api/projects/${id}/tasks`, { title, agent: 'claude', acceptanceCriteria: ['ok'], ...input })).body as Task;
    expect((await app.call('POST', `/api/projects/${id}/plan/approve`, { tasks: [{ id: t.id, version: t.version }] })).status).toBe(200);
    return task(t);
  };
  const launch = async (t: { id: string }, options: object = {}) => app.call('POST', `/api/tasks/${t.id}/launch`, { version: (await task(t)).version, model: 'sonnet', effort: 'low', timeoutMinutes: 5, ...options });
  const start = async (t: { id: string }, options: object = {}): Promise<Execution> => {
    const r = await launch(t, options);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };
  const ended = (e: { id: string }): Promise<Execution> => app.until(`/api/executions/${e.id}`, (x) => x.endedAt !== null);
  const run = async (t: { id: string }, options: object = {}) => ended(await start(t, options));
  const status = (e: { id: string }, s: string): Promise<Execution> => app.until(`/api/executions/${e.id}`, (x) => x.status === s);
  const events = async (e: { id: string }, query = ''): Promise<ExecutionEvent[]> => (await app.call('GET', `/api/executions/${e.id}/events?${query}`)).body.events;
  const move = async (t: { id: string }, to: string, more: object = {}) => app.call('POST', `/api/tasks/${t.id}/move`, { version: (await task(t)).version, to, ...more });
  const review = async (t: { id: string }): Promise<ReviewState> => (await app.call('GET', `/api/tasks/${t.id}/review`)).body;
  /** Decides on what is there now; every criterion is met unless `more` says otherwise. */
  const decide = async (t: { id: string }, result: string, more: object = {}) => {
    const s = await review(t);
    return app.call('POST', `/api/tasks/${t.id}/review`, { version: s.task.version, commit: s.commit, result, criteria: s.task.acceptanceCriteria.map(() => ({ verdict: 'met' })), ...more });
  };
  const approve = (t: { id: string }, more: object = {}) => decide(t, 'Approved', more);
  /** Runs the project's checks on the current work and waits for the end. */
  const verify = async (t: { id: string }): Promise<ReviewState> => {
    const r = await app.call('POST', `/api/tasks/${t.id}/checks`, { commit: (await review(t)).commit });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return app.until(`/api/tasks/${t.id}/review`, (s) => !s.checking);
  };
  const workspaces = async (): Promise<Workspace[]> => (await app.call('GET', `/api/workspaces?projectId=${id}`)).body;
  return { id, repo, task, history, add, launch, start, ended, run, status, events, move, workspaces, review, decide, approve, verify };
}
