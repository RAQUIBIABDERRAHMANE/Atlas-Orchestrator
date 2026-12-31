// A whole project that Atlas leads from the chat: recap, documents, remarks, plan, commands to allow, checks, refusal, one merge.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export async function pilotChecks({ page, base, repo: other, check, shot }) {
  const repo = path.join(path.dirname(other), 'pilote');
  mkdirSync(repo);
  writeFileSync(path.join(repo, 'README.md'), '# Pilote\n');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['commit', '-qm', 'init']]) git(...args);
  const main = git('rev-parse', 'main');
  const call = async (method, url, body) => {
    const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const visible = (locator, timeout = 40_000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
  const gone = (locator, timeout = 40_000) => locator.first().waitFor({ state: 'detached', timeout }).then(() => true, () => false);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const dialog = page.getByRole('dialog');
  const project = await call('POST', '/projects', { name: 'Mené par Atlas' });
  const chat = `/projects/${project.id}/chat`;
  const visited = new Set();
  const track = (frame) => frame === page.mainFrame() && visited.add(new URL(frame.url()).pathname);
  const card = (name) => page.getByRole('region', { name: 'À toi de jouer' }).getByRole('listitem', { name, exact: true });
  const button = (where, name) => where.getByRole('button', { name, exact: true });
  const message = page.getByRole('textbox', { name: 'Message à Atlas' });
  const thread = page.getByRole('list', { name: 'Messages' });

  /** The page of the island, as the Windows application shows it. */
  const island = async (size) => {
    const p = await page.context().browser().newPage();
    await p.addInitScript(() => {
      window.asked = [];
      window.__TAURI_INTERNALS__ = { invoke: async (name, args) => void window.asked.push([name, args]) };
    });
    await p.goto(`${base}/island`);
    await visible(p.locator(`[data-island="${size}"]`));
    return p;
  };

  await page.goto(base + chat);
  page.on('framenavigated', track);
  await message.fill('RECAP de mon idée');
  await message.press('Enter');
  const recap = card('Voici ce que j’ai compris');
  check('pilot: Atlas says what it understood', await visible(recap.getByText('gérer des recettes')));
  check('pilot: nothing else is offered before the answer', !(await card('À confirmer').count()) && !(await page.getByText(/Étape suivante/).count()));
  await shot('pilot-recap');
  await button(recap, 'Corriger').click();
  await recap.getByRole('textbox', { name: 'Ce qui n’est pas juste' }).fill('RECAP pour deux personnes');
  await button(recap, 'Envoyer la correction').click();
  check('pilot: a correction gives a new recap', await visible(recap.getByText('RECAP pour deux personnes')));
  await button(recap, 'C’est bien ça').click();

  const documents = card('Les documents de ce projet');
  check('pilot: the documents follow the recap', await visible(documents.getByText('Architecture')));
  await shot('pilot-documents');
  await button(documents, 'Tout rédiger (2)').click();
  const [prd, architecture] = [card('PRD à relire'), card('Architecture à relire')];
  check('pilot: one click writes both', (await visible(prd.getByRole('cell', { name: 'Marcher hors ligne' }))) && (await visible(architecture.getByRole('cell', { name: 'Marcher hors ligne' }))));

  await prd.getByRole('cell', { name: 'Marcher hors ligne' }).selectText();
  await prd.getByRole('textbox', { name: 'Ta remarque sur ce passage' }).fill('Dis combien de temps');
  check('pilot: the passage stays while writing', await prd.getByRole('form', { name: 'Nouvelle remarque' }).getByText('Marcher hors ligne').isVisible());
  await shot('pilot-remark');
  await button(prd, 'Ajouter la remarque').click();
  await visible(prd.getByRole('list', { name: 'Tes remarques' }));
  await prd.getByRole('heading', { name: 'Document de démonstration' }).selectText();
  await prd.getByRole('textbox', { name: 'Ta remarque sur ce passage' }).fill('Autre titre');
  await button(prd, 'Ajouter la remarque').click();
  await button(prd, 'Envoyer mes 2 remarques à Atlas').click();
  const changed = prd.getByRole('region', { name: 'Ce qui a changé' });
  check('pilot: the new version shows what changed', await visible(changed.getByText(/Remarque : Dis combien de temps/)));
  await shot('pilot-changes');
  await button(prd, 'Approuver').click();
  await gone(prd);
  await button(architecture, 'Approuver').click();

  const plan = card('Plan à approuver');
  check('pilot: the plan comes by itself', await visible(plan.getByRole('listitem', { name: /Créer la base/ })));
  check('pilot: it proposes checks', await plan.getByRole('list', { name: 'Vérifications proposées' }).getByText('exit 0').isVisible());
  // The fake agent asks for a command when the task says so.
  const tasks = (await call('GET', `/projects/${project.id}/plan`)).tasks;
  const base0 = tasks.find((t) => t.title === 'Créer la base');
  await button(plan.getByRole('listitem', { name: /Créer la base/ }), 'Modifier T-' + base0.number).click();
  await dialog.getByRole('textbox', { name: 'Titre' }).fill('Créer la base AUTORISE');
  await button(dialog, 'Enregistrer').click();
  await gone(dialog);
  await shot('pilot-plan');
  const waiting = await island('item');
  check('pilot: the island shows a question first, with its answers', await visible(button(waiting, 'Répondre autrement…')));
  // The questions of the other projects come before it too.
  const proposed = waiting.getByRole('region', { name: /Plan/ });
  for (let turn = 0; turn < 10 && !(await proposed.count()); turn++) {
    await waiting.waitForTimeout(1200);
    await button(waiting, 'Plus tard').last().click();
    await waiting.waitForTimeout(500);
  }
  check('pilot: the island shows the plan to approve', await visible(waiting.getByRole('region', { name: /Plan/ }).getByRole('button', { name: 'Ouvrir' })));
  await waiting.close();
  await button(plan, 'Approuver et démarrer').click();

  const pilot = card('Atlas mène le projet');
  check('pilot: a missing folder is asked here', await visible(pilot.getByRole('textbox', { name: 'Dossier du projet' })));
  await pilot.getByRole('textbox', { name: 'Dossier du projet' }).fill(repo);
  await button(pilot, 'Utiliser ce dossier').click();
  check('pilot: the folder is accepted', await gone(pilot.getByRole('textbox')));
  const mine = card('Tes décisions pour avancer');
  await mine.getByRole('textbox').fill('Un VPS en France');
  await button(mine, 'Répondre et terminer').click();

  const command = card(`Commande demandée pour T-${base0.number}`);
  check('pilot: the agent starts by itself and asks for its command', await visible(command.getByText('npm install left-pad')));
  check('pilot: a plain warning comes with it', await command.getByText('Attention :').first().isVisible());
  check('pilot: the agent is shown as waiting', await visible(page.getByRole('listitem', { name: `Agent sur T-${base0.number}` }).getByText('Attend ton accord')));
  await shot('pilot-command');
  await button(command, 'Autoriser une fois').click();
  await page.waitForTimeout(500);
  check('pilot: once means once', await visible(command.getByText('npm install left-pad')));
  await button(command, 'Refuser').click();
  await command.getByRole('textbox', { name: 'Ce que l’agent doit faire à la place' }).fill('Fais sans');
  await button(command, 'Refuser la commande').click();
  check('pilot: the agent goes on after the answer', await gone(command));

  const last = tasks.find((t) => t.title === 'Afficher les recettes');
  const done = (n) => thread.getByText(new RegExp(`T-${n} .*`)).first();
  check('pilot: Atlas tells each result in the chat', (await visible(done(base0.number))) && (await visible(done(last.number), 60_000)));
  check('pilot: the report is a quotation', await visible(thread.getByRole('blockquote').getByText(/Critères vérifiés/)));
  await visible(pilot.getByText(/2 à relire/));
  await shot('pilot-news');
  check('pilot: nothing was accepted without the owner', (await call('GET', `/projects/${project.id}/plan`)).tasks.filter((t) => t.status === 'In Review').length === 2);
  check('pilot: the main folder did not move', git('rev-parse', 'main') === main && git('status', '--porcelain') === '');
  await button(pilot, 'Pause').click();
  check('pilot: it can be paused here', await visible(pilot.getByText('Projet en pause')));
  await button(pilot, 'Reprendre').click();
  await visible(button(pilot, 'Pause'));

  const accept = async (t) => {
    await button(page.getByRole('region', { name: 'À toi de jouer' }).getByRole('listitem', { name: new RegExp(`^T-${t.number} `) }), 'Relire et décider').click();
    await dialog.getByRole('region', { name: /Changements de/ }).waitFor();
    await dialog.getByRole('textbox', { name: 'Pourquoi tu acceptes quand même' }).fill('Projet de démonstration');
    await button(dialog, 'Accepter le travail').click();
    await dialog.getByText(/Il reste à intégrer/).waitFor();
    const text = await dialog.innerText();
    await button(dialog, 'Fermer').click();
    return text;
  };
  const first = await accept(last);
  check('pilot: accepted work built on unread work says so', first.includes(`contient aussi T-${base0.number}`) && !first.includes('Fusionne-le'));
  await accept(base0);
  const merge = card('Travail accepté, à intégrer');
  check('pilot: one button takes everything', (await visible(merge.getByRole('list', { name: 'Travail prêt' }))) && (await merge.getByRole('list', { name: 'Travail prêt' }).getByRole('listitem').count()) === 2);
  // On GitHub, the request comes first. Nothing is sent here.
  git('remote', 'add', 'origin', 'https://github.com/exemple/demo.git');
  await page.evaluate(() => dispatchEvent(new Event('focus')));
  const alert = page.getByRole('alertdialog');
  await button(merge, 'Ouvrir une demande sur GitHub').click();
  check('pilot: it says where the work would go before sending it', await visible(alert.getByText(/exemple\/demo/)));
  await shot('pilot-pull');
  await button(alert, 'Annuler').click();
  await shot('pilot-merge');
  git('remote', 'remove', 'origin');
  await button(merge, 'Fusionner dans main').click();
  await button(alert, 'Fusionner').click();
  check('pilot: a card that is out of date merges nothing', (await visible(page.getByText(/Quelque chose a changé depuis l’affichage/))) && git('rev-parse', 'main') === main);
  await gone(button(merge, 'Ouvrir une demande sur GitHub'));
  await button(merge, 'Fusionner dans main').click();
  await button(alert, 'Fusionner').click();
  check('pilot: accepted work is merged', (await visible(card('Travail intégré'))) && git('rev-parse', 'main') !== main && git('status', '--porcelain') === '');
  check(`pilot: no other page was needed (${[...visited].join(' ')})`, [...visited].every((p) => p === chat));
  page.off('framenavigated', track);

  // A command allowed for good can be withdrawn, and the cards fit a small dark screen.
  const again = await call('POST', `/projects/${project.id}/tasks`, { title: 'AUTORISE encore', agent: 'claude', acceptanceCriteria: ['ok'] });
  await call('POST', `/projects/${project.id}/plan/approve`, { tasks: [{ id: again.id, version: again.version }] });
  const next = card(`Commande demandée pour T-${again.number}`);
  await visible(next);
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'dark'));
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await visible(next);
  await shot('pilot-mobile-dark');
  check('pilot: the cards fit a phone', await fits());
  await page.setViewportSize(size);
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'light'));
  await page.reload();
  const isle = await island('command');
  check('pilot: the island shows the whole command and its warning', (await visible(isle.getByText('npm install left-pad'))) && (await visible(isle.getByText(/Installe des bibliothèques/))));
  check('pilot: it asks for a window of its size', await isle.evaluate(() => window.asked.some(([name, a]) => name === 'island_size' && a.width > 500 && a.height > 150)));
  await button(next, 'Toujours autoriser cette commande').click();
  check('pilot: answered on the website, it goes away from the island', await gone(isle.locator('[data-island="command"]')));
  // A question of Atlas, answered from the island.
  const questions = async () => (await call('GET', '/attention')).filter((a) => a.kind === 'question');
  const [asked] = await questions();
  if (asked?.question.options.length) {
    await isle.waitForTimeout(1000);
    await button(isle, asked.question.options[1]).first().click();
    let left = true;
    for (let i = 0; i < 60 && left; i++) {
      await isle.waitForTimeout(500);
      left = (await questions()).some((a) => a.question.id === asked.question.id);
    }
    check('pilot: a question is answered from the island', !left);
  }
  await isle.close();
  check('pilot: allowed for good, it is not asked again', (await gone(next)) && (await visible(thread.getByText(/AUTORISE encore/))));
  await page.goto(`${base}/projects/${project.id}/settings`);
  const allowed = page.getByRole('list', { name: 'Commandes toujours autorisées' });
  check('pilot: the settings list it', await visible(allowed.getByText('npm install left-pad')));
  await shot('pilot-settings');
  await button(allowed, 'Retirer l’autorisation : npm install left-pad').click();
  check('pilot: an authorisation can be withdrawn', await visible(page.getByText('Aucune pour le moment.')));
}
