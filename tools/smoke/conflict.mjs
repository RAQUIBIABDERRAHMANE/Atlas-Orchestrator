// Two finished tasks that change the same file: Atlas gives the conflict to an agent, asks the owner what it cannot decide, and shows what was kept.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export async function conflictChecks({ page, base, repo: other, check, shot }) {
  const repo = path.join(path.dirname(other), 'conflit');
  mkdirSync(repo);
  writeFileSync(path.join(repo, 'README.md'), '# Conflit\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['commit', '-qm', 'init']]) git(...args);
  const main = git('rev-parse', 'main');
  const call = async (method, url, body) => {
    const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const visible = (locator, timeout = 60_000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
  const gone = (locator, timeout = 60_000) => locator.first().waitFor({ state: 'detached', timeout }).then(() => true, () => false);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const button = (where, name) => where.getByRole('button', { name, exact: true });
  const { id, version } = await call('POST', '/projects', { name: 'Deux tâches, un fichier', repositoryPath: repo });
  await call('PATCH', `/projects/${id}`, { version, checks: [{ name: 'Tests', command: 'exit 0', isolated: false }] });
  const tasks = [];
  for (const title of ['COMMUN CHOIX accueil', 'COMMUN CHOIX menu']) tasks.push(await call('POST', `/projects/${id}/tasks`, { title, agent: 'claude', acceptanceCriteria: ['ok'] }));
  await call('POST', `/projects/${id}/plan/approve`, { tasks: tasks.map((t) => ({ id: t.id, version: t.version })), start: true });
  await page.goto(`${base}/projects/${id}/chat`);

  const card = page.getByRole('region', { name: 'À toi de jouer' }).getByRole('listitem', { name: /^Conflit de T-/ });
  check('conflict: Atlas gives it to an agent by itself', await visible(page.getByRole('list', { name: 'Messages' }).getByText(/est prête, mais contredit/)));
  check('conflict: the agent asks the owner when it cannot keep both', await visible(card.getByText('garder la version de T-1 ou celle de T-2 ?')));
  check('conflict: the card names the file', await card.getByText('commun.txt').first().isVisible());
  check('conflict: an answer is needed', await button(card, 'Répondre et continuer').isDisabled());
  await shot('conflict-question');
  await button(card, 'Je m’en occupe').click();
  check('conflict: it says how to settle it by hand', await card.getByText('git merge atlas/ensemble').isVisible());
  await shot('conflict-by-hand');
  await button(card, 'J’ai réglé le conflit').click();
  check('conflict: nothing is taken for solved too early', await visible(page.getByText(/ne contient pas encore l’autre travail/)));
  await button(card, 'Revenir').click();
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  check('conflict: the card fits a phone', await fits());
  await shot('conflict-mobile');
  await page.setViewportSize(size);
  await card.getByRole('textbox', { name: 'Ta réponse' }).fill('Garde les deux');
  await button(card, 'Répondre et continuer').click();
  check('conflict: the solution is checked, then joined', await visible(page.getByRole('list', { name: 'Messages' }).getByText(/le conflit est réglé dans commun\.txt/)));
  check('conflict: the card leaves', await gone(card));
  check('conflict: both versions are in the combined branch', git('show', 'atlas/ensemble:commun.txt').split('\n').length === 2);
  check('conflict: the main branch did not move', git('rev-parse', 'main') === main && git('status', '--porcelain') === '');

  const { autopilot } = await call('GET', `/projects/${id}/desk`);
  const solved = autopilot.work.at(-1);
  await page.goto(`${base}/projects/${id}/tasks/${solved.taskId}/review`);
  const panel = page.getByRole('region', { name: `Par rapport à T-${solved.taskNumber} avant` });
  check('conflict: the review shows what was kept next to both versions', (await visible(panel.getByRole('region', { name: 'Changements de commun.txt' }))) && (await visible(page.getByRole('region', { name: 'Par rapport à l’autre travail' }).getByRole('region', { name: 'Changements de commun.txt' }))));
  await shot('conflict-review');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'dark'));
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await visible(panel);
  check('conflict: the review fits a phone', await fits());
  await shot('conflict-review-mobile-dark');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'light'));
  await page.setViewportSize(size);
}
