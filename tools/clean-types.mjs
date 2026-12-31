// Next.js leaves generated types in each build folder, and TypeScript reads them all. Those of another build may name a page
// that no longer exists, which breaks this build. Each build writes its own again.
import { rmSync } from 'node:fs';
import path from 'node:path';

const web = path.resolve(import.meta.dirname, '../apps/web');
for (const dir of ['.next', '.next-smoke', '.next-desktop', '.next-desktop-test'].flatMap((d) => [`${d}/types`, `${d}/dev/types`])) rmSync(path.join(web, dir), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
