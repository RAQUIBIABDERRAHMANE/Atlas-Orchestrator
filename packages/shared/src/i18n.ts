import { ENGLISH } from './english.js';

/** French is the language the texts are written in. The others are looked up from it. */
export const LANGUAGES = ['fr', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
/** Each one in its own words, so that anyone finds theirs. */
export const LANGUAGE_NAMES: Record<Language, string> = { fr: 'Français', en: 'English' };
const isLanguage = (value: unknown): value is Language => LANGUAGES.includes(value as Language);

// One owner, one language: the engine keeps it here, and so does the web server while it draws a page. In a browser, the page itself says it.
const here = globalThis as { __atlasLanguage?: Language; document?: { documentElement: { lang: string } }; process?: { env: Record<string, string | undefined> } };
export const setLanguage = (language: Language) => void (here.__atlasLanguage = language);
export function language(): Language {
  const said = here.document ? here.document.documentElement.lang : (here.__atlasLanguage ?? here.process?.env.ATLAS_LANGUAGE);
  return isLanguage(said) ? said : 'fr';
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
 * A text in the language of the owner: t('Annuler'), or t`Il reste ${n} tâches.` with values.
 * Without a translation it stays in French: a test makes sure none is missing.
 */
export function t(text: string | TemplateStringsArray, ...values: unknown[]): string {
  const key = typeof text === 'string' ? text : text.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
  const found = language() === 'en' ? ENGLISH[key] : undefined;
  return fill(found ?? key, values);
}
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
