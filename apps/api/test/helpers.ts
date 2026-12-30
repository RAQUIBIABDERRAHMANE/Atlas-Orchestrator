import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';
import { launch } from './real-app.js';

/** Applications still open. They must stop before their folders go: Windows refuses to remove a folder that a Git command is using. */
const running = new Set<() => Promise<void>>();

export function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-test-'));
  onTestFinished(async () => {
    for (const close of running) await close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return dir;
}

export interface Reply {
  status: number;
  // Test assertions check the shape.
  body: any;
}

/** Starts the real application on a free port. Requests claim the web port as Host, like the web server does. */
export async function startApp(databaseFile = ':memory:') {
  const app = await launch(databaseFile, databaseFile === ':memory:' ? tempDir() : path.join(path.dirname(databaseFile), 'worktrees'));
  let open = true;
  const close = async () => {
    running.delete(close);
    if (open) await app.close();
    open = false;
  };
  running.add(close);
  onTestFinished(close);
  return { ...client((app.getHttpServer().address() as AddressInfo).port), close, app };
}

export function client(port: number) {
  // node:http rather than fetch, which refuses to set Host and Origin.
  const call = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, method, path: url, headers: { host: '127.0.0.1:4600', 'content-type': 'application/json', ...headers } }, (res) => {
        let text = '';
        res.setEncoding('utf8').on('data', (d) => (text += d)).on('end', () => resolve({ status: res.statusCode!, body: text ? JSON.parse(text) : null }));
      });
      req.on('error', reject).end(body === undefined ? undefined : JSON.stringify(body));
    });
  /** Repeats a GET until `done` accepts it. */
  const until = async (url: string, done: (body: any) => boolean) => {
    const deadline = Date.now() + 90_000;
    for (;;) {
      const { body } = await call('GET', url);
      if (done(body)) return body;
      if (Date.now() > deadline) throw new Error(`Timed out on ${url}: ${JSON.stringify(body).slice(0, 800)}`);
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  return { call, until };
}
