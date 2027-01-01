'use client';
import { type ChangedFile, type FileDiff, tr } from '@atlas/shared';
import { useState } from 'react';
import { Loaded } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { useApi } from '@/lib/api';
import { FILE_CHANGE } from '@/lib/labels';
import { cx } from '@/utils/cx';

type Line = { kind: 'add' | 'del' | 'same' | 'hunk' | 'info'; text: string; old?: number; now?: number };

/** Reads a unified diff. Everything stays text: this content was written by an agent. */
export function parseDiff(text: string): Line[] {
  const lines: Line[] = [];
  let [old, now, inside] = [0, 0, false];
  for (const raw of text.replace(/\n$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      [old, now, inside] = [Number(hunk[1]), Number(hunk[2]), true];
      lines.push({ kind: 'hunk', text: tr`Ligne ${now}` });
    } else if (!inside) {
      // A script that becomes executable, or a link to another file, only shows here.
      if (/^(new file|deleted file|old|new) mode/.test(raw) && !/ mode 100644$/.test(raw)) lines.push({ kind: 'info', text: raw });
    } else if (raw[0] === '+') lines.push({ kind: 'add', text: raw.slice(1), now: now++ });
    else if (raw[0] === '-') lines.push({ kind: 'del', text: raw.slice(1), old: old++ });
    else if (raw[0] === '\\') lines.push({ kind: 'info', text: tr('Pas de saut de ligne à la fin du fichier') });
    else lines.push({ kind: 'same', text: raw.slice(1), old: old++, now: now++ });
  }
  return lines;
}

/** Characters that reorder or hide text can make code look like something else. */
const HIDDEN = /(?!\t)[\p{Cc}\p{Cf}\u115f\u1160\u3164\uffa0]/u;
function Code({ text }: { text: string }) {
  const clean = text.replace(/\r$/, '');
  if (!HIDDEN.test(clean)) return <>{clean || ' '}</>;
  return (
    <>
      {[...clean].map((c, i) =>
        HIDDEN.test(c) ? (
          <span key={i} title={tr('Caractère invisible')} className="rounded-sm bg-background-tertiary-error px-0.5 text-text-error-primary">
            U+{c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}
          </span>
        ) : (
          c
        ),
      )}
    </>
  );
}

const MARK = { add: '+', del: '−', same: ' ' } as const;
const WORD = { get add() { return tr('Ajouté : '); }, get del() { return tr('Supprimé : '); }, same: '' } as const;
const PAGE = 800;

function Lines({ diff }: { diff: FileDiff }) {
  const [limit, setLimit] = useState(PAGE);
  if (diff.binary) return <p className="p-4 text-body-regular text-text-secondary">{tr('Ce fichier n’est pas du texte : Atlas ne peut pas l’afficher. Ouvre-le dans la copie de travail.')}</p>;
  const lines = parseDiff(diff.text);
  if (!lines.length) return <p className="p-4 text-body-regular text-text-secondary">{tr('Fichier vide.')}</p>;
  return (
    <>
      <div tabIndex={0} role="region" aria-label={tr`Changements de ${diff.path}`} className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset">
        <table className="w-full border-collapse font-mono text-caption-1-regular">
          <tbody>
            {lines.slice(0, limit).map((l, i) =>
              l.kind === 'hunk' || l.kind === 'info' ? (
                <tr key={i} className="bg-background-secondary-default text-text-secondary">
                  <td colSpan={4} className="px-3 py-1">{l.text}</td>
                </tr>
              ) : (
                <tr key={i} className={cx(l.kind === 'add' && 'bg-(--diff-add)', l.kind === 'del' && 'bg-(--diff-del)')}>
                  <td className="w-10 select-none px-2 text-end align-top text-text-secondary tabular-nums">{l.old}</td>
                  <td className="w-10 select-none px-2 text-end align-top text-text-secondary tabular-nums">{l.now}</td>
                  <td aria-hidden className="w-4 select-none align-top">{MARK[l.kind]}</td>
                  <td className="whitespace-pre pe-4">
                    {WORD[l.kind] && <span className="sr-only">{WORD[l.kind]}</span>}
                    <Code text={l.text} />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {lines.length > limit && (
        <Button className="m-3" size="small" variant="secondary" onClick={() => setLimit(limit + 5 * PAGE)}>
          {tr`Afficher la suite (${lines.length - limit} lignes)`}
        </Button>
      )}
      {diff.truncated && <p className="p-3 text-body-medium text-text-error-primary">{tr('Fichier trop long : la fin n’est pas affichée. Ouvre-le dans la copie de travail.')}</p>}
    </>
  );
}

export function OneFile({ taskId, path, from, to }: { taskId: string; path: string; from: string; to: string }) {
  const diff = useApi<FileDiff>(`/tasks/${taskId}/diff?${new URLSearchParams({ path, from, to })}`);
  return <Loaded {...diff}>{(d) => <Lines key={path} diff={d} />}</Loaded>;
}

const count = (f: ChangedFile) => [f.additions > 0 && `+${f.additions}`, f.deletions > 0 && `−${f.deletions}`].filter(Boolean).join(' ');

export function Changes({ taskId, files, from, to }: { taskId: string; files: ChangedFile[]; from: string; to: string }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const current = files.find((f) => f.path === chosen) ?? files[0];
  if (!current) return <p className="text-body-regular text-text-secondary">{tr('Aucun changement.')}</p>;
  const risky = files.filter((f) => f.affectsChecks);
  const open = (path: string) => {
    setSeen(new Set([...seen, current.path]));
    setChosen(path);
  };
  return (
    <>
      {risky.length > 0 && (
        <p className="mb-4 break-words text-body-regular">
          <strong className="text-body-medium">{tr('À regarder de près :')}</strong> {risky.slice(0, 5).map((f) => f.path).join(', ')}
          {risky.length > 5 && tr` et ${risky.length - 5} autres`}{tr('. Ces fichiers décident de ce que les vérifications testent : une vérification réussie prouve alors moins.')}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <ul aria-label={tr('Fichiers modifiés')} className="flex max-h-60 flex-col gap-0.5 overflow-y-auto lg:max-h-[36rem]">
          {files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                aria-current={f === current || undefined}
                onClick={() => open(f.path)}
                className={cx(
                  'w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset',
                  f === current ? 'bg-background-secondary-default' : 'hover:bg-background-primary-hover',
                )}
              >
                <span className="block break-all font-mono text-caption-1-medium"><Code text={f.path} /></span>
                <span className="block text-caption-1-regular text-text-secondary tabular-nums">
                  {[FILE_CHANGE[f.change] ?? f.change, count(f), seen.has(f.path) && f !== current && tr('ouvert')].filter(Boolean).join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0 overflow-hidden rounded-xl border border-separator-border">
          <p className="break-all border-b border-separator-border px-3 py-2 font-mono text-caption-1-medium"><Code text={current.path} /></p>
          <OneFile taskId={taskId} path={current.path} from={from} to={to} />
        </div>
      </div>
    </>
  );
}
