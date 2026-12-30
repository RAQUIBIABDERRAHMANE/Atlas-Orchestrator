// First: other modules prepare their date formats when they load.
import './clock.js';
import path from 'node:path';
import { createApp, start } from './app.js';

const port = Number(process.env.ATLAS_API_PORT ?? 4610);
const webPort = Number(process.env.ATLAS_WEB_PORT ?? 4600);
const databaseFile = process.env.ATLAS_DB_PATH ?? path.resolve(import.meta.dirname, '../../../data/atlas.sqlite');

async function open() {
  const app = await createApp({ databaseFile, allowedPorts: [port, webPort], restart });
  await app.listen(port, '127.0.0.1');
  await start(app);
  return app;
}
/** After the owner chose a copy of the data: it is put in place while nothing is open. */
function restart() {
  current = current.then(async (app) => {
    await app.close();
    return open();
  });
  current.catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
let current = open();
await current;
console.log(`Atlas API: http://127.0.0.1:${port} (database: ${databaseFile})`);
