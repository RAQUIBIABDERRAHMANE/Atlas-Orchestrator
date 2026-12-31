// Brings the data of an Atlas installed elsewhere to their usual place. Stop that Atlas first. Run `npm run build` before.
// Usage: node tools/move-data.mjs <its data folder> [the new atlas.sqlite]
import path from 'node:path';
import { defaultDatabase, free, moveIn } from '../apps/api/dist/place.js';

const [from, to = defaultDatabase()] = process.argv.slice(2);
if (!from) throw new Error('Give the old data folder.');
if (!(await free(Number(process.env.ATLAS_API_PORT ?? 4610)))) {
  console.error('Atlas is running. Stop it first: what it writes meanwhile would be lost.');
  process.exit(1);
}
console.log(moveIn(path.resolve(from), path.resolve(to)) ? `Copied to ${path.dirname(path.resolve(to))}. The old folder was not changed.` : `Nothing was copied: there are already data in ${to}, or none in ${from}.`);
