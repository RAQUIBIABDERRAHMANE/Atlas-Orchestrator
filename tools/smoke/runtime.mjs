// Phase 4 in the browser: launching, following, stopping and relaunching fake agents on a throwaway repository.
export async function runtimeChecks({ page, base, repo, check, see, shot }) {
  const call = async (method, url, body) => {
    const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const visible = (locator) => locator.first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const dialog = page.getByRole('dialog');
  const alert = page.getByRole('alertdialog');

  const project = await call('POST', '/projects', { name: 'Application de recettes', repositoryPath: repo });
  const add = (title, agent) => call('POST', `/projects/${project.id}/tasks`, { title, agent, acceptanceCriteria: ['« npm test » réussit'], description: 'Décrit le travail attendu.' });
  const tasks = [await add('PAUSE Écrire la page COMMUN', 'claude'), await add('REFUS BAVARD COMMUN', 'codex'), await add('LENT Importer les recettes', 'claude')];
  await call('POST', `/projects/${project.id}/plan/approve`, { tasks: tasks.map(({ id, version }) => ({ id, version })) });
  const home = `${base}/projects/${project.id}`;

  await page.goto(`${base}/agents`);
  await page.getByRole('button', { name: 'Vérifier' }).first().click();
  check('an agent can be checked', await visible(page.getByText('Installé : Version 2.1.358')));
  await page.getByRole('button', { name: 'Vérifier' }).nth(1).click();
  check('the Codex sandbox is tested', await visible(page.getByText('Isolation : Vérifiée')));
  check('Antigravity is shown as not integrated', await visible(page.getByText('Pas encore intégré')));
  await page.getByText('Ce qu’Atlas sait en faire').first().click();
  await shot('agents');

  await page.goto(`${home}/tasks/list`);
  const row = (n) => page.getByRole('listitem', { name: new RegExp(`^T-${n} `) });
  await page.getByRole('button', { name: 'Lancer les tâches prêtes (3)' }).click();
  await dialog.getByText('T-3 LENT').click();
  await shot('launch-group');
  await dialog.getByRole('button', { name: 'Lancer (2)' }).click();
  check('several ready tasks start together', await visible(page.getByText('2 tâches lancées')));
  check('the menu shows agents at work', await visible(page.getByRole('navigation', { name: 'Navigation principale' }).getByText(/au travail/)));
  const status = (n, name) => visible(row(n).getByRole('button', { name: new RegExp(`Statut de T-${n}\\b`) }).filter({ hasText: name }));
  check('statuses change without a reload', (await status(1, 'En revue')) && (await status(2, 'En revue')));

  await row(3).getByRole('link').click();
  await page.getByRole('button', { name: 'Lancer l’agent' }).click();
  check('the launch says where the work starts', await visible(dialog.getByText('Crée une copie de travail à partir de la branche main')));
  await dialog.getByRole('textbox', { name: 'Consignes pour cette tentative' }).fill('Commence par la lecture.');
  await shot('launch');
  await dialog.getByRole('button', { name: 'Lancer', exact: true }).click();
  await page.waitForURL(/\/executions\/[0-9a-f-]{36}$/);
  const log = page.getByRole('log');
  check('the log is live', await visible(log.getByText('git status --short')));
  await shot('execution-running');
  await page.goto(base);
  check('home shows the agent at work', await visible(page.getByRole('heading', { name: 'Agents au travail' })));
  await page.goBack();
  await page.getByRole('button', { name: 'Arrêter' }).click();
  await alert.getByRole('button', { name: 'Arrêter' }).click();
  check('an agent can be stopped', await visible(page.getByText('Arrêtée à ta demande.')));
  check('its files are kept', await visible(page.getByRole('list', { name: 'Fichiers modifiés' }).getByText('partiel.txt')));
  check('a stopped task can run again', await visible(page.getByRole('button', { name: 'Relancer l’agent' })));
  await page.getByRole('textbox', { name: 'Chercher' }).fill('commence');
  await log.getByText('git status --short').waitFor({ state: 'detached' });
  check('the log can be searched', await visible(log.getByText('Je commence.')));
  await shot('execution-stopped');

  await page.goto(`${base}/executions`);
  const items = page.getByRole('listitem', { name: /tentative/ });
  await items.first().waitFor();
  check('all attempts are listed', (await items.count()) === 3);
  await shot('executions');
  await page.getByRole('button', { name: /État/ }).click();
  await page.getByRole('option', { name: 'Arrêtée' }).click();
  await page.waitForFunction(() => document.querySelectorAll('main li[aria-label*=tentative]').length === 1);
  check('attempts can be filtered', true);
  await page.getByRole('button', { name: /État/ }).click();
  await page.getByRole('option', { name: 'Tous' }).click();
  await items.nth(2).waitFor();
  await page.getByRole('link', { name: /REFUS BAVARD/ }).click();
  check('a refusal is shown', await visible(page.getByText(/^Action refusée/)));
  check('a report is marked as unchecked', await see('Atlas ne l’a pas vérifié'));
  check('keys are hidden in the log', (await visible(log.getByText('[masqué]'))) && !(await log.innerText()).includes('sk-aaaa'));
  await shot('execution');
  const execution = page.url();

  await page.goto(`${base}/executions`);
  await page.getByRole('button', { name: 'Tout mettre en pause' }).click();
  await dialog.getByRole('textbox', { name: 'Raison' }).fill('Je relis le travail');
  await shot('pause');
  await dialog.getByRole('button', { name: 'Mettre en pause' }).click();
  check('everything can be paused', (await visible(page.getByText('Tout est en pause depuis'))) && (await visible(page.getByText('Je relis le travail'))));
  await page.goto(`${home}/tasks/${tasks[2].id}`);
  await page.getByRole('button', { name: 'Relancer l’agent' }).click();
  check('a launch warns about the pause', await visible(dialog.getByText('Atlas est en pause')));
  await dialog.getByRole('button', { name: 'Lancer', exact: true }).click();
  check('a waiting attempt says why', await visible(page.getByText('Atlas est en pause.')));
  await page.getByRole('button', { name: 'Arrêter' }).click();
  await alert.getByRole('button', { name: 'Arrêter' }).click();
  await page.getByRole('button', { name: 'Relancer l’agent' }).waitFor();
  await page.goto(`${home}/tasks/${tasks[2].id}`);
  await page.getByRole('heading', { name: 'Travail des agents' }).waitFor();
  check('a task lists its attempts', (await page.getByRole('listitem', { name: /tentative/ }).count()) === 2);
  await shot('task-attempts');
  await page.goto(`${base}/executions`);
  await page.getByRole('button', { name: 'Reprendre' }).click();
  check('and resumed', await visible(page.getByRole('button', { name: 'Tout mettre en pause' })));

  await page.goto(`${home}/git`);
  check('the Git page says what waits to be merged', await visible(page.getByRole('heading', { name: 'Travail accepté, à intégrer' })));
  check('a possible conflict is shown', await visible(page.getByText('Conflit possible avec T-2')));
  await shot('git');
  await page.getByRole('button', { name: 'Retirer la copie' }).first().click();
  check('removing a copy says what is lost', await visible(alert.getByText('avec les fichiers que Git ignore')));
  const copies = await page.locator('main section').count();
  await alert.getByRole('button', { name: 'Retirer' }).click();
  await page.waitForFunction((n) => document.querySelectorAll('main section').length === n - 1, copies);
  check('a copy can be removed', true);
  await page.goto(`${home}/agents`);
  check('a project shows the work of each agent', await visible(page.getByText('2 tâches de ce projet')));

  await page.evaluate(() => localStorage.setItem('boardui:theme', 'dark'));
  await page.goto(execution);
  await log.waitFor();
  await shot('execution-dark');
  await page.goto(`${base}/settings`);
  await page.getByRole('textbox', { name: 'Sessions simultanées' }).waitFor();
  await shot('settings-dark');
  await page.goto(`${home}/tasks/${tasks[2].id}`);
  await page.getByRole('button', { name: 'Relancer l’agent' }).click();
  await dialog.getByRole('textbox', { name: 'Consignes pour cette tentative' }).waitFor();
  await shot('launch-dark');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'light'));
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  for (const [name, url] of [['execution', execution], ['executions', `${base}/executions`], ['git', `${base}/git`], ['agents', `${base}/agents`], ['task-attempts', `${home}/tasks/${tasks[2].id}`]]) {
    await page.goto(url);
    await page.getByRole('main').getByText(/Claude Code|Codex|T-\d/).locator('visible=true').first().waitFor();
    await shot(`${name}-mobile`);
    check(`${name} fits a phone`, await fits());
  }
  await page.setViewportSize(size);
}
