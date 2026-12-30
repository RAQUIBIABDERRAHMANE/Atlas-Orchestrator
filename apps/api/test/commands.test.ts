import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandRequest, ExecutionSummary } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { claudeAdapter } from '../src/adapters/claude.js';
import { isSimpleRead, warningsFor } from '../src/commands.js';
import { Executions } from '../src/executions.js';
import { startApp, tempDir } from './helpers.js';
import { setup } from './runtime.js';

describe('what runs without asking', () => {
  it.each(['ls', 'ls -la src', 'cat src/a.ts | head -5', 'git status --short', 'git diff HEAD~1 -- src', 'pwd && ls', 'grep -rn "a b" src', 'find . -name "*.ts"', 'node --version', 'cd src && ls', 'ls D:/work/T-1/src', 'cat /d/work/T-1/a.ts'])('a simple read: %s', (c) => expect(isSimpleRead(c)).toBe(true));
  it.each([
    'npm test', 'node a.js', 'ls > a.txt', 'cat a.txt >> b.txt', 'ls $(rm x)', 'ls `rm x`', 'ls "$(rm x)"', 'ls; rm x', 'ls && node a.js', 'ls & node a.js', 'ls | sh', 'ls | xargs rm', 'find . -delete', 'find . -exec rm {} ;', 'find . -fprint x', 'X=1 ls', 'env ls',
    'git add -A', 'git restore .', 'git rm a', 'git apply x', 'git mv a b', 'git -c core.pager=x log', 'git diff --output=a.txt', 'git diff --no-index a b', 'git grep -Ox a', 'rg --pre x y', 'uniq a b', 'tree -o a', 'tail -f a', 'node --version x', 'ls\nrm x', './ls', 'cat /proc/cygdrive/c/x', 'cat //pc/share/x', 'cat ~/x', 'cat "/etc/x"', 'constructor x', 'ls "a" "b', 'l"s" x; rm y',
  ])('not a simple read: %s', (c) => expect(isSimpleRead(c)).toBe(false));
  it('says plainly what a command can do', () => {
    expect(warningsFor('npm install express')[0]).toContain('Installe');
    expect(warningsFor('npx cowsay')[0]).toContain('Installe');
    expect(warningsFor('curl https://example.com')).toEqual(['Utilise Internet.']);
    expect(warningsFor('rm -rf dist && npm test')).toEqual(['Supprime des fichiers.', expect.stringContaining('Lance du code')]);
    expect(warningsFor('mkdir src')).toEqual([]);
    expect(warningsFor('ls ./node_modules')).toEqual([]);
    expect(warningsFor('ls && ./run')).toEqual([expect.stringContaining('Lance du code')]);
  });
});

it('names what Claude Code should not have started with', () => {
  const start = (e: object) => claudeAdapter({ command: 'claude', args: [] }, []).parser()({ type: 'system', subtype: 'init', model: 'm', tools: ['Bash'], mcp_servers: [], ...e });
  expect(start({})).toEqual([{ type: 'model', model: 'm' }]);
  expect(start({ tools: ['Bash', 'WebFetch'], mcp_servers: [{ name: 'docs' }] })).toMatchObject([{ type: 'unsafe', reason: expect.stringContaining('(WebFetch, docs)') }]);
  expect(start({ tools: ['Bash', 'Yield'] })).toEqual([{ type: 'model', model: 'm' }, { type: 'event', event: 'notice', text: expect.stringContaining('Yield') }]);
  expect(start({ mcp_servers: undefined })).toMatchObject([{ type: 'unsafe' }]);
});

it('answers by itself what is not a command, or leaves the copy', () => {
  const parse = claudeAdapter({ command: 'claude', args: [] }, []).parser();
  const ask = (request: object) => parse({ type: 'control_request', request_id: 'r', request: { subtype: 'can_use_tool', ...request } });
  expect(ask({ tool_name: 'Bash', input: { command: 'npm test', timeout: 5 } })).toMatchObject([{ type: 'ask', id: 'r', command: 'npm test', input: { timeout: 5 } }]);
  for (const q of [{ tool_name: 'Write', input: { file_path: 'D:/x' } }, { tool_name: 'Bash', input: { command: 'cat x' }, blocked_path: 'D:/x' }, { tool_name: 'Bash', input: { command: 'cat x' }, decision_reason_type: 'workingDir' }]) {
    const [reply] = ask(q) as { type: string; line: string }[];
    expect(reply!.type).toBe('reply');
    expect(JSON.parse(reply!.line).response.response).toMatchObject({ behavior: 'deny', message: expect.stringContaining('Refusé par Atlas') });
  }
  expect(JSON.parse((parse({ type: 'control_request', request_id: 'r', request: { subtype: 'mcp_message' } }) as { line: string }[])[0]!.line).response.subtype).toBe('error');
});

describe('an agent that asks', () => {
  const waiting = (app: Awaited<ReturnType<typeof startApp>>, id: string, n = 1): Promise<CommandRequest[]> => app.until(`/api/commands?projectId=${id}`, (l) => l.length === n);
  const answer = (app: Awaited<ReturnType<typeof startApp>>, r: { id: string }, body: object) => app.call('POST', `/api/commands/${r.id}/answer`, body);

  it('waits, obeys, and asks again after « once »', async () => {
    const app = await startApp();
    const p = await setup(app);
    const e = await p.start(await p.add('AUTORISE'));
    const [first] = await waiting(app, p.id);
    expect(first).toMatchObject({ command: 'npm install left-pad', purpose: 'Essai', taskNumber: 1, agent: 'claude', masked: false, warnings: [expect.stringContaining('Installe')] });
    expect((await app.call('GET', `/api/executions/${e.id}`)).body).toMatchObject({ status: 'Running', asking: true });
    expect((await app.call('GET', `/api/attention?projectId=${p.id}`)).body).toMatchObject([{ kind: 'command', taskNumber: 1, reason: expect.stringContaining('npm install left-pad') }]);
    expect((await answer(app, first!, { answer: 'once' })).status).toBe(200);
    expect((await answer(app, first!, { answer: 'once' })).status).toBe(409);
    const [second] = await app.until(`/api/commands?projectId=${p.id}`, (l) => l.length === 1 && l[0].id !== first!.id);
    await answer(app, second, { answer: 'refuse', note: 'Écris-la toi-même.' });
    const done = await p.ended(e);
    expect(done).toMatchObject({ status: 'Completed', asking: false, refusals: [expect.stringContaining('Refusé par le propriétaire : Écris-la toi-même.')] });
    expect(readFileSync(path.join(done.workspacePath!, 'reponses.txt'), 'utf8')).toMatch(/^autorisée\nRefusé par le propriétaire/);
    const log = (await p.events(e)).map((x) => x.text).join('\n');
    expect(log).toContain('Attend ton accord : npm install left-pad');
    const audit = (await app.call('GET', `/api/audit?projectId=${p.id}`)).body.events.map((a: { action: string; actor: string }) => `${a.action} ${a.actor}`);
    expect(audit).toEqual(expect.arrayContaining(['command.allowed owner', 'command.refused owner']));
  });

  it('remembers an exact command for this project only, until it is withdrawn', async () => {
    const app = await startApp();
    const p = await setup(app);
    const other = await setup(app);
    const e = await p.start(await p.add('AUTORISE'));
    const [r] = await waiting(app, p.id);
    await answer(app, r!, { answer: 'always' });
    expect((await p.ended(e)).refusals).toEqual([]);
    const [kept] = (await app.call('GET', `/api/projects/${p.id}/allowed-commands`)).body;
    expect(kept.command).toBe('npm install left-pad');
    const elsewhere = await other.start(await other.add('AUTORISE'));
    await waiting(app, other.id);
    await app.call('POST', `/api/executions/${elsewhere.id}/cancel`);
    expect((await app.call('POST', `/api/allowed-commands/${kept.id}/withdraw`)).body).toEqual([]);
    const again = await p.start(await p.add('AUTORISE encore'));
    await waiting(app, p.id);
    await app.call('POST', `/api/executions/${again.id}/cancel`);
    expect(await waiting(app, p.id, 0)).toEqual([]);
    expect((await p.ended(again)).status).toBe('Cancelled');
  });

  it('runs the project’s own checks without asking', async () => {
    const app = await startApp();
    const p = await setup(app, { checks: [{ name: 'Tests', command: 'npm install left-pad' }] });
    expect((await p.run(await p.add('AUTORISE'))).status).toBe('Completed');
  });

  it('gives its place to others, and its time does not run out', async () => {
    const app = await startApp();
    app.app.get(Executions).minuteMs = 4000; // two « minutes », shorter than the wait below, with room for a busy PC
    await app.call('PATCH', '/api/settings', { version: 1, maxConcurrentSessions: 1 });
    const p = await setup(app);
    const slow = await p.start(await p.add('AUTORISE'), { timeoutMinutes: 2 });
    const [r] = await waiting(app, p.id);
    const quick = await p.run(await p.add('Rapide'), { timeoutMinutes: 5 });
    expect(quick.status).toBe('Completed');
    await new Promise((go) => setTimeout(go, 9000));
    expect((await app.call('GET', `/api/executions/${slow.id}`)).body.status).toBe('Running');
    await answer(app, r!, { answer: 'always' });
    expect((await p.ended(slow)).status).toBe('Completed');
    expect((await app.call('GET', '/api/runtime')).body.busySessions).toBe(0);
  });

  it('answers two questions in any order, and forgets one that is given up', async () => {
    const app = await startApp();
    const p = await setup(app);
    const e = await p.start(await p.add('ENSEMBLE'));
    const both = await waiting(app, p.id, 2);
    await answer(app, both.find((r) => r.command === 'node deux.js')!, { answer: 'refuse' });
    await answer(app, both.find((r) => r.command === 'node un.js')!, { answer: 'once' });
    const done = await p.ended(e);
    expect(readFileSync(path.join(done.workspacePath!, 'reponses.txt'), 'utf8')).toMatch(/^autorisée\nRefusé par le propriétaire/);
    const gone = await p.start(await p.add('RENONCE'));
    const [r] = await waiting(app, p.id);
    expect((await p.ended(gone)).status).toBe('Completed');
    expect((await answer(app, r!, { answer: 'once' })).status).toBe(409);
  });

  it('leaves no question behind when Atlas stops', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const app = await startApp(file);
    const p = await setup(app);
    const e = await p.start(await p.add('AUTORISE'));
    const [r] = await waiting(app, p.id);
    await app.close();
    const next = await startApp(file);
    expect((await next.call('GET', '/api/commands')).body).toEqual([]);
    expect((await answer(next, r!, { answer: 'once' })).status).toBe(409);
    const after = (await next.call('GET', `/api/executions/${e.id}`)).body as ExecutionSummary & { workspacePath: string };
    expect(after).toMatchObject({ status: 'Interrupted', asking: false });
    expect(existsSync(path.join(after.workspacePath, 'reponses.txt'))).toBe(false);
  });
});
