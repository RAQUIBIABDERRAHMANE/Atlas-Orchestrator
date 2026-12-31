import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Integration } from '@atlas/shared';
import { describe, expect, it } from 'vitest';
import { onGitHub } from '../src/integrations.js';
import { PASS, plan } from './conflicts.js';
import { startApp, tempDir } from './helpers.js';
import { accepted, hands, hub, numbers } from './integrations.js';
import { git } from './runtime.js';

describe('accepted work goes to GitHub when they ask', () => {
  it('sends a branch of its own, fills in the page, and adds later work to it', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un & deux'], PASS);
    const bare = hub(app, p.repo);
    writeFileSync(path.join(p.repo, 'local.txt'), 'x\n');
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-qm', 'pas encore envoyé');
    const [main, config] = [p.tip(), readFileSync(path.join(p.repo, '.git/config'), 'utf8')];
    const seen = await p.see();
    expect(seen.github).toEqual({ repository: 'moi/demo', target: 'main', ahead: 1 });
    const r = await p.press('pull', seen);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const { sent } = r.body.state as Integration;
    expect(sent).toMatchObject({ branch: expect.stringMatching(/^atlas\/travail-[0-9a-f]{8}$/), current: true });
    const url = new URL(r.body.url);
    expect(url.origin + url.pathname).toBe(`https://github.com/moi/demo/compare/main...${sent!.branch}`);
    expect(url.searchParams.get('title')).toBe('T-1 : Un & deux');
    expect(url.searchParams.get('body')).toContain('Vérifications réussies');
    expect(git(bare, 'show', `${sent!.branch}:fait-1.txt`)).toBeTruthy();
    expect([p.tip(), git(bare, 'rev-parse', 'main'), readFileSync(path.join(p.repo, '.git/config'), 'utf8')]).toEqual([main, git(p.repo, 'rev-parse', 'origin/main'), config]);

    const second = await p.add('Trois');
    await p.run(second);
    await p.verify(second);
    await p.approve(second);
    expect((await p.see()).sent).toMatchObject({ branch: sent!.branch, current: false });
    const more = await p.press('pull');
    expect((more.body.state as Integration).sent).toMatchObject({ branch: sent!.branch, current: true });
    expect(git(bare, 'for-each-ref', '--format=%(refname:short)').split('\n')).toEqual([sent!.branch, 'main']);

    // GitHub squashed the request into one commit: the same files under another commit are not offered again.
    git(p.repo, 'merge', '-q', '--squash', `origin/${sent!.branch}`);
    git(p.repo, 'commit', '-qm', 'une seule fois');
    expect(await p.see()).toMatchObject({ tasks: [], sent: null });
  });

  it('knows a request that came back as one commit, also when that code changed since, and builds the rest on it', async () => {
    const app = await startApp();
    const p = await plan(app, PASS, [{ title: 'COMMUN un' }, { title: 'COMMUN deux', after: [0] }, { title: 'COMMUN trois', after: [1] }]);
    const h = hands(app, p.id);
    hub(app, p.repo);
    await p.start();
    await p.told('**T-3 COMMUN trois** est terminée et vérifiée');
    for (const t of p.ids.slice(0, 2)) expect((await p.approve(t)).status).toBe(200);
    // Sent while an agent works: what Atlas does to the repository is not held against it.
    const slow = await p.add('Lente PAUSE');
    await app.until(`/api/executions?taskId=${slow.id}`, (b) => b.executions[0]?.status === 'Running');
    const first = (await h.press('pull')).body.state as Integration;
    const e = await app.until(`/api/executions?taskId=${slow.id}`, (b) => b.executions.length > 0 && b.executions[0].endedAt !== null);
    expect((await app.call('GET', `/api/executions/${e.executions[0].id}`)).body.notices).toEqual([]);
    expect(numbers(first)).toEqual([1, 2]);

    git(p.repo, 'merge', '-q', '--squash', `origin/${first.sent!.branch}`);
    git(p.repo, 'commit', '-qm', 'une seule fois');
    // Two commits before Atlas looks again: the owner already changed that very line.
    writeFileSync(path.join(p.repo, 'commun.txt'), 'réécrit\n');
    git(p.repo, 'commit', '-qam', 'le mien');
    expect(await h.see()).toMatchObject({ tasks: [], aside: [], sent: null });
    rmSync(path.join(p.repo, 'commun.txt'));
    git(p.repo, 'commit', '-qam', 'retiré');
    expect(await h.see()).toMatchObject({ tasks: [], aside: [], sent: null });

    // Work built on it: only its own change counts, and it goes in a new branch.
    git(p.repo, 'reset', '-q', '--hard', 'HEAD~2');
    expect((await p.approve(p.ids[2]!)).status).toBe(200);
    const rest = await h.see();
    expect([numbers(rest), rest.aside, rest.files.map((f) => f.path)]).toEqual([[3], [], ['commun.txt']]);
    const again = await h.press('pull', rest);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const second = again.body.state as Integration;
    expect(second.sent!.branch).not.toBe(first.sent!.branch);
    expect((await h.press('merge')).status).toBe(200);
    expect(git(p.repo, 'show', 'main:commun.txt')).toBe(git(p.repo, 'show', `${(await p.review(p.ids[2]!)).commit}:commun.txt`));

    // The owner takes the commit away: the work waits again.
    git(p.repo, 'reset', '-q', '--hard', 'main~1');
    git(p.repo, 'reset', '-q', '--hard', 'origin/main');
    expect(numbers(await h.see())).toEqual([1, 2, 3]);
  });

  it('does not send to a remote with several addresses', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un']);
    hub(app, p.repo);
    expect((await p.see()).github).not.toBeNull();
    git(p.repo, 'remote', 'set-url', '--add', '--push', 'origin', tempDir());
    git(p.repo, 'remote', 'set-url', '--add', '--push', 'origin', tempDir());
    expect((await p.see()).github).toBeNull();
  });

  it('says what went wrong, and leaves nothing half done', async () => {
    const app = await startApp();
    const p = await accepted(app, ['Un']);
    expect((await p.press('pull')).body.message).toContain('pas relié à GitHub');
    const bare = hub(app, p.repo);
    rmSync(bare, { recursive: true, force: true, maxRetries: 5 });
    const r = await p.press('pull');
    expect([r.status, (await p.see()).sent]).toEqual([409, null]);
    git(bare.replace(/[^\\/]+$/, ''), 'init', '-q', '--bare', '-b', 'main', bare);
    expect((await p.press('pull')).status).toBe(200);
  });

  it('knows a GitHub address in every form, without its password', () => {
    for (const a of ['https://github.com/moi/demo.git', 'https://github.com/moi/demo', 'https://jeton1234567890123456789@github.com/moi/demo.git', 'https://moi:secret@github.com/moi/demo/', 'git@github.com:moi/demo.git', 'ssh://git@github.com/moi/demo.git']) expect(onGitHub(a)).toBe('moi/demo');
    for (const a of ['https://gitlab.com/moi/demo.git', 'https://github.com.pirate.fr/moi/demo', 'https://pirate.fr/github.com/moi/demo', 'D:\\github.com\\moi', 'https://github.com/moi']) expect(onGitHub(a)).toBeNull();
  });
});
