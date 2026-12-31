import type { Integration, Task } from '@atlas/shared';
import { expect } from 'vitest';
import { Integrations } from '../src/integrations.js';
import type { App } from './conflicts.js';
import { tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

/** What the owner sees and presses. */
export function hands(app: App, id: string) {
  const url = `/api/projects/${id}/integration`;
  const see = async (): Promise<Integration> => (await app.call('GET', url)).body;
  const press = async (what: 'merge' | 'pull', seen?: Integration) => {
    const { base, seal } = seen ?? (await see());
    return app.call('POST', `${url}/${what}`, { base, seal });
  };
  const undo = async () => app.call('POST', `${url}/undo`, { id: (await see()).undo!.id });
  return { see, press, undo };
}
/** Tasks whose work was accepted, in a project that the owner leads. */
export async function accepted(app: App, titles: string[], extra: object = {}) {
  const p = await setup(app, extra);
  const tasks: Task[] = [];
  for (const title of titles) tasks.push(await p.add(title));
  for (const t of tasks) {
    expect((await p.run(t)).status).toBe('Completed');
    if ('checks' in extra) await p.verify(t);
    const r = await p.approve(t, { overrideReason: 'vu' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  return { ...p, ...hands(app, p.id), tasks, tip: (ref = 'main') => git(p.repo, 'rev-parse', ref) };
}
/** A folder in the place of GitHub. */
export function hub(app: App, repo: string) {
  const bare = tempDir();
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  app.app.get(Integrations).onGitHub = () => 'moi/demo';
  return bare;
}
export const numbers = (s: Integration) => s.tasks.map((t) => t.number);
