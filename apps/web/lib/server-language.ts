import { cache } from 'react';
import { language, type SettingsDocument, setLanguage, tr } from '@atlas/shared';

/** The language is a setting, kept by the engine. Each page drawn here waits for it before its first word. */
export const readLanguage = cache(async () => {
  try {
    const res = await fetch(`http://127.0.0.1:${process.env.ATLAS_API_PORT ?? 4610}/api/settings`, { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (res.ok) setLanguage(((await res.json()) as SettingsDocument).values.language);
  } catch {
    // The engine does not answer: the last known language, and the page says what is wrong.
  }
  return language();
});

/** The title of a page, marked with later(). */
export const titled = (title: string) => async () => {
  await readLanguage();
  return { title: tr(title) };
};
