'use client';
import { type DocumentComment, type DocumentContent, plural, tr } from '@atlas/shared';
import { useEffect, useState } from 'react';
import { Loaded } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Textarea } from '@/components/base/textarea/textarea';
import { api, useApi } from '@/lib/api';
import { compareLines, onlyChanges } from '@/lib/diff';
import { cx } from '@/utils/cx';
import { useAct } from './parts';

const MARK = { get add() { return tr('Ajouté : '); }, get del() { return tr('Supprimé : '); }, same: '' };

function Changes({ before, now }: { before: string; now: string }) {
  const lines = onlyChanges(compareLines(before, now));
  if (!lines.length) return <p className="text-body-regular text-text-secondary">{tr('Le texte est identique.')}</p>;
  return (
    <div className="flex flex-col gap-0.5 text-body-2-regular">
      {lines.map((l, i) =>
        l ? (
          <p key={i} className={cx('whitespace-pre-wrap break-words rounded-sm px-2 py-0.5', l.kind === 'add' && 'bg-(--diff-add)', l.kind === 'del' && 'bg-(--diff-del) line-through', l.kind === 'same' && 'text-text-secondary')}>
            {MARK[l.kind] && <span className="sr-only">{MARK[l.kind]}</span>}
            {l.text || ' '}
          </p>
        ) : (
          <p key={i} aria-hidden className="px-2 text-text-secondary">
            […]
          </p>
        ),
      )}
    </div>
  );
}

/** Open at once: after a correction, it is the first thing to look at. */
export function WhatChanged({ path, number, now }: { path: string; number: number; now: string }) {
  const before = useApi<DocumentContent>(`${path}/versions/${number - 1}`);
  return (
    <details open className="mb-3">
      <summary className="w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr`Ce qui a changé depuis la version ${number - 1}`}</summary>
      <div role="region" aria-label={tr('Ce qui a changé')} tabIndex={0} className="mt-2 max-h-72 overflow-y-auto rounded-2xl border border-separator-border p-3 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
        <Loaded {...before}>{(b) => <Changes before={b.content} now={now} />}</Loaded>
      </div>
    </details>
  );
}

/** Select a passage of `text`, say what is wrong; all remarks go to Atlas together. */
export function Remarks({ at, text, refresh }: { at: string; text: HTMLElement | null; refresh: () => unknown }) {
  const list = useApi<DocumentComment[]>(`${at}/comments`);
  const [quote, setQuote] = useState('');
  const [comment, setComment] = useState('');
  const { busy, act } = useAct(async () => {
    await list.reload();
    await refresh();
  });
  useEffect(() => {
    if (!text) return;
    // Kept when the selection goes away, which happens as soon as the owner starts writing.
    const pick = () => {
      const s = getSelection();
      const chosen = s?.toString().trim();
      if (chosen && text.contains(s!.anchorNode) && text.contains(s!.focusNode)) setQuote(chosen.slice(0, 2000));
    };
    document.addEventListener('selectionchange', pick);
    return () => document.removeEventListener('selectionchange', pick);
  }, [text]);
  const remarks = list.data ?? [];
  const add = () =>
    act(async () => {
      await api('POST', `${at}/comments`, { quote, comment });
      // Before the page refreshes: the owner may already be selecting the next passage.
      setQuote('');
      setComment('');
      getSelection()?.removeAllRanges();
    });
  return (
    <div className="mt-3">
      {quote ? (
        <form
          noValidate
          aria-label={tr('Nouvelle remarque')}
          className="rounded-2xl border border-separator-border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <blockquote className="mb-3 line-clamp-4 border-s-2 border-separator-border-strong ps-3 break-words text-body-2-regular text-text-secondary">{quote}</blockquote>
          <Textarea aria-label={tr('Ta remarque sur ce passage')} placeholder={tr('Ce qu’il faut changer dans ce passage')} rows={2} maxLength={2000} value={comment} onChange={setComment} />
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="submit" size="small" disabled={busy || !comment.trim()}>
              {tr('Ajouter la remarque')}
            </Button>
            <Button type="button" variant="secondary" size="small" onClick={() => setQuote('')}>
              {tr('Annuler')}
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-caption-1-regular text-text-secondary">{tr('Sélectionne un passage du texte pour le commenter.')}</p>
      )}
      {remarks.length > 0 && (
        <div className="mt-3">
          <ul aria-label={tr('Tes remarques')} className="divide-y divide-separator-border">
            {remarks.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 py-2">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="line-clamp-2 break-words text-caption-1-regular text-text-secondary">{tr`« ${r.quote} »`}</p>
                  <p className="whitespace-pre-wrap break-words text-body-regular">{r.comment}</p>
                </div>
                <Button variant="secondary" size="xs" disabled={busy} aria-label={tr`Retirer la remarque : ${r.comment}`} onClick={() => void act(() => api('DELETE', `${at}/comments/${r.id}`))}>
                  {tr('Retirer')}
                </Button>
              </li>
            ))}
          </ul>
          <Button className="mt-2" disabled={busy} onClick={() => void act(() => api('POST', `${at}/comments/send`))}>
            {remarks.length > 1 ? tr`Envoyer mes ${remarks.length} remarques à Atlas` : tr('Envoyer ma remarque à Atlas')}
          </Button>
          <p className="mt-2 text-caption-1-regular text-text-secondary">{remarks.length > 1 ? tr`${remarks.length} remarques pas encore envoyées. Si tu approuves cette version, elles ne servent pas.` : tr('1 remarque pas encore envoyée. Si tu approuves cette version, elle ne sert pas.')}</p>
        </div>
      )}
    </div>
  );
}
