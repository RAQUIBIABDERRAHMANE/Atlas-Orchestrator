'use client';
import { locale, plural, type SkillContent, tr } from '@atlas/shared';
import { RiErrorWarningLine } from '@remixicon/react';

export const weight = (bytes: number) => (bytes < 1000 ? tr`${bytes} o` : bytes < 1_000_000 ? tr`${Math.round(bytes / 1000)} Ko` : tr`${(bytes / 1_000_000).toLocaleString(locale(), { maximumFractionDigits: 1 })} Mo`);

/** What deserves a look before saying yes. */
export function Warnings({ scripts, asksForRights }: Pick<SkillContent, 'scripts' | 'asksForRights'>) {
  if (!scripts.length && !asksForRights) return null;
  return (
    <div className="flex gap-2 rounded-xl bg-background-secondary-default p-3 text-body-2-regular">
      <RiErrorWarningLine className="mt-0.5 size-4 shrink-0 text-foreground-icon-error" aria-hidden />
      <div className="min-w-0 break-words">
        {scripts.length > 0 && (
          <p>
            {tr`Contient ${plural(scripts.length, tr('programme'))} : ${scripts.slice(0, 5).join(', ')}`}
            {scripts.length > 5 && '…'}{tr('. Pour en lancer un, un agent suit les règles des commandes du projet.')}
          </p>
        )}
        {asksForRights && <p>{tr('Demande des droits ou des commandes pour elle-même. Atlas ne les lui donne pas.')}</p>}
      </div>
    </div>
  );
}

/** Everything a skill holds: its text as it is, and its files. */
export function Content({ files, text }: Pick<SkillContent, 'files' | 'text'>) {
  return (
    <div className="flex flex-col gap-3">
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-separator-border p-3 font-mono text-caption-1-regular">{text}</pre>
      {files.length > 1 && (
        <details>
          <summary className="w-fit cursor-pointer rounded-sm text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{plural(files.length, tr('fichier'))}</summary>
          <ul className="mt-2 max-h-48 overflow-auto text-caption-1-regular text-text-secondary">
            {files.map((f) => (
              <li key={f.path} className="break-all">
                <span className="font-mono">{f.path}</span> · {weight(f.size)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
