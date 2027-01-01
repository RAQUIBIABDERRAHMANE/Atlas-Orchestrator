import path from 'node:path';
import { createApp, start } from '../src/app.js';
import type { ReleaseSource } from '../src/releases.js';

const fakes = path.resolve(import.meta.dirname, '../../../tools/fakes');

/** Folders of the owner's programs, empty unless a test fills them, and a folder in the place of GitHub. */
export const places = (worktrees: string) => ({ home: path.join(worktrees, 'home'), github: path.join(worktrees, 'github').replaceAll('\\', '/') });

/** The real application, with stand-ins for the programs it drives. */
export async function launch(databaseFile: string, worktrees: string, skillPlaces = places(worktrees), releases: ReleaseSource = { repository: null }) {
  const fake = (name: string) => ({ command: process.execPath, args: [path.join(fakes, name)] });
  const app = await createApp({ databaseFile, allowedPorts: [4600], quiet: true, claude: fake('claude.mjs'), codex: fake('codex.mjs'), worktrees, skillPlaces, releases });
  await app.listen(0, '127.0.0.1');
  await start(app);
  return app;
}
