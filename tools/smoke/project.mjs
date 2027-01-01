// A small project led by Atlas with the real Claude Code, from the idea to the first task checked. Consumes some quota.
// Usage: npm run smoke:project [-- number of agent tasks to follow]. The folder it names at the end can be deleted.
// With `-- all`: the whole project with Claude Code and Codex, two tasks that contradict each other on purpose, then reviews and the owner's merge.
// With ATLAS_CLAUDE_PATH and ATLAS_CODEX_PATH set to tools/fakes, it is a rehearsal that costs nothing.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(path.join(tmpdir(), 'atlas-project-'));
const repo = path.join(temp, 'repo');
const all = process.argv[2] === 'all';
const wanted = all ? Infinity : Number(process.argv[2] ?? 1);
const rehearsal = !!process.env.ATLAS_CLAUDE_PATH?.endsWith('.mjs');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...a], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
mkdirSync(repo);
git('init', '-q', '-b', 'main');
writeFileSync(path.join(repo, 'README.md'), '# Menu du jour\n');
git('add', '.');
git('commit', '-qm', 'init');
const main = git('rev-parse', 'main');

const api = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], { cwd: path.join(root, 'apps/api'), env: { ...process.env, ATLAS_LANGUAGE: 'fr', ATLAS_API_PORT: '4662', ATLAS_WEB_PORT: '4652', ATLAS_DB_PATH: path.join(temp, 'atlas.sqlite'), ATLAS_WORKTREES_PATH: path.join(temp, 'copies') }, windowsHide: true });
let log = '';
api.stdout.on('data', (d) => (log += d));
api.stderr.on('data', (d) => (log += d));
const call = async (method, url, body) => {
  const r = await fetch(`http://127.0.0.1:4662/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
  return data;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
const say = (...a) => console.log(`[${Math.round((Date.now() - startedAt) / 1000)} s]`, ...a);
const check = (label, ok) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
  return ok;
};
const until = async (label, minutes, get) => {
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await sleep(1000)) {
    const found = await get();
    if (found) return found;
  }
  throw new Error(`Too long: ${label}`);
};
try {
  await until('start', 0.5, () => fetch('http://127.0.0.1:4662/api/health').then((r) => r.ok, () => false));
  const p = await call('POST', '/projects', { name: 'Menu du jour', repositoryPath: repo });
  const at = `/projects/${p.id}`;
  const desk = () => call('GET', `${at}/desk`);

  // The idea, then the recap.
  const { id: chat } = await call('POST', `${at}/conversations`);
  const messages = async () => (await call('GET', `/conversations/${chat}`)).messages;
  const tell = async (content) => {
    say('OWNER', content);
    const n = (await messages()).length;
    await call('POST', `/conversations/${chat}/messages`, { content });
    await until('answer', 4, async () => (await messages()).length >= n + 2 && !(await messages()).some((m) => ['Queued', 'Running'].includes(m.run?.status)));
    say('ATLAS', (await messages()).at(-1).content.slice(0, 700));
  };
  await tell(`${rehearsal ? 'RECAP ' : ''}Je veux une petite page pour un restaurant : elle affiche le menu du jour lu dans un fichier, et le personnel change ce fichier à la main. Très simple, avec Node.js, sans aucune bibliothèque à installer.${all ? ' Le plan doit tenir en trois tâches au plus.' : ''}`);
  for (let turn = 0; !(await desk()).recap && turn < 3; turn++) await tell('Fais au plus simple pour tout le reste, je te fais confiance sur les détails : un seul restaurant, une seule langue, pas de comptes, utilisé sur un seul PC.');
  const { recap } = await desk();
  if (!check('a recap is proposed', !!recap)) throw new Error('no recap');
  say('RECAP', recap.content, '| documents:', recap.documents.join(', '));
  const items = await call('GET', `${at}/items`);
  await call('POST', `/recaps/${recap.id}/confirm`, { items: items.filter((i) => i.status === 'proposed' && i.kind !== 'question').map(({ id, text }) => ({ id, text })) });

  // The documents. Two at most, to spare the quota.
  const types = recap.documents.slice(0, 2);
  await call('POST', `${at}/documents/batch`, { types });
  await until('documents', 15, async () => {
    const { batch } = await desk();
    if (!batch) return true;
    for (const t of batch.left) {
      const { run } = await call('GET', `${at}/documents/${t}`);
      if (run && ['Failed', 'Interrupted'].includes(run.status)) throw new Error(`${t}: ${JSON.stringify(run)}`);
    }
  });
  check(`written in one go: ${types.join(', ')}`, true);

  // A remark on a passage.
  const url = `${at}/documents/${types[0]}`;
  const first = await call('GET', `${url}/versions/1`);
  const quote = first.content.split('\n').map((l) => l.trim()).find((l) => /^[A-ZÀ-Ü][^|*`#\[\]]{40,200}$/.test(l)) ?? first.content.split('\n').toSorted((a, b) => b.length - a.length)[0];
  say('REMARK on', quote);
  await call('POST', `${url}/versions/1/comments`, { quote, comment: 'Ajoute ici que la page doit rester lisible sur un téléphone de 360 pixels de large.' });
  await call('POST', `${url}/versions/1/comments/send`, {});
  const second = await until('new version', 8, async () => {
    const d = await call('GET', url);
    if (['Failed', 'Interrupted'].includes(d.run?.status)) throw new Error(JSON.stringify(d.run));
    return d.run?.status === 'Completed' && call('GET', `${url}/versions/2`).catch(() => null);
  });
  check('the remark is applied', /360/.test(second.content));
  check('the rest is kept', second.content.length > first.content.length * 0.8);

  // Approving the last one brings the plan.
  for (const [i, t] of types.entries()) for (const step of ['submit', 'approve']) await call('POST', `${at}/documents/${t}/versions/${i ? 1 : 2}/${step}`);
  const plan = await until('plan', 12, async () => {
    const x = await call('GET', `${at}/plan`);
    if (['Failed', 'Interrupted'].includes(x.run?.status)) throw new Error(JSON.stringify(x.run));
    return x.tasks.length && x;
  });
  check('the plan came by itself', true);
  for (const t of plan.tasks) say(`  T-${t.number} [${t.agent}] ${t.title} <- ${t.dependsOn.map((id) => plan.tasks.find((x) => x.id === id)?.number).join(',')}`);
  const proposed = plan.proposedChecks;
  say('CHECKS', JSON.stringify(proposed));
  check('it proposes checks', !!proposed?.checks.length);
  // These run on this PC with the owner's rights: only the plain ones.
  const plain = (c) => !c || /^(npm (ci|install|i|test|run [\w:-]+)( --[\w-]+)*|node --(test|check)[ \w./*-]*|node --version|echo [\w ]+)$/.test(c) || (rehearsal && c === 'exit 0');
  if (!check('the commands are plain ones', !proposed || (plain(proposed.setupCommand) && proposed.checks.every((c) => plain(c.command))))) throw new Error('not run');
  if (all) {
    // The owner edits the plan before approving it: work for both agents, and two last tasks that write at the same place.
    const mine = plan.tasks.filter((t) => t.agent !== 'owner');
    const change = async (t, body) => Object.assign(t, await call('PATCH', `/tasks/${t.id}`, { version: t.version, ...body }));
    await change(mine.at(-1), { agent: 'codex', acceptanceCriteria: [...mine.at(-1).acceptanceCriteria, 'Les tests existants passent toujours.'] });
    const last = mine.filter((t) => !mine.some((x) => x.dependsOn.includes(t.id)));
    for (const [agent, line] of [['claude', 'Ouvert de midi à 14 h, du lundi au samedi.'], ['codex', 'Le pain et l’eau sont offerts.']]) {
      plan.tasks.push(await call('POST', `${at}/tasks`, {
        title: `${rehearsal ? 'COMMUN ' : ''}Une phrase sous le titre : ${line}`, agent, dependsOn: last.map((t) => t.id),
        description: `Juste après le grand titre de la page, et avant tout le reste, ajoute un seul paragraphe avec ce texte exact : « ${line} »`,
        acceptanceCriteria: [`La page affiche « ${line} » juste sous le grand titre`, 'Un test le vérifie'],
      }));
    }
    check('both agents have work', ['claude', 'codex'].every((a) => plan.tasks.some((t) => t.agent === a)));
    const refused = await call('POST', `/tasks/${mine[0].id}/launch`, { version: mine[0].version, model: null, effort: null, timeoutMinutes: 5 }).then(() => '', (e) => e.message);
    check('nothing can start before the plan is approved', refused.includes('pas approuvée'));
  }
  await call('POST', `${at}/plan/approve`, { tasks: plan.tasks.map(({ id, version }) => ({ id, version })), start: true, ...(proposed && { checksRunId: proposed.runId }) });

  // The owner answers, Atlas leads.
  const news = async () => (await messages()).filter((m) => m.role === 'atlas' && !m.run && /T-\d+/.test(m.content));
  const agentTasks = plan.tasks.filter((t) => t.agent !== 'owner').length;
  const seen = new Set();
  const contradicted = new Set();
  await until('news', all ? 90 : 30, async () => {
    for (const q of await call('GET', `/commands?projectId=${p.id}`)) {
      const ok = /^(npm (test|install|run [\w:-]+)|node --(test|check)[ \w./*-]*|mkdir [\w ./-]+)$/.test(q.command);
      say(`ASKED ${q.command} | ${q.warnings.join(' ')} -> ${ok ? 'once' : 'refuse'}`);
      await call('POST', `/commands/${q.id}/answer`, ok ? { answer: 'once' } : { answer: 'refuse', note: 'Pas nécessaire : vérifie avec « npm test » ou « node --test ».' }).catch((e) => say(e.message));
    }
    for (const t of (await call('GET', `${at}/plan`)).tasks.filter((x) => x.agent === 'owner' && x.status === 'Ready')) {
      say(`OWNER TASK T-${t.number} ${t.title}`);
      await call('POST', `/tasks/${t.id}/answer`, { version: t.version, answer: 'Oui, au plus simple.' });
    }
    if (!all) return (await news()).length >= Math.min(wanted, agentTasks);
    const { work, conflicts, problems } = await call('GET', `${at}/autopilot`);
    for (const c of conflicts) {
      contradicted.add(c.taskNumber);
      const now = `T-${c.taskNumber} ${c.files.map((x) => x.path).join(', ')} ${c.result ?? (c.solving ? 'an agent is on it' : 'waiting')}`;
      if (!seen.has(now)) say(`CONFLICT ${now}`, c.question ?? c.error ?? '');
      seen.add(now);
      if (c.question && !c.solving) await call('POST', `/tasks/${c.taskId}/conflict`, { version: (await call('GET', `/tasks/${c.taskId}`)).task.version, instructions: 'Garde les deux phrases, une par ligne, les horaires en premier.' }).catch((e) => say(e.message));
    }
    for (const x of problems) if (!seen.has(x.reason)) {
      seen.add(x.reason);
      say('PROBLEM', x.reason);
    }
    return work.filter((w) => !w.problem && !w.conflict).length === agentTasks;
  });
  for (const m of await news()) say('NEWS', m.content);
  const state = await call('GET', `${at}/autopilot`);
  say('STATE', JSON.stringify(state).slice(0, 900));
  check('a first task is finished, checked and combined', state.work.some((w) => !w.problem));
  check('the main branch did not move', git('rev-parse', 'main') === main && git('status', '--porcelain') === '');
  if (all) {
    check('two finished tasks contradicted each other', contradicted.size > 0);
    const states = async () => (await call('GET', `${at}/plan`)).tasks;
    check('no task is done before a review', (await states()).filter((t) => t.agent !== 'owner').every((t) => t.status !== 'Done'));
    for (const t of (await states()).filter((x) => x.agent !== 'owner')) {
      const r = await call('GET', `/tasks/${t.id}/review`);
      const passed = r.checks.length > 0 && r.checks.every((c) => c.run?.status === 'Passed');
      check(`T-${t.number}: its checks passed on the commit under review`, passed);
      if (passed) await call('POST', `/tasks/${t.id}/review`, { version: r.task.version, commit: r.commit, result: 'Approved', criteria: r.task.acceptanceCriteria.map(() => ({ verdict: 'met', note: 'Accepté par l’essai automatique, d’après les vérifications.' })) });
    }
    check('every task is done', (await states()).every((t) => t.status === 'Done'));
    const { branch } = await call('GET', `${at}/autopilot`);
    git('merge', '-q', '--no-edit', branch);
    say('MERGED BY THE OWNER', git('log', '--oneline', '-1'), '|', git('ls-files').replaceAll('\n', ', '));
    check('nothing is left out of the owner’s branch', git('status', '--porcelain') === '');
    // What the owner has at the end: it must work there, with nothing lost in the conflict.
    for (const command of [proposed.setupCommand, ...proposed.checks.map((c) => c.command)].filter(Boolean)) {
      const r = spawnSync(command, { cwd: repo, shell: true, encoding: 'utf8', timeout: 180_000, windowsHide: true });
      if (!check(`on the owner’s branch: ${command}`, r.status === 0)) say(r.stdout.slice(-1500), r.stderr.slice(-1500));
    }
    if (rehearsal) check('the merged work holds both versions', git('show', 'main:commun.txt').split('\n').length === 2);
    else for (const words of ['Ouvert de midi à 14 h, du lundi au samedi.', 'Le pain et l’eau sont offerts.']) check(`the merged work holds « ${words} »`, git('grep', '-hI', '').includes(words));
    say('EXPORT', JSON.stringify(await call('POST', `${at}/export`)));
    say('METRICS', JSON.stringify(await call('GET', `/metrics?projectId=${p.id}`).catch(() => null)).slice(0, 600));
  }
} catch (e) {
  console.error(e, log.slice(-1500));
  process.exitCode = 1;
} finally {
  // Atlas stops the agents it started, then leaves.
  await call('POST', '/runtime/pause', {}).catch(() => {});
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(api.pid), '/T', '/F']);
  else api.kill();
  say(`left in ${temp}`);
}
