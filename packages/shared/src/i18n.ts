import { ENGLISH } from './english.js';

/** French is the language the texts are written in. The others are looked up from it. */
export const LANGUAGES = ['fr', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
/** Each one in its own words, so that anyone finds theirs. */
export const LANGUAGE_NAMES: Record<Language, string> = { fr: 'Français', en: 'English' };
const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language);
/** Until the owner chooses one in the settings. 'pc' takes the one of the computer: French, and English everywhere else. */
export const FIRST_LANGUAGE = 'pc' as Language | 'pc';

// One owner, one language: the engine keeps it here, and so does the web server while it draws a page. In a browser, the page itself says it.
const here = globalThis as { __atlasLanguage?: Language; document?: { documentElement: { lang: string } }; process?: { env: Record<string, string | undefined> } };
export const setLanguage = (language: Language) => void (here.__atlasLanguage = language);
export function language(): Language {
  if (!here.document) return here.__atlasLanguage ?? firstLanguage();
  const said = here.document.documentElement.lang;
  return isLanguage(said) ? said : 'fr';
}
export function firstLanguage(): Language {
  const asked = here.process?.env.ATLAS_LANGUAGE;
  if (isLanguage(asked)) return asked;
  if (FIRST_LANGUAGE !== 'pc') return FIRST_LANGUAGE;
  return /^fr\b/i.test(new Intl.DateTimeFormat().resolvedOptions().locale) ? 'fr' : 'en';
}
/** For dates and numbers. */
export const locale = () => ({ fr: 'fr-FR', en: 'en-GB' })[language()];

/** In French, zero is singular too. */
const isOne = (n: number) => (language() === 'fr' ? Math.abs(n) < 2 : n === 1);
/** `{0}` is the first value; `{0|tâche|tâches}` chooses by it: one, or several. */
function fill(text: string, values: unknown[]) {
  return text.replace(/\{(\d+)(?:\|([^{}|]*)\|([^{}|]*))?\}/g, (_, n: string, one?: string, many?: string) => (one === undefined ? String(values[Number(n)]) : isOne(Number(values[Number(n)])) ? one : many!));
}

/**
 * A text in the language of the owner: tr('Annuler'), or tr`Il reste ${n} tâches.` with values.
 * Without a translation it stays in French: a test makes sure none is missing.
 */
export function tr(text: string | TemplateStringsArray, ...values: unknown[]): string {
  const key = typeof text === 'string' ? text : text.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
  const found = language() === 'en' ? ENGLISH[key] : undefined;
  return fill(found ?? key, values);
}
/** A text in every language, to recognize one that was written down before the language changed. */
export const inAnyLanguage = (text: string) => [text, ENGLISH[text] ?? text];

let shapes: { texts: string[]; forms: RegExp[]; size: number }[] | undefined;
/** A text that was kept, such as the result of a check, in the language of now. One that no pair of texts explains stays as it is. */
export function inThisLanguage(text: string): string {
  const now = LANGUAGES.indexOf(language());
  // A text with a choice between one and several is left out: its number cannot be read back.
  shapes ??= Object.entries(ENGLISH)
    .filter(([fr]) => !/\{\d+\|/.test(fr))
    .map((texts) => ({ texts, forms: texts.map((t) => new RegExp(`^${t.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\d+)\}/g, '(?<v$1>.+?)')}$`, 's')), size: texts[0]!.replace(/\{\d+\}/g, '').length }))
    .sort((a, b) => b.size - a.size);
  if (shapes.some((s) => s.texts[now] === text)) return text;
  // Two French words can share their English: the first one is taken.
  const whole = Object.entries(ENGLISH).find((texts) => texts.includes(text));
  if (whole) return whole[now]!;
  for (const { texts, forms, size } of shapes) {
    if (size < 4) break;
    for (const form of forms) {
      const said = form.exec(text);
      if (said) return texts[now]!.replace(/\{(\d+)\}/g, (_, n: string) => said.groups![`v${n}`] ?? '');
    }
  }
  return text;
}
/** "3 tâches": the number, and the word that goes with it. */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${isOne(n) ? one : many}`;
/** Marks a text that is translated later, where it is shown: one prepared when the program loads, before the language is known. */
export const later = (text: string) => text;

const formats = new Map<string, Intl.DateTimeFormat>();
/** One date format for each language, made once. */
export function dates(options: Intl.DateTimeFormatOptions) {
  const name = JSON.stringify(options);
  return {
    format: (date: Date) => {
      const key = `${locale()} ${name}`;
      if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(locale(), options));
      return formats.get(key)!.format(date);
    },
  };
}
