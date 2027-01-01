import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Every page once more, in English, with all that the checks before left behind. Texts already written in the history stay in French. */
export async function languageChecks({ page, base, root, check, see, shot, shots }) {
  const { ENGLISH } = await import(pathToFileURL(path.join(root, 'packages/shared/dist/english.js')));
  const api = (url) => fetch(`${base}/api${url}`).then((r) => r.json());
  await page.setViewportSize({ width: 1360, height: 850 });
  await page.goto(`${base}/settings`);
  const choose = async (label, name) => {
    await page.getByRole('button', { name: label }).first().click();
    await page.getByRole('option', { name, exact: true }).click();
  };
  await choose(/Langue d’Atlas/, 'English');
  check('the settings are drawn again in English', await page.getByRole('heading', { name: 'Settings', level: 1 }).waitFor().then(() => true, () => false));
  check('the page says its language', (await page.evaluate(() => document.documentElement.lang)) === 'en');

  const escaped = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const french = Object.entries(ENGLISH)
    .filter(([fr, en]) => fr !== en && /\p{L}{3}/u.test(fr.replace(/\{[^}]*\}/g, '')))
    .map(([fr]) => new RegExp(`^${fr.trim().split(/\{\d+(?:\|[^{}]*)?\}/).map(escaped).join('.+')}$`, 's'));
  // The names and the criteria that the owner wrote are in their own language.
  const own = [];
  const pages = ['/', '/projects', '/agents', '/executions', '/git', '/metrics', '/skills', '/settings', '/journal', '/island'];
  for (const p of await api('/projects')) {
    const at = `/projects/${p.id}`;
    own.push(p.name);
    pages.push(at, ...['chat', 'documents', 'documents/PRD', 'tasks', 'tasks/list', 'milestones', 'git', 'executions', 'metrics', 'settings'].map((x) => `${at}/${x}`));
    const { tasks = [] } = await api(`/projects/${p.id}/plan`).catch(() => ({}));
    own.push(...tasks.flatMap((t) => t.acceptanceCriteria.map((c) => c.text)));
    // One task of each status says it all.
    for (const t of new Map(tasks.map((t) => [t.status, t])).values()) pages.push(`${at}/tasks/${t.id}`, ...(['Review', 'In Review', 'Testing', 'Done'].includes(t.status) ? [`${at}/tasks/${t.id}/review`] : []));
  }
  const { executions = [] } = await api('/executions?limit=3').catch(() => ({}));
  pages.push(...executions.map((e) => `/executions/${e.id}`));

  const controls = [];
  const others = [];
  const wide = [];
  for (const url of pages) {
    await page.goto(base + url);
    await page.waitForFunction(() => !document.querySelector('[role=status][aria-label=Loading]'), null, { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(150);
    const said = await page.evaluate(() => {
      const found = [];
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const e = n.parentElement;
        if (!e || ['SCRIPT', 'STYLE'].includes(e.tagName) || !n.data.trim()) continue;
        found.push([n.data.trim(), Boolean(e.closest('button, label, h1, nav, [role=tab], [role=switch]'))]);
      }
      for (const e of document.querySelectorAll('[placeholder], [aria-label], [title]')) for (const a of ['placeholder', 'aria-label', 'title']) if (e.getAttribute(a)) found.push([e.getAttribute(a).trim(), true]);
      return found;
    });
    for (const [whole, control] of said) {
      const text = own.reduce((t, o) => t.replaceAll(o, ''), whole).trim();
      if (french.some((f) => f.test(text)) || /[«»]/.test(text)) (control ? controls : others).push(`${url.replace(/[0-9a-f-]{36}/g, '…')}: ${text}`);
    }
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) wide.push(url);
    await shot(`en${url.replace(/[0-9a-f-]{36}/g, (id) => id.slice(0, 4)).replaceAll('/', '-')}`);
  }
  if (shots) writeFileSync(path.join(shots, 'french-left.txt'), [...new Set(controls)].concat('---', [...new Set(others)]).join('\n'));
  check(`buttons and labels are in English on ${pages.length} pages ${[...new Set(controls)].join(' | ')}`, controls.length === 0);
  // These two keep nothing of what was said before.
  const fixed = [...new Set(others)].filter((t) => /^\/(agents|settings): /.test(t));
  check(`nothing is left in French on the pages of the agents and the settings ${fixed.join(' | ')}`, fixed.length === 0);
  check(`English fits the pages ${wide.join(' ')}`, wide.length === 0);

  await page.goto(`${base}/settings`);
  await choose(/Language of Atlas/, 'Français');
  check('and back in French', await see('Langue d’Atlas'));
  await page.setViewportSize({ width: 390, height: 800 });
}
