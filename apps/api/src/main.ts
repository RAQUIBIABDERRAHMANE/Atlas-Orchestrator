// First: other modules prepare their date formats when they load.
import './clock.js';
import path from 'node:path';
import { createApp, start } from './app.js';
import { defaultDatabase, free, moveIn } from './place.js';

const port = Number(process.env.ATLAS_API_PORT ?? 4610);
const webPort = Number(process.env.ATLAS_WEB_PORT ?? 4600);
const databaseFile = process.env.ATLAS_DB_PATH ?? defaultDatabase();

// Before anything opens the data: a second Atlas on the same ones would do everything twice.
if (!(await free(port))) {
  console.error(`Port ${port} is already in use: Atlas is probably running. Close it first.`);
  process.exit(1);
}
const oldFolder = path.resolve(import.meta.dirname, '../../../data');
if (!process.env.ATLAS_DB_PATH && moveIn(oldFolder, databaseFile)) console.log(`Your data were copied from ${oldFolder} to ${path.dirname(databaseFile)}. The old folder is no longer used.`);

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

// Started by the desktop application: it says when to stop, and Atlas never outlives it.
if (process.env.ATLAS_PARENT) {
  let leaving = false;
  const leave = () => {
    if (leaving) return;
    leaving = true;
    void current.then((app) => app.close()).then(() => process.exit(0), (error: unknown) => {
      console.error(error);
      process.exit(1);
    });
  };
  if (process.send) {
    process.on('message', (message) => message === 'stop' && leave());
    process.on('disconnect', leave);
  } else {
    // A word on its input, or the end of it: the application is gone.
    process.stdin.on('data', leave).on('end', leave).on('error', leave);
  }
}
console.log(`Atlas API: http://127.0.0.1:${port} (database: ${databaseFile})`);
