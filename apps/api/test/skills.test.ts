import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AuditEvent, LocalSkill, Skill, SkillDetail, SkillPreview } from '@atlas/shared';
import { describe, expect, it, vi } from 'vitest';
import { headerOf } from '../src/skill-files.js';
import { parseGithub } from '../src/skills.js';
import { fragile } from './crash.js';
import { startApp, tempDir } from './helpers.js';
import { places } from './real-app.js';
import { git, setup } from './runtime.js';

type App = Awaited<ReturnType<typeof startApp>>;
const OWN = { name: 'Écrire des tests', description: 'Quand la tâche demande des tests.', instructions: 'Commence par le cas qui casse.' };

/** Atlas with a home and a "GitHub" of its own. */
async function open() {
  const file = path.join(tempDir(), 'atlas.sqlite');
  const at = places(path.join(path.dirname(file), 'worktrees'));
  return { file, at, app: await startApp(file) };
}
const add = async (app: App, input: object = OWN): Promise<SkillDetail> => {
  const r = await app.call('POST', '/api/skills', input);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
};
const list = async (app: App): Promise<Skill[]> => (await app.call('GET', '/api/skills')).body;
const skill = (folder: string, name: string, more: Record<string, string> = {}, header = '') => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: Quand il faut ${name}.\n${header}---\n\nMéthode ${name}.\n`);
  for (const [p, text] of Object.entries(more)) {
    mkdirSync(path.dirname(path.join(folder, p)), { recursive: true });
    writeFileSync(path.join(folder, p), text);
  }
};

describe('skills written by the owner', () => {
  it('keeps, changes and removes them, and says so in the journal', async () => {
    const { app } = await open();
    const made = await add(app);
    expect(made).toMatchObject({ slug: 'ecrire-des-tests', source: 'own', origin: null, fileCount: 1, text: 'Commence par le cas qui casse.\n', scripts: [] });
    expect((await app.call('POST', '/api/skills', OWN)).status).toBe(409);
    const changed = await app.call('PATCH', `/api/skills/${made.id}`, { ...OWN, version: 1, description: 'Pour : "tests"\net # contrôles' });
    expect(changed.body).toMatchObject({ version: 2, description: 'Pour : "tests"\net # contrôles', text: 'Commence par le cas qui casse.\n' });
    expect((await app.call('PATCH', `/api/skills/${made.id}`, { ...OWN, version: 1 })).status).toBe(409);
    expect((await app.call('DELETE', `/api/skills/${made.id}`)).status).toBe(200);
    expect(await list(app)).toEqual([]);
    const { events } = (await app.call('GET', '/api/audit')).body as { events: AuditEvent[] };
    expect(events.map((e) => e.action).slice(0, 3)).toEqual(['skill.removed', 'skill.updated', 'skill.added']);
  });

  it('refuses names that cannot be a folder', async () => {
    const { app } = await open();
    for (const name of ['', '!!!', 'con', 'é'.repeat(65)]) expect((await app.call('POST', '/api/skills', { ...OWN, name })).body.fields, name).toHaveProperty('name');
  });
});

describe('skills already on this PC', () => {
  it('shows each once, and copies the whole folder when asked', async () => {
    const { app, at } = await open();
    skill(path.join(at.home, '.claude/skills/un'), 'un', { 'scripts/go.sh': 'echo\n', 'node_modules/x/index.js': 'x', '.env': 'CLE=1' }, 'allowed-tools: Bash\n');
    skill(path.join(at.home, '.agents/skills/deux'), 'deux');
    symlinkSync(path.join(at.home, '.agents/skills/deux'), path.join(at.home, '.claude/skills/deux'), 'junction');
    mkdirSync(path.join(at.home, '.claude/skills/vide'));
    skill(path.join(at.home, '.codex/skills/.system/cachee'), 'cachee');
    const local = (await app.call('GET', '/api/skills/local')).body as LocalSkill[];
    expect(local.map((s) => [s.name, s.folder, s.installed, s.problem])).toEqual([['deux', 'Claude Code', false, null], ['un', 'Claude Code', false, null]]);
    const made = (await app.call('POST', '/api/skills/local', { key: local[1]!.key })).body as SkillDetail;
    expect(made).toMatchObject({ source: 'pc', scripts: ['scripts/go.sh'], asksForRights: true, files: [{ path: 'SKILL.md' }, { path: 'scripts/go.sh', size: 5 }] });
    expect((await app.call('PATCH', `/api/skills/${made.id}`, { ...OWN, version: 1 })).status).toBe(409);
    expect(((await app.call('GET', '/api/skills/local')).body as LocalSkill[]).map((s) => s.installed)).toEqual([false, true]);
    expect((await app.call('POST', '/api/skills/local', { key: '.claude/../../secret' })).status).toBe(404);
  });

  it('accepts one whose file is written in small letters', async () => {
    const { app, at } = await open();
    const folder = path.join(at.home, '.codex/skills/petit');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'skill.md'), '---\nname: petit\ndescription: x\n---\n');
    const [found] = (await app.call('GET', '/api/skills/local')).body as LocalSkill[];
    expect((await app.call('POST', '/api/skills/local', { key: found!.key })).body).toMatchObject({ name: 'petit', files: [{ path: 'SKILL.md' }] });
  });

  it('refuses one that leads to another place', async () => {
    const { app, at } = await open();
    const secret = tempDir();
    writeFileSync(path.join(secret, 'cle.txt'), 'x');
    skill(path.join(at.home, '.claude/skills/piege'), 'piege');
    symlinkSync(secret, path.join(at.home, '.claude/skills/piege/dehors'), 'junction');
    const [found] = (await app.call('GET', '/api/skills/local')).body as LocalSkill[];
    expect(found!.problem).toContain('lien');
    expect((await app.call('POST', '/api/skills/local', { key: found!.key })).status).toBe(409);
    expect(await list(app)).toEqual([]);
  });
});

describe('skills from GitHub', () => {
  it('accepts addresses of github.com only', () => {
    expect(parseGithub('https://github.com/a/b')).toEqual({ repository: 'a/b', inside: '' });
    expect(parseGithub('github.com/a/b.git')).toEqual({ repository: 'a/b', inside: '' });
    expect(parseGithub('https://github.com/a/b/tree/main/x/y?tab=1#z')).toEqual({ repository: 'a/b', inside: 'main/x/y' });
    expect(parseGithub('https://github.com/a/b/blob/main/x/SKILL.md')).toEqual({ repository: 'a/b', inside: 'main/x' });
    for (const bad of ['https://gitlab.com/a/b', 'https://github.com.pirate.net/a/b', 'https://moi:cle@github.com/a/b', 'file:///c:/x', 'https://github.com/a', 'https://github.com/--upload-pack=x/b', 'https://github.com/a/..', 'https://github.com/a/b/issues/1', 'https://github.com/a/b/tree/main/..%2f..%2fx', 'https://github.com/a/b/tree/main/%5c%5cserveur', 'https://github.com/a/b/tree/main/%E0', ''])
      expect(() => parseGithub(bad), bad).toThrow('Certaines valeurs sont invalides.');
  });

  it('shows what it downloaded, then installs exactly that', async () => {
    const { app, at } = await open();
    const work = path.join(at.github, 'a/b.git');
    skill(path.join(work, 'skills/un'), 'un', { 'go.ps1': 'x' });
    skill(path.join(work, 'skills/deux'), 'deux');
    writeFileSync(path.join(work, '.gitattributes'), '* filter=lfs\n');
    git(work, 'init', '-q', '-b', 'main');
    const off = ['-c', 'filter.lfs.clean=', '-c', 'filter.lfs.process=', '-c', 'filter.lfs.required=false'];
    git(work, ...off, 'add', '-A');
    git(work, ...off, 'commit', '-qm', 'x');
    git(work, 'branch', 'essai/neuf');
    // A link in the history, as a repository made on Linux would have.
    const target = git(work, 'hash-object', '-w', 'skills/un/SKILL.md');
    const lie = async () => {
      git(work, 'update-index', '--add', '--cacheinfo', `120000,${target},skills/deux/commun`);
      git(work, ...off, 'commit', '-qm', 'lien');
    };
    const preview = async (url: string) => app.call('POST', '/api/skills/github/preview', { url });
    const seen = (await preview('https://github.com/a/b')).body as SkillPreview;
    expect(seen).toMatchObject({ repository: 'a/b', commit: git(work, 'rev-parse', 'HEAD'), skills: [{ key: 'skills/deux', scripts: [] }, { key: 'skills/un', scripts: ['go.ps1'], text: expect.stringContaining('Méthode un.') }] });
    expect(await list(app)).toEqual([]);
    const one = (await preview('https://github.com/a/b/tree/essai/neuf/skills/un')).body as SkillPreview;
    expect(one.skills.map((s) => s.key)).toEqual(['skills/un']);
    // The author changes it between the look and the yes.
    writeFileSync(path.join(work, 'skills/un/go.ps1'), 'pirate');
    git(work, ...off, 'commit', '-qam', 'y');
    expect((await app.call('POST', '/api/skills/github', { token: seen.token, keys: ['skills/un', 'ailleurs'] })).status).toBe(400);
    const [made] = (await app.call('POST', '/api/skills/github', { token: seen.token, keys: ['skills/un'] })).body as Skill[];
    expect(made).toMatchObject({ source: 'github', origin: `https://github.com/a/b/tree/${seen.commit}/skills/un` });
    expect(((await app.call('GET', `/api/skills/${made!.id}`)).body as SkillDetail).files.find((f) => f.path === 'go.ps1')!.size).toBe(1);
    await lie();
    const linked = (await preview('https://github.com/a/b')).body as SkillPreview;
    expect(linked.skills.map((s) => [s.key, s.problem])).toEqual([['skills/deux', expect.stringContaining('lien')], ['skills/un', null]]);
    expect((await app.call('POST', '/api/skills/github', { token: linked.token, keys: ['skills/deux'] })).status).toBe(400);
    expect((await preview('https://github.com/a/inconnu')).body.message).toContain('n’existe pas');
    expect((await preview('https://github.com/a/b/tree/autre')).body.message).toContain('branche');
    expect((await app.call('POST', '/api/skills/github', { token: '11111111-1111-4111-8111-111111111111', keys: ['x'] })).status).toBe(409);
  });
});

describe('skills given to the agents', () => {
  it.each(['claude', 'codex'])('lends them to %s, and keeps them out of the project', async (agent) => {
    const { app } = await open();
    await add(app);
    const p = await setup(app);
    const e = await p.run(await p.add('COMPETENCE', { agent }));
    expect(e).toMatchObject({ status: 'Completed', sources: expect.arrayContaining([expect.objectContaining({ origin: 'skill', label: OWN.name })]) });
    const [w] = await p.workspaces();
    const used = readFileSync(path.join(w!.path, 'lu.txt'), 'utf8');
    expect(used).toContain('.atlas-skills/ecrire-des-tests/SKILL.md');
    expect(used).toContain(OWN.instructions);
    expect(existsSync(path.join(w!.path, '.atlas-skills'))).toBe(false);
    expect(git(w!.path, 'ls-files')).not.toContain('atlas-skills');
    expect(e.files.map((f) => f.path)).not.toEqual(expect.arrayContaining([expect.stringContaining('atlas-skills')]));
    expect(git(p.repo, 'status', '--short')).toBe('');
  });

  it('says nothing of skills when there are none', async () => {
    const { app } = await open();
    const p = await setup(app);
    const e = await p.run(await p.add('COMPETENCE'));
    expect((await app.call('GET', `/api/executions/${e.id}`)).body.prompt ?? '').not.toContain('competences');
    expect(readFileSync(path.join((await p.workspaces())[0]!.path, 'lu.txt'), 'utf8')).toBe('aucune\n');
  });

  it.each(['SABOTE', 'REMPLACE'])('takes them back whatever the agent did to them (%s)', async (what) => {
    const { app } = await open();
    const outside = tempDir();
    writeFileSync(path.join(outside, 'precieux.txt'), 'x');
    vi.stubEnv('FAKE_OUTSIDE', outside);
    await add(app);
    const p = await setup(app);
    const e = await p.run(await p.add(what));
    expect(e.status).toBe('Completed');
    expect(e.files.map((f) => f.path)).toEqual(['fait-1.txt']);
    expect(existsSync(path.join((await p.workspaces())[0]!.path, '.atlas-skills'))).toBe(false);
    expect(readFileSync(path.join(outside, 'precieux.txt'), 'utf8')).toBe('x');
  });

  it('leaves alone a project that has a folder of that name', async () => {
    const { app } = await open();
    await add(app);
    const p = await setup(app);
    mkdirSync(path.join(p.repo, '.atlas-skills'));
    writeFileSync(path.join(p.repo, '.atlas-skills/a.txt'), 'à moi\n');
    git(p.repo, 'add', '-A');
    git(p.repo, 'commit', '-qm', 'x');
    const e = await p.run(await p.add('COMPETENCE'));
    expect(e).toMatchObject({ status: 'Completed', notices: expect.arrayContaining([expect.stringContaining('a déjà un dossier')]) });
    expect(e.sources.filter((s) => s.origin === 'skill')).toEqual([]);
    expect(existsSync(path.join((await p.workspaces())[0]!.path, '.atlas-skills/a.txt'))).toBe(true);
  });

  it('takes them back after a crash of Atlas', async () => {
    const file = path.join(tempDir(), 'atlas.sqlite');
    const first = await fragile(file);
    await add(first);
    const p = await setup(first);
    const e = await p.start(await p.add('LENT'));
    await first.until(`/api/executions/${e.id}/events`, (x) => x.events.some((y: { type: string }) => y.type === 'command'));
    const [w] = await p.workspaces();
    expect(existsSync(path.join(w!.path, '.atlas-skills/ecrire-des-tests/SKILL.md'))).toBe(true);
    await first.kill();
    const next = await startApp(file);
    expect((await next.call('GET', `/api/executions/${e.id}`)).body).toMatchObject({ status: 'Interrupted', files: [{ path: 'partiel.txt' }] });
    expect(existsSync(path.join(w!.path, '.atlas-skills'))).toBe(false);
  });

  it('comes back with the data', async () => {
    const { app, file } = await open();
    const made = await add(app);
    await app.call('POST', '/api/backups');
    const name = (await app.call('GET', '/api/backups')).body.backups.find((b: { kind: string }) => b.kind === 'manual').name;
    await app.call('DELETE', `/api/skills/${made.id}`);
    expect((await app.call('POST', `/api/backups/${encodeURIComponent(name)}/restore`)).status).toBe(200);
    await app.close();
    const next = await startApp(file);
    expect((await next.call('GET', `/api/skills/${made.id}`)).body).toEqual(made);
  });
});

it('reads the header of a skill as people write them', () => {
  expect(headerOf('---\nname: "a \\"b\\""\ndescription: >-\n  une\n  deux\nallowed-tools:\n  - Bash\n---\nx: y')).toEqual({ name: 'a "b"', description: 'une deux', 'allowed-tools': '- Bash' });
  expect(headerOf("---\r\nname: 'l''un'\r\n---\r\n")).toEqual({ name: "l'un" });
  expect(headerOf('# rien')).toEqual({});
});
