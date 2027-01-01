import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { VERSION } from '@atlas/shared';
import { expect, it, onTestFinished } from 'vitest';
import { RELEASE_REPOSITORY } from '../src/release-source.js';
import { isNewer } from '../src/releases.js';
import { client, tempDir } from './helpers.js';
import { launch, places } from './real-app.js';

/** A stand-in for GitHub, and an Atlas that is published there. */
async function published(tag: string, page = `https://github.com/someone/atlas/releases/tag/${tag}`, repository: string | null = 'someone/atlas') {
  const seen: { url?: string; headers: Record<string, unknown> }[] = [];
  const github = createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ tag_name: tag, html_url: page }));
  });
  await new Promise<void>((done) => github.listen(0, '127.0.0.1', done));
  const dir = tempDir();
  const app = await launch(':memory:', dir, places(dir), { repository, url: `http://127.0.0.1:${(github.address() as AddressInfo).port}/latest` });
  onTestFinished(async () => {
    await app.close();
    github.close();
  });
  const { call } = client((app.getHttpServer().address() as AddressInfo).port);
  const choose = async (checkReleases: boolean) => call('PATCH', '/api/settings', { version: (await call('GET', '/api/settings')).body.version, checkReleases });
  return { call, choose, seen, github };
}

it('compares versions as numbers', () => {
  expect(isNewer('0.10.0', '0.9.9')).toBe(true);
  expect(isNewer('v1.0.0', '0.9.9')).toBe(true);
  expect(isNewer('0.1.1', '0.1.1')).toBe(false);
  expect(isNewer('0.1.9', '0.2.0')).toBe(false);
});

it('knows its own version', () => {
  for (const file of ['package.json', 'apps/api/package.json', 'apps/web/package.json', 'packages/shared/package.json', 'desktop/shell/tauri.conf.json'])
    expect(JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')).version, file).toBe(VERSION);
  expect(readFileSync(new URL('../../../desktop/shell/Cargo.toml', import.meta.url), 'utf8')).toContain(`\nversion = "${VERSION}"`);
});

it('asks nothing before the owner says yes, then says what is new', async () => {
  const s = await published('v99.0.0');
  expect((await s.call('GET', '/api/settings')).body.values.checkReleases).toBe(null);
  expect((await s.call('GET', '/api/releases')).body).toMatchObject({ version: VERSION, latest: null, checkedAt: null });
  expect((await s.call('POST', '/api/releases/check')).status).toBe(409);
  expect(s.seen).toEqual([]);
  await s.choose(true);
  expect((await s.call('POST', '/api/releases/check')).body).toMatchObject({ latest: { version: '99.0.0', url: 'https://github.com/someone/atlas/releases/tag/v99.0.0' }, error: null });
  expect(s.seen).toHaveLength(1);
  // Nothing about the owner or this copy.
  expect(Object.keys(s.seen[0]!.headers).sort()).toEqual(['accept', 'accept-encoding', 'accept-language', 'connection', 'host', 'sec-fetch-mode', 'user-agent']);
  expect(s.seen[0]!.headers['user-agent']).toBe('atlas');
  await s.choose(false);
  expect((await s.call('GET', '/api/releases')).body.latest).toBe(null);
  expect((await s.call('POST', '/api/releases/check')).status).toBe(409);
  expect(s.seen).toHaveLength(1);
});

it('says nothing for the same version, an address elsewhere, or no answer', async () => {
  const same = await published(`v${VERSION}`);
  await same.choose(true);
  expect((await same.call('POST', '/api/releases/check')).body).toMatchObject({ latest: null, error: null });
  const elsewhere = await published('v99.0.0', 'https://example.com/atlas.exe');
  await elsewhere.choose(true);
  expect((await elsewhere.call('POST', '/api/releases/check')).body).toMatchObject({ latest: null, checkedAt: null, error: expect.any(String) });
  same.github.closeAllConnections();
  same.github.close();
  expect((await same.call('POST', '/api/releases/check')).body).toMatchObject({ latest: null, error: expect.any(String) });
});

it('never asks for a copy that is published nowhere', async () => {
  const s = await published('v99.0.0', undefined, null);
  await s.choose(true);
  expect((await s.call('GET', '/api/releases')).body).toMatchObject({ repository: null, latest: null });
  expect((await s.call('POST', '/api/releases/check')).status).toBe(409);
  expect(s.seen).toEqual([]);
  expect(RELEASE_REPOSITORY).toBe('RAQUIBIABDERRAHMANE/Atlas-Orchestrator');
});
