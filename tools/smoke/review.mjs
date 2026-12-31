// Phase 5 in the browser: changes, checks, corrections, refusal, acceptance and the list of what waits.
import { writeFileSync } from 'node:fs';
import path from 'node:path';

export async function reviewChecks({ page, base, repo, check, shot }) {
  const call = async (method, url, body) => {
    const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const visible = (locator) => locator.first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
  const alert = page.getByRole('alertdialog');
  const main = page.getByRole('main');
  const project = await call('POST', '/projects', { name: 'Carnet de voyage', repositoryPath: repo });
  const home = `${base}/projects/${project.id}`;

  await page.goto(`${home}/settings`);
  await page.getByRole('button', { name: 'Ajouter une vérification' }).click();
  await page.getByRole('textbox', { name: 'Commande de la vérification 1' }).fill('echo %PATH%');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('an incomplete check is refused next to its fields', await visible(page.getByText('Donne un nom à chaque vérification.')));
  await page.getByRole('textbox', { name: 'Nom de la vérification 1' }).fill('Tests');
  await page.getByRole('textbox', { name: 'Commande de la vérification 1' }).fill('node -e "console.log(\'4 tests réussis\')"');
  await page.getByRole('button', { name: 'Ajouter une vérification' }).click();
  await page.getByRole('textbox', { name: 'Nom de la vérification 2' }).fill('Types');
  await page.getByRole('textbox', { name: 'Commande de la vérification 2' }).fill('node -e "console.log(\'page.ts : type inconnu\');process.exit(2)"');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('checks are saved', await visible(page.getByText('Projet enregistré')));
  await shot('project-checks');

  const add = (title) => call('POST', `/projects/${project.id}/tasks`, { title, agent: 'claude', acceptanceCriteria: ['La page affiche les étapes', 'Les tests passent'] });
  const tasks = [await add('Afficher les étapes'), await add('Importer les photos')];
  await call('POST', `/projects/${project.id}/plan/approve`, { tasks: tasks.map(({ id, version }) => ({ id, version })) });
  const work = async (t) => {
    const { version } = (await call('GET', `/tasks/${t.id}`)).task;
    const e = await call('POST', `/tasks/${t.id}/launch`, { version, model: null, effort: null, timeoutMinutes: 5 });
    for (;;) {
      const now = await call('GET', `/executions/${e.id}`);
      if (now.endedAt) return now;
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  const first = await work(tasks[0]);

  await page.goto(base);
  const waiting = page.getByRole('list', { name: 'À traiter' });
  check('home lists work to review', await visible(waiting.getByRole('link', { name: /Afficher les étapes/ })));
  await shot('attention');
  await waiting.getByRole('link', { name: /Afficher les étapes/ }).click();
  await page.getByRole('link', { name: 'Relire le travail' }).click();
  await page.waitForURL(/\/review$/);
  const url = page.url();
  const changes = page.getByRole('region', { name: /Changements de/ });
  check('the changes are shown line by line', await visible(changes.getByRole('cell', { name: /Ajouté : \d{13}/ })));
  check('the report is marked as unchecked', await visible(page.getByText('Atlas ne l’a pas vérifié')));
  await page.getByRole('button', { name: 'Lancer les vérifications' }).click();
  const item = (name) => page.getByRole('list', { name: 'Vérifications' }).getByRole('listitem', { name });
  check('a check passes', await visible(item('Tests').getByText('Réussie')));
  check('a failed check shows its output', (await visible(item('Types').getByText('Échec'))) && (await visible(item('Types').getByText('page.ts : type inconnu'))));
  await page.getByRole('button', { name: 'Lancer les vérifications' }).waitFor();
  await shot('review');
  await page.getByRole('button', { name: 'Accepter le travail' }).click();
  check('incomplete work needs a reason', await visible(page.getByText('Explique pourquoi tu acceptes malgré ce qui manque.').last()));
  await page.getByRole('button', { name: 'Demander des corrections' }).click();
  check('corrections need an explanation', await visible(page.getByText(/^Explique ce qui ne va pas/)));
  const verdict = async (text, value) => {
    // A list closes when the page scrolls: let the changes load, then bring the field into view. If the page still moves, open it again.
    await changes.waitFor();
    const field = page.getByRole('button', { name: new RegExp(text) });
    const pick = () => page.getByRole('option', { name: value, exact: true }).click({ timeout: 5000 });
    await field.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await field.click();
    await pick().catch(async () => {
      if (!(await page.getByRole('listbox').count())) await field.click();
      await pick();
    });
    await page.getByRole('listbox').waitFor({ state: 'detached' });
  };
  await verdict('La page affiche', 'Rempli');
  await verdict('Les tests passent', 'Non rempli');
  await page.getByRole('textbox', { name: 'Ce qui manque : Les tests passent' }).fill('un type est faux');
  await page.getByRole('textbox', { name: 'Ton retour' }).fill('Corrige le type dans page.ts.');
  await shot('review-decision');
  await page.getByRole('button', { name: 'Demander des corrections' }).click();
  check('corrections send the task back', (await visible(page.getByRole('status').getByText('En cours'))) && (await visible(page.getByRole('listitem', { name: 'Revue 1' }))));
  await page.goto(home);
  check('the project says what to restart', await visible(page.getByRole('list', { name: 'À traiter' }).getByText('Tu as demandé des corrections')));

  const second = await work(tasks[0]);
  check('the agent receives the feedback', second.prompt.includes('Corrige le type dans page.ts.'));
  const settings = await call('GET', `/projects/${project.id}`);
  await call('PATCH', `/projects/${project.id}`, { version: settings.version, checks: [settings.checks[0]] });
  await page.goto(url);
  await page.getByRole('button', { name: /Changements à afficher/ }).click();
  await page.getByRole('option', { name: 'Depuis la revue 1' }).click();
  check('only what changed since the last review can be shown', await visible(changes.getByText('Supprimé :')));
  await page.getByRole('button', { name: 'Lancer les vérifications' }).click();
  await item('Tests').getByText('Réussie').waitFor();
  // Something left in the copy is not part of what is reviewed.
  writeFileSync(path.join(second.workspacePath, 'oubli.txt'), 'x');
  await page.reload();
  check('files outside the commit are pointed out', await visible(page.getByText(/La copie contient des modifications/)));
  await page.getByRole('button', { name: 'Annuler ces modifications' }).click();
  await alert.getByRole('button', { name: 'Annuler les modifications' }).click();
  await page.getByText(/La copie contient des modifications/).waitFor({ state: 'detached' });
  await page.goto(`${home}/tasks/list`);
  await page.getByRole('button', { name: /Statut de T-1\b/ }).click();
  await page.getByRole('option', { name: 'Terminée' }).click();
  await page.waitForURL(/\/review$/);
  check('finishing an agent’s task goes through its review', true);
  await verdict('La page affiche', 'Rempli');
  await verdict('Les tests passent', 'Rempli');
  check('nothing is missing any more', (await page.getByText('Pour accepter, il manque').count()) === 0);
  await page.getByRole('button', { name: 'Accepter le travail' }).click();
  check('accepted work says where to merge it', await visible(page.getByRole('link', { name: 'page Git du projet' })));
  await shot('review-done');
  await page.goto(`${home}/tasks/${tasks[0].id}`);
  check('the task keeps its reviews and its evidence', (await visible(page.getByRole('listitem', { name: 'Revue 2' }))) && (await visible(page.getByText(/^Preuve : Revue 2, commit/))));
  await shot('task-reviews');

  await work(tasks[1]);
  await page.goto(`${home}/tasks/${tasks[1].id}/review`);
  await page.getByRole('textbox', { name: 'Ton retour' }).fill('Mauvaise piste : lis les photos sans les copier.');
  await page.getByRole('button', { name: 'Refuser' }).click();
  await shot('review-refuse');
  // The status changes first; the answer comes once the copy is removed.
  const refused = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/review'));
  await alert.getByRole('button', { name: 'Refuser' }).click();
  check('refused work makes the task ready again', await visible(page.getByRole('status').getByText('Prête')));
  await refused;

  await page.evaluate(() => localStorage.setItem('boardui:theme', 'dark'));
  await work(tasks[1]);
  await page.goto(`${home}/tasks/${tasks[1].id}/review`);
  await changes.waitFor();
  await shot('review-dark');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'light'));
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  for (const [name, at] of [['review', page.url()], ['project-checks', `${home}/settings`], ['task-reviews', `${home}/tasks/${tasks[0].id}`], ['attention', base]]) {
    await page.goto(at);
    await main.getByText(/T-\d|Vérifications/).locator('visible=true').first().waitFor();
    if (name === 'review') await changes.waitFor();
    await shot(`${name}-mobile`);
    check(`${name} fits a phone`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.setViewportSize(size);
}
