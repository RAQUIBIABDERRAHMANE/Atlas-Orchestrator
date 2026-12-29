import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DeskExtras, DocumentContent, DocumentDetail, DocumentSummary, Plan } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { startApp, tempDir } from './helpers.js';

type App = Awaited<ReturnType<typeof startApp>>;
const ended = (d: any) => d.run && !['Queued', 'Running'].includes(d.run.status);

async function project(app: App) {
  const { id } = (await app.call('POST', '/api/projects', { name: 'Recettes' })).body;
  const conversation = (await app.call('POST', `/api/projects/${id}/conversations`)).body.id as string;
  const say = async (content: string) => {
    expect((await app.call('POST', `/api/conversations/${conversation}/messages`, { content })).status).toBe(201);
    return app.until(`/api/conversations/${conversation}`, ended);
  };
  const documents = `/api/projects/${id}/documents`;
  const desk = async (): Promise<DeskExtras> => (await app.call('GET', `/api/projects/${id}/desk`)).body;
  const items = async () => (await app.call('GET', `/api/projects/${id}/items`)).body as { id: number; kind: string; text: string; status: string }[];
  const confirm = async (recap: number) => app.call('POST', `/api/recaps/${recap}/confirm`, { items: (await items()).filter((i) => i.status === 'proposed' && i.kind !== 'question').map(({ id: i, text }) => ({ id: i, text })) });
  const written = (types: string[]) => app.until(documents, (l: DocumentSummary[]) => types.every((t) => l.find((d) => d.type === t)?.latest));
  const approve = async (type: string, n: number) => {
    for (const step of ['submit', 'approve']) expect((await app.call('POST', `${documents}/${type}/versions/${n}/${step}`)).status).toBe(200);
  };
  const plan = async (): Promise<Plan> => (await app.call('GET', `/api/projects/${id}/plan`)).body;
  /** Through the recap, so that documents may be written. */
  const ready = async () => {
    await say('RECAP');
    expect((await confirm((await desk()).recap!.id)).status).toBe(200);
  };
  return { id, conversation, say, documents, desk, items, confirm, written, approve, plan, ready };
}
function fakeLog() {
  const file = path.join(tempDir(), 'calls.jsonl');
  vi.stubEnv('FAKE_LOG', file);
  return () => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).prompt as string);
}

describe('the recap', () => {
  it('is confirmed as a whole, and replaced when it is corrected', async () => {
    const calls = fakeLog();
    const app = await startApp();
    const p = await project(app);
    await p.say('RECAP un');
    const first = (await p.desk()).recap!;
    expect(first).toMatchObject({ status: 'proposed', documents: ['prd', 'architecture'], content: expect.stringContaining('RECAP un') });
    await p.say('RECAP deux');
    expect(calls().at(-1)).toMatch(/Ce récapitulatif attend la réponse[\s\S]*RECAP un/);
    const second = (await p.desk()).recap!;
    expect((await p.confirm(first.id)).status).toBe(409);
    // One element changed since it was shown: nothing at all is confirmed.
    const { id } = (await p.items())[0]!;
    expect((await app.call('POST', `/api/recaps/${second.id}/confirm`, { items: [{ id, text: 'autre chose' }] })).status).toBe(409);
    expect((await p.desk()).recap!.status).toBe('proposed');
    expect((await p.confirm(second.id)).body.status).toBe('confirmed');
    expect((await p.items()).map((i) => [i.kind, i.status])).toEqual([['decision', 'confirmed'], ['assumption', 'confirmed'], ['question', 'proposed']]);
    expect((await p.confirm(second.id)).status).toBe(409);
    await p.say('Et ensuite ?');
    expect(calls().at(-1)).toMatch(/<recapitulatif_confirme>[\s\S]*RECAP deux[\s\S]*Le récapitulatif est confirmé/);
  });
});

describe('several documents at once', () => {
  it('writes them one after the other, the PRD first, each one from the drafts before it', async () => {
    const calls = fakeLog();
    const app = await startApp();
    const p = await project(app);
    const url = `${p.documents}/batch`;
    expect((await app.call('POST', url, { types: ['prd'] })).status).toBe(409); // nothing confirmed yet
    await p.ready();
    expect((await app.call('POST', url, { types: ['prd', 'prd'] })).status).toBe(400);
    expect((await app.call('POST', url, { types: ['test', 'architecture', 'prd'] })).body.types).toEqual(['prd', 'architecture', 'test']);
    expect((await app.call('POST', url, { types: ['api'] })).status).toBe(409);
    await p.written(['prd', 'architecture', 'test']);
    await app.until(`/api/projects/${p.id}/desk`, (d: DeskExtras) => !d.batch);
    const [prd, architecture, test] = calls().slice(-3) as [string, string, string];
    expect(prd).not.toContain('<documents_en_attente>');
    expect(architecture).toMatch(/<documents_en_attente>\n## PRD v1 \(brouillon\)/);
    expect(test).toMatch(/PRD v1 \(brouillon\)[\s\S]*Architecture v1 \(brouillon\)/);
    // A new PRD makes what was written from the old one out of date.
    const list = async () => (await app.call('GET', p.documents)).body as DocumentSummary[];
    expect((await list()).every((d) => !d.outdated)).toBe(true);
    await app.call('POST', `${p.documents}/prd/versions`, { baseNumber: 1, content: '# PRD\n\nAutre' });
    expect((await list()).filter((d) => d.outdated).map((d) => d.type)).toEqual(['architecture', 'test']);
  });

  it('prepares the plan by itself once all are approved, only once', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.ready();
    await app.call('POST', `${p.documents}/batch`, { types: ['prd', 'architecture'] });
    await p.written(['prd', 'architecture']);
    await app.until(`/api/projects/${p.id}/desk`, (d: DeskExtras) => !d.batch);
    await p.approve('prd', 1);
    expect((await p.plan()).run).toBeNull();
    await p.approve('architecture', 1);
    const plan: Plan = await app.until(`/api/projects/${p.id}/plan`, (x) => x.tasks.length);
    expect(plan.tasks.every((t) => !t.approvedAt)).toBe(true);
    // The proposed checks count for nothing before the owner approves them.
    expect(plan.proposedChecks).toMatchObject({ setupCommand: 'echo pret', checks: [{ name: 'Tests', command: 'exit 0', isolated: true }] });
    const read = async () => (await app.call('GET', `/api/projects/${p.id}`)).body;
    expect(await read()).toMatchObject({ checks: [], setupCommand: null, autopilot: false });
    const approve = (checksRunId: string | null) => app.call('POST', `/api/projects/${p.id}/plan/approve`, { tasks: plan.tasks.map(({ id, version }) => ({ id, version })), start: true, checksRunId });
    expect((await approve(crypto.randomUUID())).status).toBe(409);
    expect((await p.plan()).tasks.every((t) => !t.approvedAt)).toBe(true);
    expect((await approve(plan.proposedChecks!.runId)).body.proposedChecks).toBeNull();
    expect(await read()).toMatchObject({ checks: [{ name: 'Tests' }], setupCommand: 'echo pret', autopilot: true });
  });

  it('stops at a document that failed, and goes on once it is written again', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.ready();
    await app.call('POST', `${p.documents}/batch`, { types: ['prd', 'architecture'], instructions: 'CRASH' });
    await app.until(`${p.documents}/prd`, (d: DocumentDetail) => d.run?.status === 'Failed');
    await new Promise((r) => setTimeout(r, 500));
    expect((await p.desk()).batch).toEqual({ types: ['prd', 'architecture'], left: ['prd', 'architecture'] });
    expect((await app.call('GET', `${p.documents}/architecture`)).body.run).toBeNull();
    await app.call('POST', `${p.documents}/prd/draft`, { instructions: 'mieux' });
    await p.written(['prd']);
    await app.until(`${p.documents}/architecture`, (d: DocumentDetail) => d.run?.status === 'Failed');
    expect((await p.desk()).batch!.left).toEqual(['architecture']);
  });

  it('can be stopped by the owner, who keeps what is written', async () => {
    const app = await startApp();
    const p = await project(app);
    await p.ready();
    await app.call('POST', `${p.documents}/batch`, { types: ['prd', 'architecture'] });
    expect((await app.call('POST', `${p.documents}/batch/stop`)).status).toBeLessThan(300);
    expect((await p.desk()).batch).toBeNull();
    await p.written(['prd']);
    await new Promise((r) => setTimeout(r, 1000));
    expect((await p.desk()).batch).toBeNull();
    expect((await app.call('GET', `${p.documents}/architecture`)).body.run).toBeNull();
  });

  it('is taken up again after a restart', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await project(app);
    await p.ready();
    await app.call('POST', `${p.documents}/batch`, { types: ['prd', 'architecture'], instructions: 'PAUSE' });
    await app.until(`${p.documents}/prd`, (d: DocumentDetail) => d.run?.status === 'Running');
    await app.close();
    const next = await startApp(file);
    expect((await next.call('GET', `${p.documents}/prd`)).body.run.status).toBe('Interrupted');
    await next.call('POST', `${p.documents}/prd/draft`, {});
    await next.until(p.documents, (l: DocumentSummary[]) => l.filter((d) => d.latest).length === 2);
  });
});

describe('remarks on a passage', () => {
  it('go together to Atlas, and are not sent twice', async () => {
    const calls = fakeLog();
    const app = await startApp();
    const p = await project(app);
    await p.ready();
    await app.call('POST', `${p.documents}/prd/versions`, { baseNumber: 0, content: '# PRD\n\nMarcher hors ligne.' });
    const url = `${p.documents}/prd/versions/1/comments`;
    expect((await app.call('POST', `${url}/send`)).status).toBe(409);
    expect((await app.call('POST', url, { quote: '', comment: 'x' })).status).toBe(400);
    for (const comment of ['Précise la durée', 'À retirer', 'En trop']) await app.call('POST', url, { quote: 'Marcher hors ligne', comment });
    const list = (await app.call('GET', url)).body;
    expect((await app.call('DELETE', `${url}/${list[1].id}`)).body.map((c: { comment: string }) => c.comment)).toEqual(['Précise la durée', 'En trop']);
    expect((await app.call('POST', `${url}/send`)).status).toBe(201);
    expect((await app.call('POST', `${url}/send`)).status).toBe(409);
    await app.until(`${p.documents}/prd`, (d: DocumentDetail) => d.versions[0]!.number === 2);
    expect(calls().at(-1)).toMatch(/1\. Passage : « Marcher hors ligne »\n {3}Remarque : Précise la durée\n\n2\. Passage[\s\S]*En trop/);
    expect(calls().at(-1)).not.toContain('À retirer');
    expect((await app.call('GET', url)).body).toEqual([]);
    expect(((await app.call('GET', `${p.documents}/prd/versions/1`)).body as DocumentContent).content).toContain('hors ligne');
    // A remark on a version that is no longer the latest is refused when sent.
    await app.call('POST', url, { quote: 'Marcher', comment: 'trop tard' });
    expect((await app.call('POST', `${url}/send`)).status).toBe(409);
  });
});
