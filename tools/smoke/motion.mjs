// The other parts run with reduced motion. Here everything moves: what arrives must arrive softly, end exactly in place and stay usable.
import path from 'node:path';

export async function motionChecks({ browser, base, check, shots }) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(30_000);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const call = async (method, url, body) => (await page.request.fetch(`${base}/api${url}`, { method, data: body })).json();
  const visible = (locator) => locator.first().waitFor().then(() => true, () => false);
  const frame = (name) => shots && page.screenshot({ path: path.join(shots, `motion-${name}.png`) });
  /** Records, frame by frame, how the first element that matches moves, from the moment it appears. */
  const watch = (selector) =>
    page.evaluate((s) => {
      window.seen = [];
      const until = performance.now() + 8000;
      let start = 0;
      const step = () => {
        const e = document.querySelector(s);
        if (e) {
          start ||= performance.now();
          const c = getComputedStyle(e);
          const t = new DOMMatrixReadOnly(c.transform);
          window.seen.push({ ms: performance.now() - start, opacity: Number(c.opacity), x: t.m41, y: t.m42 });
        }
        if (performance.now() < until && (!start || performance.now() - start < 1500)) requestAnimationFrame(step);
        else window.done = true;
      };
      window.done = false;
      requestAnimationFrame(step);
    }, selector);
  const seen = async () => {
    await page.waitForFunction(() => window.done);
    return page.evaluate(() => window.seen);
  };
  /** When it stopped moving, in ms. */
  const settled = (frames) => frames.find((f, i) => frames.slice(i).every((g) => g.opacity > 0.99 && Math.abs(g.x) < 0.5 && Math.abs(g.y) < 0.5))?.ms ?? Infinity;

  const project = await call('POST', '/projects', { name: 'Carnet de voyage' });
  await page.goto(`${base}/projects/${project.id}/chat`);
  const message = page.getByRole('textbox', { name: 'Message à Atlas' });
  const tall = (await message.boundingBox()).height;
  await message.fill('une\ndeux\ntrois\nquatre');
  check('motion: the message field grows with its text', (await message.boundingBox()).height > tall * 2);
  await message.fill('On part sur SQLite');
  await message.press('Enter');
  check('motion: the first answer comes', await visible(page.getByText('Bien reçu.')));
  await watch('ol[aria-label=Messages] > li:nth-child(3)');
  await message.fill('PAUSE Et la suite ?');
  await message.press('Enter');
  const arriving = await seen();
  check(`motion: a new message rises softly, then stays in place (${Math.round(settled(arriving))} ms)`, arriving[0].opacity < 1 && arriving[0].y > 1 && settled(arriving) < 700);
  await frame('chat-thinking');
  await page.getByText('Bien reçu.').nth(1).waitFor();
  await page.waitForTimeout(500);
  await frame('chat');
  check('motion: nothing stays hidden after it arrived', await page.evaluate(() => [...document.querySelectorAll('ol[aria-label=Messages] > li, section[aria-label="À toi de jouer"] > ul > li')].every((e) => getComputedStyle(e).opacity === '1' && !e.inert)));

  /** The least visible that the page itself gets, from now until `stop`. It arrives once: what changes in it must not play that again. */
  const dimmest = async (work) => {
    await page.evaluate(() => {
      window.dimmest = 1;
      window.dimming = true;
      const step = () => {
        for (const e of document.querySelectorAll('.enter-page')) window.dimmest = Math.min(window.dimmest, Number(getComputedStyle(e).opacity));
        if (window.dimming) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    await work();
    await page.waitForTimeout(400);
    return page.evaluate(() => ((window.dimming = false), window.dimmest));
  };
  const second = await call('POST', `/projects/${project.id}/conversations`);
  await call('POST', `/conversations/${second.id}/messages`, { content: 'Autre sujet : les cartes' });
  const list = page.getByRole('list', { name: 'Conversations', exact: true });
  await list.getByRole('link', { name: /Autre sujet/ }).waitFor();
  await page.waitForTimeout(500);
  check('motion: changing conversation does not play the page again', (await dimmest(async () => {
    await list.getByRole('link', { name: /Autre sujet/ }).click();
    await page.getByRole('list', { name: 'Messages' }).getByText('Autre sujet : les cartes').first().waitFor();
    await page.getByRole('button', { name: 'Nouvelle conversation' }).click();
    await visible(page.getByText('Explique ton projet à Atlas'));
    await list.getByRole('link', { name: /On part sur SQLite/ }).click();
    await page.getByText('Bien reçu.').nth(1).waitFor();
  })) === 1);
  check('motion: an answer does not play the page again', (await dimmest(async () => {
    await message.fill('PAUSE Une troisième chose');
    await message.press('Enter');
    await visible(page.getByText('Atlas réfléchit'));
    await page.getByText('Bien reçu.').nth(2).waitFor();
  })) === 1);
  await page.getByRole('textbox', { name: 'Chercher dans les messages' }).fill('SQLite');
  const hits = page.getByRole('list', { name: 'Messages trouvés' }).getByRole('link');
  await hits.first().waitFor();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await hits.last().click();
  check('motion: a message found in the open conversation comes into view', await page.waitForFunction(() => {
    const id = new URLSearchParams(location.search).get('m');
    const box = id && document.getElementById(`m${id}`)?.getBoundingClientRect();
    return box && box.top >= 0 && box.top < innerHeight;
  }, null, { timeout: 5000 }).then(() => true, () => false));
  await page.getByRole('textbox', { name: 'Chercher dans les messages' }).fill('');
  const confirm = page.getByRole('region', { name: 'À toi de jouer' }).getByRole('button', { name: 'Confirmer', exact: true }).first();
  await confirm.click();
  check('motion: a card can be used, then leaves', await visible(page.getByText(/Confirmé \(\d/)));

  await call('POST', `/projects/${project.id}/tasks`, { title: 'Dessiner la carte', acceptanceCriteria: ['ok'] });
  const journal = await call('POST', `/projects/${project.id}/tasks`, { title: 'Écrire le journal', acceptanceCriteria: ['ok'] });
  await call('POST', `/projects/${project.id}/tasks`, { title: 'Relire le journal', acceptanceCriteria: ['ok'], dependsOn: [journal.id] });
  const tabs = page.getByRole('navigation', { name: 'Pages du projet' });
  await watch('nav[aria-label="Pages du projet"] a[aria-current=page] span[aria-hidden]');
  await tabs.getByRole('link', { name: 'Tâches' }).click();
  await page.waitForURL(/\/tasks$/);
  const line = await seen();
  check('motion: the mark of the open tab glides', line.some((f) => Math.abs(f.x) > 5) && Math.abs(line.at(-1).x) < 0.5);
  await page.getByRole('button', { name: 'Approuver tout le plan' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approuver' }).click();
  const column = (name) => page.getByRole('group', { name, exact: true });
  await column('Prête').getByRole('group', { name: /^T-1 / }).waitFor();
  await page.waitForFunction(() => !document.querySelector('[role=alertdialog]'));
  // A list closes when the page moves under it, and the cards are still arriving: open it again.
  const status = page.getByRole('button', { name: /Statut de T-1\b/ });
  const pick = () => page.getByRole('option', { name: 'En cours', exact: true }).click({ timeout: 5000 });
  await status.click();
  await pick().catch(async () => {
    if (!(await page.getByRole('listbox').count())) await status.click();
    await pick();
  });
  await page.waitForTimeout(80);
  await frame('kanban');
  await column('En cours').getByRole('group', { name: /^T-1 / }).waitFor();
  await page.waitForTimeout(900);
  const [box, home] = [await column('En cours').getByRole('group', { name: /^T-1 / }).boundingBox(), await column('En cours').boundingBox()];
  check('motion: a card that glided ends inside its column', box.x >= home.x && box.x + box.width <= home.x + home.width + 1);

  /** Drags a card, then says where it was drawn in each frame after it was let go: the card itself, and the one that followed the pointer. */
  const drag = async (n, to) => {
    // The board may have been scrolled sideways to reach the last card.
    await page.evaluate(() => document.querySelectorAll('.overflow-x-auto').forEach((e) => e.scrollTo(0, 0)));
    await page.waitForTimeout(100);
    const link = page.getByRole('group', { name: new RegExp(`^T-${n} `) }).getByRole('link');
    const [from, target] = [await link.boundingBox(), await column(to).boundingBox()];
    await page.mouse.move(from.x + 30, from.y + 8);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 20, { steps: 4 });
    await page.mouse.move(target.x + target.width / 2, target.y + 90, { steps: 12 });
    if (!(await column(to).locator('[data-target]').waitFor({ timeout: 5000 }).then(() => true, () => false))) {
      await frame(`lost-${n}`);
      check(`motion: T-${n} follows the pointer to « ${to} »`, false);
    }
    await page.evaluate((card) => {
      window.path = [];
      const start = performance.now();
      const step = () => {
        const middle = (e) => e && e.getBoundingClientRect().x + e.getBoundingClientRect().width / 2;
        window.path.push({ card: middle(document.querySelector(`[aria-label^="${card} "] > div`)), held: middle(document.querySelector('.shadow-dropdown.p-3')) });
        if (performance.now() - start < 1600) requestAnimationFrame(step);
        else window.pathDone = true;
      };
      window.pathDone = false;
      requestAnimationFrame(step);
    }, `T-${n}`);
    await page.mouse.up();
    await page.waitForFunction(() => window.pathDone);
    return page.evaluate(() => window.path);
  };
  const inside = async (name) => {
    const box = await column(name).boundingBox();
    return (x) => x === undefined || x === null || (x >= box.x && x <= box.x + box.width);
  };
  const goes = await drag(2, 'En cours');
  const [there, ready] = [await inside('En cours'), await inside('Prête')];
  const at = goes.findIndex((f) => there(f.card));
  check(`motion: a dropped card stays where it was let go, without a second trip (frame ${at}, held card at ${[...new Set(goes.map((f) => f.held && Math.round(f.held)))].join(' ')})`, at >= 0 && at < 12 && goes.slice(at).every((f) => there(f.card)) && goes.every((f) => there(f.held)));
  const refused = await drag(3, 'Prête');
  const todo = await inside('À faire');
  check('motion: a refused card goes home once', (await visible(page.getByText('toutes ses dépendances sont terminées'))) && todo(refused.at(-1).card) && refused.every((f) => !(ready(f.card) && f.card)));
  check(`motion: no page errors ${problems.join(' | ')}`, problems.length === 0);
  await page.close();
}
