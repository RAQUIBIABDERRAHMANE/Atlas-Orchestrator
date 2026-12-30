import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { startApp, tempDir } from './helpers.js';
import { git, setup } from './runtime.js';

it('writes a project in files that can be read without Atlas', async () => {
  const app = await startApp(path.join(tempDir(), 'atlas.sqlite'));
  const p = await setup(app, { name: 'Con: démo / "été" ', checks: [{ name: 'Tests', command: 'node -e "console.log(\'token=abcdef123456 ```\')"' }] });
  const { version } = (await app.call('GET', `/api/projects/${p.id}`)).body;
  await app.call('PATCH', `/api/projects/${p.id}`, { version, description: 'Site du club. password=descr1ption' });
  const c = (await app.call('POST', `/api/projects/${p.id}/conversations`, {})).body;
  await app.call('POST', `/api/conversations/${c.id}/messages`, { content: `Bonjour, ma clé est sk-${'a'.repeat(30)}\nmot de passe : conversat1on` });
  const { messages } = await app.until(`/api/conversations/${c.id}`, (x) => x.messages.length === 2);
  expect(messages).toHaveLength(2);
  const items = (await app.call('GET', `/api/projects/${p.id}/items`)).body as { id: number; kind: string; text: string }[];
  const decision = items.find((i) => i.kind === 'decision')!;
  expect((await app.call('POST', `/api/projects/${p.id}/items/confirm`, { items: [{ id: decision.id, text: decision.text }] })).status).toBe(200);
  const first = await p.add('Première: tâche?', { description: 'Avec un détail.', acceptanceCriteria: ['Elle marche', 'Elle est testée'] });
  await p.run(first, { instructions: 'Fais simple.' });
  await p.verify(first);
  expect((await p.decide(first, 'Changes Requested', { feedback: 'Ajoute le titre.' })).status).toBeLessThan(300);
  await p.add('Seconde', { dependsOn: [first.id] });

  const doc = await app.call('POST', `/api/projects/${p.id}/documents/prd/versions`, { content: '# PRD\n\nCompte de test, token=d0cument99.', changeSummary: 'secret: r3sume99', baseNumber: 0 });
  expect(doc.status, JSON.stringify(doc.body)).toBeLessThan(300);
  await app.call('POST', `/api/projects/${p.id}/epics`, { title: 'Accès api_key=ep1c99', objective: 'Ouvrir' });

  const branches = git(p.repo, 'for-each-ref');
  const r = await app.call('POST', `/api/projects/${p.id}/export`);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const folder: string = r.body.folder;
  expect(path.basename(folder)).toMatch(/^con-demo-ete-\d{4}-\d\d-\d\d$/);
  const files = (readdirSync(folder, { recursive: true }) as string[]).filter((f) => f.endsWith('.md')).map((f) => f.replaceAll('\\', '/'));
  expect(files).toHaveLength(r.body.files);
  expect(files).toEqual(expect.arrayContaining(['LISEZ-MOI.md', 'conversations.md', 'decisions.md', 'historique.md', 'taches.md', 'taches/T-1-premiere-tache.md', 'taches/T-2-seconde.md']));
  const read = (f: string) => readFileSync(path.join(folder, f), 'utf8');
  const task = read('taches/T-1-premiere-tache.md');
  for (const text of ['Avec un détail.', '- Elle marche', '### Tentative 1, terminée', 'Tes consignes : Fais simple.', 'Compte rendu de l’agent, non vérifié', '`fait-1.txt`', '### Tests, réussie', '## Revue 1 : à corriger', '> Ajoute le titre.', '## Parcours']) expect(task, text).toContain(text);
  expect(task).toContain('````\n'); // the check printed a fence of its own
  expect(read('taches/T-2-seconde.md')).toContain('Dépend de : T-1');
  expect(read('decisions.md')).toContain('La base est SQLite.');
  expect(read('conversations.md')).toContain('> Bonjour, ma clé est [masqué]');
  expect(read('historique.md')).toContain('Revue enregistrée');
  expect(read('LISEZ-MOI.md')).toMatch(/Exporté d’Atlas le .* \d\d:\d\d UTC/);
  for (const f of files) expect(read(f), f).not.toMatch(/abcdef123456|sk-aaaa|descr1ption|conversat1on|d0cument99|r3sume99|ep1c99|undefined|\[object/);
  // Every link of the summary leads somewhere.
  for (const f of ['LISEZ-MOI.md', 'taches.md']) for (const [, to] of read(f).matchAll(/\]\(([^)]+)\)/g)) expect(existsSync(path.join(folder, to!)), to).toBe(true);
  expect(git(p.repo, 'for-each-ref')).toBe(branches);
  expect((await app.call('POST', `/api/projects/${p.id}/export`)).body.folder).toBe(`${folder}-2`);
});
