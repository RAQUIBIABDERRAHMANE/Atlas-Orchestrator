import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { AutopilotState, Execution, Message, Task } from '@atlas/shared';
import { expect } from 'vitest';
import type { startApp } from './helpers.js';
import { git, setup } from './runtime.js';

export const PASS = { checks: [{ name: 'Tests', command: 'exit 0' }] };
export type App = Awaited<ReturnType<typeof startApp>>;

/** An approved plan. Its tasks write the same file when their title says COMMUN. */
export async function plan(app: App, extra: object, tasks: { title: string; after?: number[]; description?: string }[], auto = true) {
  const p = await setup(app, extra);
  const ids: Task[] = [];
  for (const { title, after = [], description = '' } of tasks) ids.push((await app.call('POST', `/api/projects/${p.id}/tasks`, { title, description, agent: 'claude', acceptanceCriteria: ['ok'], dependsOn: after.map((i) => ids[i]!.id) })).body);
  const start = async () => expect((await app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: ids.map(({ id, version }) => ({ id, version })), start: auto })).status).toBe(200);
  return { ...p, ...at(app, p.id, p.repo), ids, start };
}
/** What can be seen of a project from one Atlas, also after a restart. */
export function at(app: App, id: string, repo: string) {
  const state = async (): Promise<AutopilotState> => (await app.call('GET', `/api/projects/${id}/autopilot`)).body;
  const executions = async (t: { id: string }): Promise<Execution[]> => (await app.call('GET', `/api/executions?taskId=${t.id}`)).body.executions;
  const chat = async (): Promise<Message[]> => {
    const [c] = (await app.call('GET', `/api/projects/${id}/conversations`)).body;
    return c ? (await app.call('GET', `/api/conversations/${c.id}`)).body.messages : [];
  };
  const told = async (text: string): Promise<Message> => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      const found = (await chat()).find((m) => m.content.includes(text));
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`Never said « ${text} »: ${JSON.stringify([await chat(), await state()]).slice(0, 3000)}`);
      await new Promise((r) => setTimeout(r, 60));
    }
  };
  const solve = async (t: { id: string }, body: object = {}) => app.call('POST', `/api/tasks/${t.id}/conflict`, { version: (await app.call('GET', `/api/tasks/${t.id}`)).body.task.version, ...body });
  const file = async (name = 'commun.txt') => git(repo, 'show', `${(await state()).branch}:${name}`);
  return { state, executions, chat, told, solve, file };
}
export const lines = (text: string) => text.split('\n').filter(Boolean).length;
/** The later of two tasks that contradict each other: whichever was combined second. */
export const later = async (app: App, p: Awaited<ReturnType<typeof plan>>): Promise<Task> => {
  const s: AutopilotState = await app.until(`/api/projects/${p.id}/autopilot`, (x) => x.conflicts.length > 0);
  return p.ids.find((t) => t.id === s.conflicts[0]!.taskId)!;
};
export const TWO = (word: string) => [{ title: `COMMUN ${word} un` }, { title: `COMMUN ${word} deux` }];
export const clean = (copy: string) => [execFileSync('git', ['status', '--porcelain'], { cwd: copy, encoding: 'utf8' }), existsSync(git(copy, 'rev-parse', '--git-path', 'MERGE_HEAD'))];

