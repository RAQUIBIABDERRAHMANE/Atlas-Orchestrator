// The whole path of a project without leaving the chat: questions, PRD, plan, an answer, an agent, its review.
import { execFileSync } from 'node:child_process';

export async function chatChecks({ page, base, repo, check, shot }) {
  const call = async (method, url, body) => {
    const r = await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(`${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const visible = (locator, timeout = 20_000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
  const gone = (locator) => locator.first().waitFor({ state: 'detached', timeout: 20_000 }).then(() => true, () => false);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const dialog = page.getByRole('dialog');
  const project = await call('POST', '/projects', { name: 'Tout depuis le chat', repositoryPath: repo });
  const chat = `/projects/${project.id}/chat`;
  // Every page shown from now on, to prove that none was needed besides the chat.
  const visited = new Set();
  const track = (frame) => frame === page.mainFrame() && visited.add(new URL(frame.url()).pathname);
  const card = (name) => page.getByRole('region', { name: 'À toi de jouer' }).getByRole('listitem', { name, exact: true });
  const button = (where, name) => where.getByRole('button', { name, exact: true });
  const message = page.getByRole('textbox', { name: 'Message à Atlas' });

  await page.goto(base + chat);
  page.on('framenavigated', track);
  await message.fill('On part sur SQLite, prépare le PRD');
  await message.press('Enter');

  const questions = card('Atlas a une question');
  check('chat: a question comes with a form', await visible(questions.getByRole('textbox')));
  check('chat: the PRD waits for a confirmed decision', await button(card('Étape suivante : PRD'), 'Rédiger : PRD').isDisabled());
  await shot('chat-cards');
  const typed = questions.getByRole('textbox');
  await typed.fill('Oui, mais plus tard');
  await button(card('À confirmer'), 'Tout confirmer (2)').click();
  check('chat: everything can be confirmed at once', await gone(card('À confirmer')));
  check('chat: a typed answer survives a refresh', (await typed.inputValue()) === 'Oui, mais plus tard');
  await button(questions, 'Non, pas maintenant').click();
  check('chat: a suggested answer fills the field', (await typed.inputValue()) === 'Non, pas maintenant');
  await button(questions, 'Envoyer ma réponse').click();
  check('chat: the answer is part of the conversation', await visible(page.getByRole('list', { name: 'Messages' }).getByText('→ Non, pas maintenant')));
  check('chat: an answered question leaves', await gone(questions));

  await button(card('Étape suivante : PRD'), 'Rédiger : PRD').click();
  const prd = card('PRD à relire');
  check('chat: one click writes the PRD here', await visible(prd.getByRole('cell', { name: 'Marcher hors ligne' })));
  await shot('chat-prd');
  await button(prd, 'Demander un changement').click();
  await prd.getByRole('textbox', { name: 'Ce qu’il faut changer' }).fill('Ajoute le mode avion');
  await button(prd, 'Envoyer à Atlas').click();
  check('chat: a change gives a new version', await visible(prd.getByText('Consignes : Ajoute le mode avion')));
  await button(prd, 'Modifier moi-même').click();
  await prd.getByRole('textbox', { name: 'Texte (Markdown)' }).fill('# PRD\n\nCorrigé à la main.');
  await button(prd, 'Enregistrer la version 3').click();
  check('chat: the owner can write it too', await visible(prd.getByText('Corrigé à la main.')));
  // Seen once on a very busy PC: this click had no effect. The cause is not proven; the requests of other tries were all accepted.
  await page.waitForTimeout(300);
  await button(prd, 'Approuver').click();
  check('chat: an approved PRD leaves', await gone(prd));

  await button(card('Étape suivante : le plan de tâches'), 'Préparer le plan de tâches').click();
  const plan = card('Plan à approuver');
  check('chat: the plan is shown here', await visible(plan.getByRole('listitem', { name: /Créer la base/ })));
  await plan.getByText('Contenu').first().click();
  await shot('chat-plan');
  await button(plan, 'Demander un changement').click();
  await plan.getByRole('textbox', { name: 'Ce qu’il faut changer' }).fill('PAUSE Plus court');
  await button(plan, 'Envoyer à Atlas').click();
  check('chat: planning is shown', await visible(page.getByText('Atlas prépare le plan.')));
  check('chat: the plan is rewritten, not doubled', (await visible(plan.getByText(/\(revu\)/))) && (await plan.getByRole('listitem').getByRole('checkbox').count()) === 3);
  await button(plan, 'Approuver sans démarrer').click();
  check('chat: an approved plan leaves', await gone(plan));

  const mine = card('Tes décisions pour avancer');
  await mine.getByRole('textbox').fill('Un VPS en France');
  await button(mine, 'Répondre et terminer').click();
  check('chat: an answered task leaves', await gone(mine));
  const ready = card('Prêt à démarrer');
  check('chat: the answer frees the next task', await visible(ready.getByRole('listitem', { name: /Créer la base/ })));
  await button(ready, 'Lancer l’agent').click();
  await dialog.getByRole('textbox', { name: 'Consignes pour cette tentative' }).fill('PAUSE');
  await button(dialog, 'Lancer').click();
  const running = page.getByRole('listitem', { name: /^Agent sur T-/ });
  check('chat: the agent is followed here', await visible(running));
  await running.getByText('Suivre son travail').click();
  check('chat: its log opens here', await visible(running.getByRole('log').getByText('Je commence.')));
  await shot('chat-agent');
  const review = page.getByRole('button', { name: 'Relire et décider' });
  check('chat: finished work asks for a review', await visible(review));
  await review.click();
  await dialog.getByRole('region', { name: /Changements de/ }).waitFor();
  await shot('chat-review');
  await dialog.getByRole('textbox', { name: 'Pourquoi tu acceptes quand même' }).fill('Projet de démonstration');
  await button(dialog, 'Accepter le travail').click();
  check('chat: accepted work says where to merge it', await visible(dialog.getByText(/Fusionne-le ou envoie-le sur GitHub/)));
  await button(dialog, 'Fermer').click();
  const merge = card('Travail accepté, à intégrer');
  const tip = () => execFileSync('git', ['rev-parse', 'main'], { cwd: repo, encoding: 'utf8' }).trim();
  const [before, alert] = [tip(), page.getByRole('alertdialog')];
  await button(merge, 'Fusionner dans main').click();
  await visible(alert.getByText(/Rien n’est envoyé sur Internet/));
  await shot('chat-merge');
  await button(alert, 'Annuler').click();
  check('chat: nothing is merged without a yes', tip() === before);
  await button(merge, 'Fusionner dans main').click();
  await button(alert, 'Fusionner').click();
  const merged = card('Travail intégré');
  check('chat: accepted work is merged with a button', (await visible(merged)) && tip() !== before);
  check('chat: Atlas says it in the conversation', await visible(page.getByText(/J’ai fusionné/).first()));
  await button(merged, 'Annuler cette fusion').click();
  await button(alert, 'Annuler la fusion').click();
  check('chat: a merge can be taken back', (await visible(merge)) && tip() === before);
  await button(merge, 'Fusionner dans main').click();
  await button(alert, 'Fusionner').click();
  await visible(merged);
  check('chat: the last task can start', await visible(ready.getByRole('listitem', { name: /Afficher les recettes/ })));

  check(`chat: no other page was needed (${[...visited].join(' ')})`, [...visited].every((p) => p === chat));
  page.off('framenavigated', track);

  // An owner who refuses, and small or dark screens.
  await message.fill('Refais le PRD');
  await message.press('Enter');
  const update = button(card('Étape suivante : PRD'), 'Mettre à jour : PRD');
  await update.click();
  await button(prd, 'Refuser').click();
  await button(prd, 'Refuser la version').click();
  check('chat: a version can be refused', await gone(prd));
  check('chat: the approved one stays', (await call('GET', `/projects/${project.id}/documents`)).find((d) => d.type === 'prd').approvedNumber === 3);
  await call('POST', `/projects/${project.id}/tasks`, { title: 'Une tâche au nom assez long pour passer à la ligne', acceptanceCriteria: ['ok'] });
  await call('POST', `/projects/${project.id}/documents/architecture/versions`, { baseNumber: 0, content: `# Architecture\n\n| ${'colonne | '.repeat(9)}\n|${'---|'.repeat(9)}\n| ${'valeur | '.repeat(9)}` });
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'dark'));
  await page.reload();
  await visible(card('Architecture à relire').getByRole('cell'));
  await shot('chat-cards-dark');
  await page.evaluate(() => localStorage.setItem('boardui:theme', 'light'));
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await visible(card('Architecture à relire').getByRole('cell'));
  await shot('chat-cards-mobile');
  check('chat: the cards fit a phone', await fits());
  await page.setViewportSize(size);
}
