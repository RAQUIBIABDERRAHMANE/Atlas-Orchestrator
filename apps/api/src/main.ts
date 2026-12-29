import path from 'node:path';
import { createApp, start } from './app.js';

const port = Number(process.env.ATLAS_API_PORT ?? 4610);
const webPort = Number(process.env.ATLAS_WEB_PORT ?? 4600);
const databaseFile = process.env.ATLAS_DB_PATH ?? path.resolve(import.meta.dirname, '../../../data/atlas.sqlite');

const app = await createApp({ databaseFile, allowedPorts: [port, webPort] });
await app.listen(port, '127.0.0.1');
await start(app);
console.log(`Atlas API: http://127.0.0.1:${port} (database: ${databaseFile})`);
