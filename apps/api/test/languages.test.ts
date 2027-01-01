import { afterEach, expect, test } from 'vitest';
import { dates, inAnyLanguage, inThisLanguage, later, plural, setLanguage, tr } from '@atlas/shared/i18n';
import { ENGLISH } from '../../../packages/shared/src/english.js';
import { texts } from './texts.js';

afterEach(() => setLanguage('fr'));
const holes = (text: string) => new Set([...text.matchAll(/\{(\d+)(?=[|}])/g)].map((m) => m[1]));

test('every text of Atlas has its English, and no English is left over', () => {
  const { found, wrong } = texts();
  expect(wrong).toEqual([]);
  expect(found.size).toBeGreaterThan(1500);
  expect([...found].filter(([text]) => !(text in ENGLISH)).map(([text, place]) => `${place}: ${text}`)).toEqual([]);
  expect(Object.keys(ENGLISH).filter((text) => !found.has(text))).toEqual([]);
});

test('an English text only uses values that the French one receives, and keeps its shape', () => {
  const lines = (text: string) => text.split('\n').length;
  const ends = (text: string) => /\s$/.test(text);
  for (const [french, english] of Object.entries(ENGLISH)) {
    expect([...holes(english)].filter((n) => !holes(french).has(n)), french).toEqual([]);
    expect(lines(english), french).toBe(lines(french));
    expect(ends(english), french).toBe(ends(french));
    expect(english, french).not.toMatch(/[«»]| [:;?!](\s|$)/);
  }
});

test('the same text, in French then in English', () => {
  const said = () => [tr('Annuler'), tr`${0} {0|projet|projets} en cours`, plural(1, tr('tâche')), plural(0, tr('tâche')), dates({ dateStyle: 'long' }).format(new Date(2027, 2, 4))];
  expect(said()).toEqual(['Annuler', '0 projet en cours', '1 tâche', '0 tâche', '4 mars 2027']);
  setLanguage('en');
  expect(said()).toEqual(['Cancel', '0 projects in progress', '1 task', '0 tasks', '4 March 2027']);
  expect(tr(later('Un texte sans traduction reste en français.'))).toBe('Un texte sans traduction reste en français.');
  expect(inAnyLanguage('Nouvelle conversation')).toEqual(['Nouvelle conversation', 'New conversation']);
});

test('what a check of the agents said is shown in the language of now', () => {
  const kept = ['Installé', 'Version 2.1.358', 'Au moins 2.1.358, nécessaire pour borner ses outils de fichiers.', 'ENOENT: no such file'];
  const english = ['Installed', 'Version 2.1.358', 'At least 2.1.358, needed to keep its file tools within limits.', 'ENOENT: no such file'];
  expect(kept.map(inThisLanguage)).toEqual(kept);
  setLanguage('en');
  expect(kept.map(inThisLanguage)).toEqual(english);
  expect(english.map(inThisLanguage)).toEqual(english);
  setLanguage('fr');
  expect(english.map(inThisLanguage)).toEqual(kept);
});
