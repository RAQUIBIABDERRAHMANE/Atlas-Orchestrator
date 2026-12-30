import path from 'node:path';
import { createApp, start } from '../src/app.js';

const fakes = path.resolve(import.meta.dirname, '../../../tools/fakes');

/** The real application, with stand-ins for the programs it drives. */
export async function launch(databaseFile: string, worktrees: string) {
  const fake = (name: string) => ({ command: process.execPath, args: [path.join(fakes, name)] });
  const app = await createApp({ databaseFile, allowedPorts: [4600], quiet: true, claude: fake('claude.mjs'), codex: fake('codex.mjs'), worktrees });
  await app.listen(0, '127.0.0.1');
  await start(app);
  return app;
}
