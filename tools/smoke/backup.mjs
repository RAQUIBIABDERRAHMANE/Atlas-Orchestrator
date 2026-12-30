// Backup, export and restore from the pages, with Atlas opening again by itself.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

export async function backupChecks({ page, base, check, see, shot }) {
  const api = async (method, url, body) => (await fetch(`${base}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const { id } = await api('POST', '/projects', { name: 'Avant la sauvegarde', description: 'Doit revenir.' });
  await page.goto(`${base}/projects/${id}/settings`);
  await page.getByRole('button', { name: 'Exporter', exact: true }).click();
  const written = page.getByText(/fichiers écrits/).locator('..').locator('code');
  await written.waitFor();
  const folder = await written.textContent();
  check('an export says where it is, and it is there', existsSync(path.join(folder, 'LISEZ-MOI.md')) && readdirSync(folder).includes('historique.md'));
  await page.getByText('Exporter le projet').scrollIntoViewIfNeeded();
  await shot('export');

  await page.goto(`${base}/settings`);
  const list = page.getByRole('list', { name: 'Sauvegardes' });
  check('the copy of the day is already there', await list.getByText(/Automatique/).waitFor().then(() => true, () => false));
  await page.getByRole('button', { name: 'Sauvegarder maintenant' }).click();
  check('a copy on demand is confirmed', (await see('Sauvegarde faite')) && (await list.getByText(/Faite par toi/).first().waitFor().then(() => true, () => false)));
  await page.getByRole('button', { name: 'Sauvegarder maintenant' }).scrollIntoViewIfNeeded();
  await shot('backups');
  await api('POST', '/projects', { name: 'Après la sauvegarde' });

  const button = list.getByRole('button', { name: /Restaurer la sauvegarde du .*Faite par toi/ }).first();
  await button.click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Annuler' }).click();
  await dialog.waitFor({ state: 'detached' });
  check('nothing happens when the owner cancels', (await api('GET', '/projects')).some((p) => p.name === 'Après la sauvegarde'));
  await button.click();
  await dialog.waitFor();
  await shot('restore');
  await dialog.getByRole('button', { name: 'Restaurer' }).click();
  await page.waitForURL(`${base}/`, { timeout: 60_000 });
  const names = (await api('GET', '/projects')).map((p) => p.name);
  check('Atlas opens again by itself with the chosen data', names.includes('Avant la sauvegarde') && !names.includes('Après la sauvegarde'));
  await page.goto(`${base}/executions`);
  check('it is paused and says why', await see('Données restaurées. Vérifie tes projets, puis reprends.'));
  await shot('restored');
  await page.goto(`${base}/settings`);
  check('the data from before are kept too', await list.getByText(/Avant une restauration/).waitFor().then(() => true, () => false));
  await page.goto(`${base}/journal`);
  check('the journal says it', await page.locator('[data-slot=timeline]').getByText('Données restaurées').first().waitFor().then(() => true, () => false));
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${base}/settings`);
  await list.waitFor();
  check('backups fit a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Sauvegarder maintenant' }).scrollIntoViewIfNeeded();
  await shot('backups-mobile');
}
