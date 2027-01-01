// Drives the app in a real browser with a throwaway database and a fake Claude Code: no quota, no real data.
// Uses its own ports and build folder, so it can run next to a live Atlas.
// Usage: node tools/smoke/web.mjs [folder for screenshots]
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import '../clean-types.mjs';
import { backupChecks } from './backup.mjs';
import { chatChecks } from './chat.mjs';
import { filesChecks } from './files.mjs';
import { conflictChecks } from './conflict.mjs';
import { pilotChecks } from './pilot.mjs';
import { reviewChecks } from './review.mjs';
import { languageChecks } from './languages.mjs';
import { motionChecks } from './motion.mjs';
import { runtimeChecks } from './runtime.mjs';
import { prepareSkills, skillsChecks } from './skills.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const shots = process.argv[2] && path.resolve(process.argv[2]);
if (shots) mkdirSync(shots, { recursive: true });
const temp = mkdtempSync(path.join(tmpdir(), 'atlas-smoke-'));
const [webPort, apiPort] = ['4650', '4660'];
const base = `http://127.0.0.1:${webPort}`;
const repo = path.join(temp, 'repo');
mkdirSync(repo);
writeFileSync(path.join(repo, 'README.md'), '# Démo\n');
for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@localhost', 'commit', '-qm', 'init']]) execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
const [skillsHome, github] = [path.join(temp, 'home'), path.join(temp, 'github')];
prepareSkills(skillsHome, github);
const env = {
  ...process.env,
  ATLAS_SKILLS_HOME: skillsHome,
  ATLAS_GITHUB_URL: github.replaceAll('\\', '/'),
  ATLAS_WEB_PORT: webPort,
  ATLAS_API_PORT: apiPort,
  ATLAS_DIST_DIR: '.next-smoke',
  ATLAS_DB_PATH: path.join(temp, 'atlas.sqlite'),
  ATLAS_CLAUDE_PATH: path.join(root, 'tools/fakes/claude.mjs'),
  ATLAS_CODEX_PATH: path.join(root, 'tools/fakes/codex.mjs'),
  ATLAS_WORKTREES_PATH: path.join(temp, 'worktrees'),
  ATLAS_LANGUAGE: 'fr',
};
const next = path.join(root, 'node_modules/next/dist/bin/next');
const processes = [];
const start = (cwd, args) => {
  const child = spawn(process.execPath, args, { cwd: path.join(root, cwd), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  child.log = '';
  child.stdout.on('data', (d) => (child.log += d));
  child.stderr.on('data', (d) => (child.log += d));
  processes.push(child);
  return child;
};
const check = (label, ok) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) process.exitCode = 1;
};

const ready = async () => {
  const deadline = Date.now() + 120_000;
  while (!(await fetch(`${base}/api/health`).then((r) => r.ok, () => false))) {
    if (Date.now() > deadline) throw new Error(`Atlas did not start:\n${processes.map((p) => p.log).join('\n')}`);
    await new Promise((r) => setTimeout(r, 300));
  }
};

/** Status of a request sent with chosen headers (fetch cannot set Host). */
const statusWith = (headers, method = 'GET') =>
  new Promise((resolve, reject) => http.request(`${base}/api/projects`, { method, headers }, (r) => (r.resume(), resolve(r.statusCode))).on('error', reject).end());

let browser;
run: try {
  for (const port of [webPort, apiPort]) {
    if (await fetch(`http://127.0.0.1:${port}`).then(() => true, () => false)) throw new Error(`Port ${port} is in use.`);
  }
  // Only for repeating a run when nothing in apps/web or packages/shared changed.
  const build = process.env.ATLAS_SMOKE_SKIP_BUILD ? { status: 0 } : spawnSync(process.execPath, [next, 'build'], { cwd: path.join(root, 'apps/web'), env, encoding: 'utf8' });
  if (build.status !== 0) throw new Error(`Build failed:\n${build.stdout}\n${build.stderr}`);
  const api = start('apps/api', ['--import', 'tsx', 'src/main.ts']);
  start('apps/web', [next, 'start', '-H', '127.0.0.1', '-p', webPort]);
  await ready();

  browser = await chromium.launch({ channel: process.env.ATLAS_SMOKE_BROWSER ?? 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1360, height: 850 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(30_000);
  const problems = [];
  const foreign = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${m.text()} ${m.location().url} (page ${page.url()})`));
  page.on('request', (r) => !r.url().startsWith(base) && !/^(data|blob):/.test(r.url()) && foreign.push(r.url()));
  const shot = async (name) => {
    if (!shots) return;
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  };
  // A refused form or move is an expected 400 or 409; Chrome logs it as a console error.
  const noErrors = () => {
    const unexpected = problems.filter((p) => !/status of (400|409)/.test(p));
    check(`no page errors ${unexpected.join(' | ')}`, unexpected.length === 0);
    if (unexpected.some((p) => /status of 5/.test(p))) for (const [i, p] of processes.entries()) {
      const lines = p.log.split('\n');
      const near = new Set(lines.flatMap((l, n) => (/ERROR|Failed to proxy|ECONN|Error:/.test(l) ? [n, n + 1, n + 2, n + 3, n + 4] : [])));
      console.log(`--- log ${i}\n${lines.filter((_, n) => near.has(n)).slice(-60).join('\n')}`);
    }
  };
  /** A page of the project that is in the menu « Plus ». */
  const more = async (name) => {
    await page.getByRole('navigation', { name: 'Pages du projet' }).getByRole('button', { name: 'Plus' }).click();
    await page.getByRole('menuitem', { name }).click();
  };
  const see = (text) => page.getByText(text).first().waitFor().then(() => true, () => false);

  const tools = { page, base, repo, check, see, shot };
  const runtime = () => runtimeChecks(tools);
  const review = () => reviewChecks(tools);
  // For working on one part alone.
  const fromChat = () => chatChecks(tools);
  const pilot = () => pilotChecks(tools);
  const conflict = () => conflictChecks(tools);
  const backup = () => backupChecks(tools);
  const skills = () => skillsChecks(tools);
  const motion = () => motionChecks({ ...tools, browser, shots });
  const files = () => filesChecks(tools);
  const only = { backup, files, skills, motion, pilot, conflict, runtime, review, chat: fromChat }[process.env.ATLAS_SMOKE_ONLY];
  if (only) {
    await only();
    // Atlas opens again in the middle of that one: requests fail meanwhile.
    if (only !== backup) noErrors();
    check(`no request leaves the PC ${foreign.join(' | ')}`, foreign.length === 0);
    break run;
  }

  check('local request accepted', (await statusWith({})) === 200);
  check('foreign Host refused through the web server', (await statusWith({ Host: 'evil.example' })) === 403);
  check('foreign Origin refused through the web server', (await statusWith({ Origin: 'https://evil.example' }, 'POST')) === 403);

  await page.goto(`${base}/projects`);
  check('empty list explains what to do', await see('Aucun projet pour l’instant'));
  await page.keyboard.press('Tab');
  check('first Tab reaches the skip link', await page.getByRole('link', { name: 'Aller au contenu' }).evaluate((e) => e === document.activeElement));
  await page.getByRole('button', { name: 'Nouveau projet' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').waitFor();
  await page.waitForFunction(() => document.querySelector('[role=dialog]')?.contains(document.activeElement)); // focus moves in just after it opens
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  check('dialog opens and closes from the keyboard', true);
  await page.getByRole('button', { name: 'Nouveau projet' }).click();
  await page.getByRole('button', { name: 'Créer le projet' }).click();
  check('missing name is explained next to the field', await see('Donne un nom au projet.'));
  await page.getByLabel('Nom').fill('Projet de démonstration');
  check('message disappears once corrected', (await page.getByText('Donne un nom au projet.').count()) === 0);
  await page.getByLabel('Description').fill('Vérifie le parcours complet de la phase 1.');
  await page.getByLabel('Dossier du dépôt').fill(repo);
  await shot('create');
  await page.getByRole('button', { name: 'Créer le projet' }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
  check('new project opens, repository detected', await see('Dépôt Git détecté'));
  await shot('project');

  await more('Réglages');
  await page.getByRole('button', { name: /Statut/ }).click();
  await page.getByRole('option', { name: 'Actif', exact: true }).click();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('edit is confirmed', await see('Projet enregistré'));
  await shot('project-settings');
  await page.getByRole('button', { name: 'Archiver' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Archiver' }).click();
  await page.getByRole('button', { name: 'Rouvrir le projet' }).click();
  await page.getByRole('button', { name: 'Archiver' }).waitFor();
  check('archive then reopen restores the status', await page.locator('header').getByText('Actif').isVisible());

  await page.goto(`${base}/settings`);
  await page.getByRole('textbox', { name: 'Sessions simultanées' }).fill('3');
  const pick = async (label, name) => {
    const field = page.getByRole('button', { name: label }).first();
    await field.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300); // lists close when the page scrolls
    await field.click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await page.getByRole('button', { name: /Modèle de Claude Code/ }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Modèle de Claude Code/ }).click();
  const names = await page.getByRole('option').allTextContents();
  check('Claude models show their versions', ['Sonnet 5.6', 'Sonnet 5.5', 'Sonnet 5', 'Opus 5.6', 'Fable 5.2', 'Haiku 5.5'].every((n) => names.includes(n)));
  await shot('models');
  await page.keyboard.press('Escape');
  await pick(/Modèle de Claude Code/, 'Haiku 4.5');
  check('the last model of the list can be chosen', await see('Haiku 4.5 n’a pas de réglage d’effort.'));
  check('an effort the model does not have is dropped', await page.getByRole('button', { name: /Effort de Claude Code/ }).filter({ hasText: 'Choix de l’agent' }).isVisible());
  await pick(/Modèle de Claude Code/, 'Fable 5.2');
  check('Fable says it may need credits', await see('Fable peut demander des crédits d’usage'));
  await pick(/Modèle de Claude Code/, 'Opus 5.6');
  await page.getByLabel('Dossier des copies de travail').fill('pas-absolu');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('relative path is refused', await see('Indique un chemin absolu'));
  await page.getByLabel('Dossier des copies de travail').fill('');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('settings are saved', await see('Réglages enregistrés'));
  await shot('settings');
  await page.reload();
  await page.getByRole('textbox', { name: 'Sessions simultanées' }).waitFor();
  check('the chosen version is kept', await page.getByRole('button', { name: /Modèle de Claude Code/ }).filter({ hasText: 'Opus 5.6' }).waitFor().then(() => true, () => false));
  check('settings survive a reload', (await page.getByRole('textbox', { name: 'Sessions simultanées' }).inputValue()) === '3');

  await page.goto(`${base}/journal`);
  check('journal lists the changes', await page.locator('[data-slot=timeline]').getByText('Réglages modifiés').waitFor().then(() => page.locator('[data-slot=timeline]').getByText('Projet rouvert').isVisible(), () => false));
  await shot('journal');

  // Phase 2: chat, decisions, documents.
  await page.goto(`${base}/projects`);
  await page.getByRole('link', { name: /Projet de démonstration/ }).click();
  const tabs = page.getByRole('navigation', { name: 'Pages du projet' });
  await more('Réglages');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await see('Projet enregistré');
  await tabs.getByRole('link', { name: 'Chat' }).click();
  const message = page.getByRole('textbox', { name: 'Message à Atlas' });
  await message.fill('PAUSE. On part sur SQLite, prépare le PRD');
  await message.press('Enter');
  check('chat shows that Atlas is working', await see('Atlas réfléchit'));
  check('chat answers', await see('Bien reçu.'));
  check('an image in an answer is not loaded', await see('[image non chargée'));
  check('sources are shown', await see('Aucune source transmise'));
  check('a decision waits for the owner', await see('La base est SQLite.'));
  await shot('chat');
  await page.getByRole('region', { name: 'À toi de jouer' }).getByRole('listitem').filter({ hasText: 'La base est SQLite.' }).getByRole('button', { name: 'Confirmer', exact: true }).first().click();
  check('a confirmed decision is listed', await see('Confirmé (1)'));
  await page.getByRole('textbox', { name: 'Ta réponse : Faut-il importer' }).fill('Non.');
  await page.getByRole('button', { name: 'Envoyer ma réponse' }).click();
  await page.getByText('Bien reçu.').nth(1).waitFor(); // one message at a time
  check('an answered question becomes a decision', await see('Confirmé (2)'));
  await message.fill('CRASH');
  await message.press('Enter');
  check('a failed answer is explained', await see('Échec.'));
  check('a failed answer can be retried', await page.getByRole('button', { name: 'Relancer' }).isVisible());

  await tabs.getByRole('link', { name: 'Documents' }).click();
  await page.getByRole('main').getByRole('link', { name: /^PRD/ }).click();
  await page.getByRole('button', { name: 'Faire rédiger par Atlas' }).click();
  await page.getByRole('textbox', { name: 'Consignes' }).fill('PAUSE');
  await page.getByRole('button', { name: 'Lancer la rédaction' }).click();
  check('drafting is shown', await see('Atlas rédige.'));
  check('the draft appears with its table', await page.getByRole('cell', { name: 'Marcher hors ligne' }).waitFor().then(() => true, () => false));
  await shot('document');
  await page.getByRole('button', { name: 'Envoyer en relecture' }).click();
  await page.getByRole('button', { name: 'Approuver' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
  check('approval is confirmed', await see('approuvé le'));
  await page.getByRole('button', { name: 'Modifier' }).click();
  await page.getByRole('textbox', { name: 'Texte (Markdown)' }).fill('# PRD\n\nPlus court.');
  await shot('editor');
  let asked = '';
  page.once('dialog', (d) => ((asked = d.message()), d.dismiss()));
  await tabs.getByRole('link', { name: 'Chat' }).click();
  check('leaving with unsaved text asks first', asked.includes('Abandonner') && (await page.getByRole('textbox', { name: 'Texte (Markdown)' }).inputValue()).includes('Plus court.'));
  await page.getByRole('button', { name: 'Enregistrer la version 2' }).click();
  check('an edit becomes version 2', await see('Plus court.'));
  await tabs.getByRole('link', { name: 'Documents' }).click();
  check('the approved version stays in force', await see('v1 reste en vigueur'));
  await shot('documents');

  // Phase 3: plan, approval, Kanban, milestones.
  await tabs.getByRole('link', { name: 'Tâches' }).click();
  await page.getByRole('button', { name: 'Faire proposer un plan' }).click();
  await page.getByRole('textbox', { name: 'Consignes' }).fill('PAUSE');
  await page.getByRole('button', { name: 'Lancer la proposition' }).click();
  check('planning is shown', await see('Atlas prépare le plan.'));
  check('the plan waits for approval', await page.getByText('Atlas a proposé 3 tâches').first().waitFor({ timeout: 30_000 }).then(() => true, () => false));
  check('the board shows what waits for approval', await page.getByText('3 tâches à approuver').waitFor().then(() => page.getByRole('group', { name: 'En réserve', exact: true }).getByRole('group', { name: /^T-1 / }).isVisible(), () => false));
  await shot('kanban-proposed');
  await page.getByRole('link', { name: 'Lire et choisir' }).click();
  const task = (n) => page.getByRole('listitem', { name: new RegExp(`^T-${n} `) });
  // Prerequisites are numbered first: T-1 hosting, T-2 database, T-3 display.
  await task(2).getByText('Contenu').click();
  check('a task shows what will be approved', await see('Créer la base : vérifié par un test'));
  await shot('plan');
  await page.getByRole('checkbox', { name: 'Choisir T-2' }).locator('xpath=ancestor-or-self::label').click();
  await page.getByRole('button', { name: 'Approuver la sélection (1)' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
  check('a task cannot be approved without its prerequisite', await see('T-2 dépend de T-1, qui n’est pas approuvée'));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Annuler' }).click();
  await page.getByText('3 tâches à approuver').click();
  await page.getByRole('button', { name: 'Approuver tout le plan' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
  const status = (n) => page.getByRole('button', { name: new RegExp(`Statut de T-${n}\\b`) });
  const has = (locator, text) => locator.filter({ hasText: text }).waitFor().then(() => true, () => false);
  check('the first task becomes ready', await has(status(1), 'Prête'));
  check('the next one waits', await has(status(2), 'À faire'));
  const setStatus = async (n, name) => {
    // A list closes when the page scrolls or when a closing dialog gives the focus back: let both settle first.
    await page.waitForFunction(() => !document.querySelector('[role=dialog], [role=alertdialog]'));
    await status(n).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const option = page.getByRole('option', { name, exact: true });
    // On a busy PC the focus can still come back late: the owner would click again.
    for (let turn = 0; turn < 3; turn++) {
      await status(n).click();
      if (await option.waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
    }
    await option.click();
  };
  await setStatus(1, 'Bloquée');
  await page.getByRole('button', { name: 'Bloquer la tâche' }).click();
  check('blocking needs a reason', await see('Indique ce qui bloque.'));
  await page.getByRole('textbox', { name: 'Ce qui bloque' }).fill('Accès manquant');
  await page.getByRole('button', { name: 'Bloquer la tâche' }).click();
  check('the reason is shown', await see('Bloquée : Accès manquant'));
  await setStatus(1, 'À faire');
  check('an unblocked task is checked again', await has(status(1), 'Prête'));

  await page.getByRole('link', { name: 'Kanban' }).click();
  const column = (name) => page.getByRole('group', { name, exact: true });
  const card = (n) => page.getByRole('group', { name: new RegExp(`^T-${n} `) });
  const drag = async (n, to) => {
    await page.waitForFunction(() => !document.querySelector('body > [style*="position: fixed"] .shadow-dropdown')); // the previous card has landed
    await card(n).getByRole('link').hover();
    // In the middle of the board, so that it does not scroll during the drag.
    await column(to).evaluate((e) => e.scrollIntoView({ inline: 'center', block: 'nearest' }));
    const from = await card(n).getByRole('link').boundingBox();
    const target = await column(to).boundingBox();
    await page.mouse.move(from.x + 30, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 });
    await page.mouse.move(target.x + target.width / 2, target.y + 90, { steps: 12 });
    await column(to).locator('[data-target]').waitFor(); // the column under the pointer is outlined
    await shot('kanban-drag');
    await page.mouse.up();
  };
  await card(1).waitFor();
  await shot('kanban');
  await drag(2, 'Prête');
  check('a refused drag is explained', await see('toutes ses dépendances sont terminées'));
  check('a refused card stays in place', await column('À faire').getByRole('group', { name: /^T-2 / }).isVisible());
  await drag(1, 'En cours');
  check('a drag moves the card', await column('En cours').getByRole('group', { name: /^T-1 / }).waitFor().then(() => true, () => false));
  await setStatus(1, 'En revue');
  await column('En revue').getByRole('group', { name: /^T-1 / }).waitFor();
  await setStatus(1, 'Terminée');
  await page.getByRole('button', { name: 'Terminer la tâche' }).click();
  check('finishing needs evidence', await see('Indique la preuve'));
  await page.getByText('Accepter sans preuve').click();
  await page.getByRole('textbox', { name: /Pourquoi/ }).fill('Vérifié à la main');
  await shot('done-dialog');
  await page.getByRole('button', { name: 'Terminer la tâche' }).click();
  check('the next task becomes ready', await column('Prête').getByRole('group', { name: /^T-2 / }).waitFor().then(() => true, () => false));

  await card(2).getByRole('link').click();
  await page.getByRole('button', { name: 'Modifier' }).click();
  await page.getByRole('textbox', { name: 'Description' }).fill('Base SQLite locale.');
  await shot('task-form');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('a changed task needs a new approval', await see('approuve-la de nouveau'));
  check('its history says why', await see('nouvelle approbation nécessaire'));
  await shot('task');

  await more('Jalons');
  await page.getByRole('button', { name: 'Modifier Version 1' }).click();
  await page.getByLabel('Date cible').fill('2020-01-31');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  check('a milestone keeps the exact date', await see('31 janvier 2020'));
  check('a missed date is shown', await see('Date dépassée'));
  await shot('milestones');
  await tabs.getByRole('link', { name: 'Vue d’ensemble' }).click();
  check('progress shows how it is counted', await see('1 terminée ÷ 3 tâches non annulées'));
  await shot('project-progress');
  await tabs.getByRole('link', { name: 'Tâches' }).click();
  await page.waitForURL(/\/tasks$/);
  const planUrl = page.url();
  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await task(1).waitFor();
  await page.getByRole('button', { name: 'Épic', exact: true }).click();
  await page.getByRole('textbox', { name: 'Titre' }).fill('Finitions');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  for (const title of ['Relire les textes', 'Choisir une icône']) {
    await page.getByRole('button', { name: 'Ajouter une tâche à Finitions' }).click();
    await page.getByRole('textbox', { name: 'Titre' }).fill(title);
    await page.getByRole('dialog').getByText('T-3 Afficher les recettes').click();
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }
  check('an added task keeps its dependency', await has(task(5), 'après T-3'));
  await page.getByRole('button', { name: 'Monter T-5' }).click();
  check('a task can be moved up', await page.waitForFunction(() => { const t = document.querySelector('main').innerText; return t.indexOf('T-5 ') < t.indexOf('T-4 '); }).then(() => true, () => false));
  await task(5).getByRole('link').click();
  await page.getByRole('button', { name: 'Supprimer' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Supprimer' }).click();
  await page.waitForURL(planUrl);
  check('after a deletion, the board opens', await card(4).waitFor().then(() => true, () => false));
  await page.goto(`${planUrl}/list`);
  await task(4).waitFor();
  check('a task can be deleted', (await task(5).count()) === 0);
  await page.getByRole('button', { name: 'Compléter avec Atlas' }).click();
  await page.getByRole('button', { name: 'Lancer la proposition' }).click();
  await see('Atlas a proposé 3 tâches');
  await page.getByRole('button', { name: 'Retirer la proposition' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Retirer' }).click();
  await see('Proposition retirée');
  await task(6).waitFor({ state: 'detached' });
  check('a proposal can be removed', (await task(4).count()) === 1);

  await runtime();
  await review();
  await fromChat();
  await pilot();
  await conflict();
  await skills();
  await files();
  await motion();

  const chatUrl = planUrl.replace(/tasks$/, 'chat');
  await page.goto(chatUrl);
  await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
  await see('Explique ton projet à Atlas');
  await page.getByRole('textbox', { name: 'Chercher dans les messages' }).fill('sqlite prepare');
  await page.locator('mark').first().waitFor();
  await shot('search');
  await page.getByRole('list', { name: 'Messages trouvés' }).getByRole('link').first().click();
  check('a search result opens its conversation', await see('Bien reçu.'));
  await page.goto(`${base}/conversations`);
  check('the old page of conversations leads to the projects', /\/projects$/.test(page.url()));
  await page.goto(`${base}/settings`);
  check('the pages over all projects are in the settings', await page.getByRole('main').getByRole('link', { name: /Exécutions/ }).isVisible().catch(() => false));
  await page.goto(chatUrl);
  await see('Bien reçu.');
  check('scripts in answers do not run', (await page.title()) !== 'pirate');

  await page.goto(base);
  await see('Projet de démonstration');
  await shot('home');
  await page.getByRole('button', { name: 'Passer au thème sombre' }).click();
  await page.getByRole('button', { name: 'Passer au thème clair' }).waitFor();
  await page.reload();
  check('dark theme is remembered', await page.evaluate(() => document.documentElement.classList.contains('dark')));
  await see('Projet de démonstration');
  await shot('home-dark');
  const contrast = await page.getByText(/non annulées?$/).first().evaluate((el) => {
    const luminance = (color) => {
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const text = luminance(getComputedStyle(el).color);
    const card = luminance(getComputedStyle(el.closest('section')).backgroundColor);
    return (Math.max(text, card) + 0.05) / (Math.min(text, card) + 0.05);
  });
  check(`dark secondary text is readable (${contrast.toFixed(1)}:1)`, contrast >= 4.5);
  await page.goto(planUrl);
  await page.getByText('T-1').first().waitFor();
  await shot('kanban-dark');
  await page.goto(base);
  await page.setViewportSize({ width: 390, height: 800 });
  await shot('home-mobile');
  await page.goto(chatUrl);
  await see('Bien reçu.');
  await shot('chat-mobile');
  check('chat fits a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const url of ['/', '/projects', '/skills', '/settings', '/journal']) {
    await page.goto(base + url);
    await page.waitForTimeout(400);
    check(`${url} fits a phone`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  for (const [name, url] of [['plan', `${planUrl}/list`], ['kanban', planUrl], ['milestones', planUrl.replace(/tasks$/, 'milestones')]]) {
    await page.goto(url);
    await page.getByText(name === 'milestones' ? 'Date cible' : 'T-1').first().waitFor();
    await shot(`${name}-mobile`);
    check(`${name} fits a phone`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await languageChecks({ ...tools, root, shots });
  noErrors();
  check(`no request leaves the PC ${foreign.join(' | ')}`, foreign.length === 0);

  // After the errors were counted: Atlas opens again in the middle, and requests fail meanwhile.
  await backup();

  api.kill();
  await new Promise((r) => api.once('exit', r));
  await page.goto(`${base}/projects`);
  check('a stopped API is explained', await see("L'API d'Atlas ne répond pas"));
  await page.goto(base);
  await see("L'API d'Atlas ne répond pas");
  check('home shows no endless loading', await page.waitForFunction(() => !document.querySelector('[role=status][aria-label=Chargement]'), null, { timeout: 10_000 }).then(() => true, () => false));
  await page.goto(`${base}/projects`);
  await see("L'API d'Atlas ne répond pas");
  start('apps/api', ['--import', 'tsx', 'src/main.ts']);
  await ready();
  await page.getByRole('button', { name: 'Réessayer' }).click();
  check('data is still there after a restart', await see('Projet de démonstration'));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  if (shots) await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {});
} finally {
  await browser?.close();
  await Promise.all(processes.map((p) => p.exitCode === null && p.signalCode === null && new Promise((r) => (p.once('exit', r), p.kill()))));
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
