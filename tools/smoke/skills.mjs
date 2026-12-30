// The skills page with a home and a "GitHub" of its own: one from this PC, one from a link, one written here. Then an agent reads them.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** Before Atlas starts. */
export function prepareSkills(home, github) {
  const skill = (folder, name, text) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: ${text}\n---\n\nMéthode de ${name}.\n`);
  };
  skill(path.join(home, '.claude/skills/relecture'), 'relecture', 'Quand il faut relire un texte avant de le livrer.');
  skill(path.join(home, '.codex/skills/accessibilite'), 'accessibilite', 'Quand la tâche touche une page que des personnes utilisent au clavier.');
  const repo = path.join(github, 'auteur/methodes.git');
  skill(path.join(repo, 'skills/tests'), 'tests', 'Quand la tâche demande des tests.');
  writeFileSync(path.join(repo, 'skills/tests/lancer.sh'), 'echo ok\n');
  skill(path.join(repo, 'skills/design'), 'design', 'Quand la tâche dessine une page.');
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-qm', 'init']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
}

export async function skillsChecks({ page, base, repo, check, shot }) {
  const visible = (locator) => locator.first().waitFor().then(() => true, () => false);
  const call = async (method, url, body) => (await page.request.fetch(`${base}/api${url}`, { method, data: body })).json();
  const installed = page.getByRole('region', { name: 'Compétences installées' });
  const card = (name) => installed.getByRole('listitem', { name, exact: true });
  const dialog = page.getByRole('dialog');

  await page.goto(base);
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Compétences' }).click();
  check('skills: the page says what to do first', await visible(page.getByText('Aucune pour l’instant')));
  await page.getByRole('button', { name: 'Ajouter relecture' }).click();
  check('skills: one of this PC is added', (await visible(card('relecture'))) && (await visible(page.getByRole('listitem', { name: 'relecture', exact: true }).getByText('Installée', { exact: true }))));

  await page.getByRole('button', { name: 'Écrire la mienne' }).click();
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  check('skills: a missing name is explained', await visible(dialog.getByText('Donne un nom.')));
  await dialog.getByRole('textbox', { name: 'Nom' }).fill('Commits clairs');
  await dialog.getByRole('textbox', { name: 'Quand l’utiliser' }).fill('À la fin de chaque tâche.');
  await dialog.getByRole('textbox', { name: 'Instructions' }).fill('Écris une phrase qui dit pourquoi.');
  await shot('skill-new');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  check('skills: one written here is added', await visible(card('Commits clairs')));
  await page.getByRole('button', { name: 'Modifier Commits clairs' }).click();
  await dialog.getByRole('textbox', { name: 'Quand l’utiliser' }).fill('Avant chaque commit.');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  check('skills: it can be changed', await visible(card('Commits clairs').getByText('Avant chaque commit.')));

  await page.getByRole('button', { name: 'Ajouter depuis GitHub' }).click();
  await dialog.getByRole('textbox', { name: 'Adresse' }).fill('https://gitlab.com/auteur/methodes');
  await dialog.getByRole('button', { name: 'Voir ce qu’il contient' }).click();
  check('skills: only GitHub addresses are accepted', await visible(dialog.getByText('Colle l’adresse d’une page de github.com')));
  await dialog.getByRole('textbox', { name: 'Adresse' }).fill('https://github.com/auteur/methodes');
  await dialog.getByRole('button', { name: 'Voir ce qu’il contient' }).click();
  check('skills: a download is shown before anything is installed', (await visible(dialog.getByText('Contient 1 programme : lancer.sh'))) && (await call('GET', '/skills')).length === 2);
  await dialog.getByText('Lire son contenu').last().click();
  check('skills: its text can be read', await visible(dialog.getByText('Méthode de tests.')));
  await shot('skill-github');
  await dialog.getByText('tests', { exact: true }).first().click();
  await dialog.getByRole('button', { name: 'Installer (1)' }).click();
  check('skills: the chosen one is installed, not the other', (await visible(card('tests'))) && (await card('design').count()) === 0);
  await shot('skills');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'dark'));
  await page.reload();
  await card('tests').waitFor();
  await shot('skills-dark');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'light'));

  const project = await call('POST', '/projects', { name: 'Avec méthode', repositoryPath: repo });
  const task = await call('POST', `/projects/${project.id}/tasks`, { title: 'COMPETENCE Écrire la page', agent: 'claude', acceptanceCriteria: ['ok'] });
  await call('POST', `/projects/${project.id}/plan/approve`, { tasks: [{ id: task.id, version: task.version }] });
  const { version } = (await call('GET', `/tasks/${task.id}`)).task;
  let e = await call('POST', `/tasks/${task.id}/launch`, { version, model: null, effort: null, timeoutMinutes: 5 });
  while (!e.endedAt) {
    await new Promise((r) => setTimeout(r, 200));
    e = await call('GET', `/executions/${e.id}`);
  }
  const read = readFileSync(path.join(e.workspacePath, 'lu.txt'), 'utf8');
  check('skills: an agent reads the three of them', e.status === 'Completed' && ['relecture', 'Commits clairs', 'tests'].every((n) => read.includes(`name: ${n}`) || read.includes(`name: "${n}"`)));
  check('skills: they never enter the project', !existsSync(path.join(e.workspacePath, '.atlas-skills')) && e.files.every((f) => !f.path.includes('atlas-skills')));
  await page.goto(`${base}/executions/${e.id}`);
  await page.getByText(/^Sources transmises/).click();
  check('skills: the attempt says which ones it had', await visible(page.getByText('Compétence : Commits clairs')));

  await page.goto(`${base}/skills`);
  await page.getByRole('button', { name: 'Retirer tests' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Retirer' }).click();
  await card('tests').waitFor({ state: 'detached' });
  check('skills: one can be removed', (await call('GET', '/skills')).length === 2);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await card('relecture').waitFor();
  await shot('skills-mobile');
  check('skills fits a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1360, height: 850 });
}
