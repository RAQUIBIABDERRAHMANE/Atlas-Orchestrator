// Files and screenshots: chosen, pasted, dropped, seen by Atlas, joined to a task.
export async function filesChecks({ page, base, repo, check, shot }) {
  const call = async (method, url, body) => (await page.request.fetch(`${base}/api${url}`, { method, data: body })).json();
  const visible = (locator, timeout = 20_000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
  const gone = (locator) => locator.first().waitFor({ state: 'detached', timeout: 20_000 }).then(() => true, () => false);
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const project = await call('POST', '/projects', { name: 'Fichiers dans le chat', repositoryPath: repo });
  const task = await call('POST', `/projects/${project.id}/tasks`, { title: 'Refaire l’accueil', agent: 'claude', acceptanceCriteria: ['comme la maquette'] });
  await page.goto(`${base}/projects/${project.id}/chat`);
  const message = page.getByRole('textbox', { name: 'Message à Atlas' });
  await message.waitFor();
  const picture = await page.screenshot({ clip: { x: 0, y: 0, width: 640, height: 400 } });
  const waiting = page.getByRole('list', { name: 'Fichiers à envoyer' });
  const sent = page.getByRole('list', { name: 'Fichiers joints' });
  const send = page.getByRole('button', { name: 'Envoyer', exact: true });
  const input = page.locator('input[type=file]');

  await input.setInputFiles([
    { name: 'maquette.png', mimeType: 'image/png', buffer: picture },
    { name: 'reglages.env', mimeType: 'text/plain', buffer: Buffer.from('DB_PASSWORD=azerty1234\n') },
    { name: 'programme.exe', mimeType: 'application/octet-stream', buffer: Buffer.from([77, 90, 0, 0, 255, 0]) },
    { name: 'gros.log', mimeType: 'text/plain', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 97) },
  ]);
  check('files: a chosen image is shown before it is sent', await visible(waiting.getByRole('link', { name: /maquette\.png/ })));
  check('files: a password is pointed out', await visible(page.getByText('« reglages.env » semble contenir un mot de passe')));
  check('files: a program is refused, with the reason', await visible(waiting.getByText('Format non pris en charge')));
  check('files: a file too big is refused, with the reason', await visible(waiting.getByText('Trop gros : 5 Mo au maximum.')));
  await shot('files-draft');
  for (const name of ['reglages.env', 'programme.exe', 'gros.log']) await page.getByRole('button', { name: `Retirer ${name}` }).click();
  check('files: what is taken out leaves', await gone(page.getByText('semble contenir un mot de passe')));
  await send.click();
  check('files: a message can be a picture alone', await visible(sent.getByRole('img', { name: 'maquette.png' })));
  check('files: Atlas sees the picture', await visible(page.getByText(`Vu : image/png ${picture.length}.`)));
  check('files: nothing waits any more', (await waiting.count()) === 0);
  check('files: the picture loads', await sent.getByRole('img').evaluate((i) => i.decode().then(() => i.naturalWidth === 640, () => false)));

  // As the browser does it for a screenshot, for copied text, and for files from a folder.
  const hand = (kind, files, text) =>
    page.evaluate(
      ([kind, files, text]) => {
        const data = new DataTransfer();
        for (const f of files) data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
        if (text) data.setData('text/plain', text);
        if (kind === 'paste') document.querySelector('textarea[aria-label="Message à Atlas"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        else for (const type of ['dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
      },
      [kind, files, text],
    );
  const shotFile = { name: 'image.png', type: 'image/png', data: picture.toString('base64') };
  await hand('paste', [shotFile], 'texte copié dans Word');
  await hand('paste', [shotFile]);
  check('files: a screenshot can be pasted', await visible(waiting.getByRole('link', { name: /^capture-\d{6}\.png/ })));
  check('files: copied text stays text', (await waiting.getByRole('listitem').count()) === 1);
  await hand('drop', [{ name: 'erreur.log', type: '', data: Buffer.from('Erreur : pas de base').toString('base64') }]);
  check('files: a file can be dropped on the page', await visible(waiting.getByRole('link', { name: /erreur\.log/ })));
  await message.fill('Voici l’erreur');
  await message.press('Enter');
  check('files: they go with the message', await visible(sent.getByRole('link', { name: /erreur\.log/ })));
  check('files: the last ones stay in Atlas’s sight', await visible(page.getByText(`Vu : image/png ${picture.length}.`).nth(1)));
  await shot('files-chat');

  await page.getByRole('button', { name: 'Joindre à une tâche' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('T-1 Refaire l’accueil').click();
  await shot('files-attach');
  await dialog.getByRole('button', { name: 'Joindre', exact: true }).click();
  check('files: a file of the chat can be joined to a task', await gone(dialog));
  await page.goto(`${base}/projects/${project.id}/tasks/${task.id}`);
  const ofTask = page.getByRole('list', { name: 'Fichiers de la tâche' });
  check('files: the task shows it', await visible(ofTask.getByRole('link', { name: /maquette\.png/ })));
  await input.setInputFiles([{ name: 'juste.log', mimeType: 'text/plain', buffer: Buffer.alloc(5 * 1024 * 1024, 97) }]);
  check('files: one of 5 MB passes', await visible(ofTask.getByRole('link', { name: /juste\.log/ })));
  await shot('files-task');
  await page.getByRole('button', { name: 'Retirer juste.log' }).click();
  check('files: one can be taken back from a task', await gone(ofTask.getByRole('link', { name: /juste\.log/ })));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/projects/${project.id}/chat`);
  await sent.first().waitFor();
  check('files: the chat fits a phone', await fits());
  await shot('files-mobile');
  await page.setViewportSize({ width: 1360, height: 850 });
}
