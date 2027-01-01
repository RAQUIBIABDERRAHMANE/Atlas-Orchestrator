'use client';
import { type DiscoveryItem, plural, type Recap, tr } from '@atlas/shared';
import { useState } from 'react';
import { ItemList } from '@/components/atlas/items-panel';
import { Markdown } from '@/components/atlas/markdown';
import { Button } from '@/components/base/buttons/button';
import { Textarea } from '@/components/base/textarea/textarea';
import { api } from '@/lib/api';
import { cx } from '@/utils/cx';
import { DeskCard, useAct } from './parts';

/** Sends something to Atlas in the open conversation, or in a new one. */
export type Talk = (path: 'messages' | 'answers', body: object) => Promise<void>;

/** Suggested answers fill the field, so each one can still be corrected before it is sent. */
export function Choices({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  if (!options.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          aria-pressed={value === o}
          onClick={() => onChange(value === o ? '' : o)}
          className={cx(
            'rounded-xl border px-3 py-1.5 text-start text-body-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
            value === o ? 'border-accent-500 bg-background-secondary-default text-text-primary' : 'border-border-button-default text-text-primary hover:bg-background-primary-hover',
          )}
        >
          {o}
        </button>
      ))}
    </div>
  );
}

export function QuestionsCard({ items, talk, waiting, refresh }: { items: DiscoveryItem[]; talk: Talk; waiting: boolean; refresh: () => unknown }) {
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const { busy, act } = useAct(refresh);
  const given = items.filter((i) => answers[i.id]?.trim());
  const send = () =>
    act(async () => {
      await talk('answers', { answers: given.map((i) => ({ id: i.id, answer: answers[i.id]!.trim() })) });
      setAnswers((a) => Object.fromEntries(Object.entries(a).filter(([id]) => !given.some((i) => i.id === Number(id)))));
    });
  return (
    <DeskCard title={items.length > 1 ? tr('Atlas a des questions') : tr('Atlas a une question')} detail={plural(items.length, tr('réponse attendue'), tr('réponses attendues'))}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <ul className="flex flex-col gap-5">
          {items.map((i) => (
            <li key={i.id}>
              <p className="mb-2 break-words text-body-medium">{i.text}</p>
              <Choices options={i.options} value={answers[i.id] ?? ''} onChange={(v) => setAnswers((a) => ({ ...a, [i.id]: v }))} />
              <Textarea aria-label={tr`Ta réponse : ${i.text}`} placeholder={i.options.length ? tr('Choisis ci-dessus ou écris ta réponse') : tr('Ta réponse')} rows={2} maxLength={2000} value={answers[i.id] ?? ''} onChange={(v) => setAnswers((a) => ({ ...a, [i.id]: v }))} />
              <Button type="button" className="mt-2" variant="secondary" size="xs" disabled={busy} onClick={() => void act(() => api('PATCH', `/items/${i.id}`, { status: 'dismissed' }))}>
                {tr('Écarter cette question')}
              </Button>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy || waiting || !given.length}>
            {given.length > 1 ? tr`Envoyer mes ${given.length} réponses` : tr('Envoyer ma réponse')}
          </Button>
          <p className="min-w-0 flex-1 basis-52 text-caption-1-regular text-text-secondary">{waiting ? tr('Atlas répond. Tu pourras envoyer juste après.') : tr('Tes réponses deviennent des décisions confirmées. Celles que tu laisses vides restent ici.')}</p>
        </div>
      </form>
    </DeskCard>
  );
}

export function ItemsCard({ items, projectId, refresh }: { items: DiscoveryItem[]; projectId: string; refresh: () => unknown }) {
  const { busy, act } = useAct(refresh);
  return (
    <DeskCard title={tr('À confirmer')} detail={plural(items.length, tr('décision ou hypothèse'), tr('décisions ou hypothèses'))}>
      <ItemList items={items} readOnly={false} onChange={refresh} />
      {items.length > 1 && (
        <Button className="mt-3" disabled={busy} onClick={() => void act(() => api('POST', `/projects/${projectId}/items/confirm`, { items: items.map(({ id, text }) => ({ id, text })) }), tr('Tout est confirmé'))}>
          {tr`Tout confirmer (${items.length})`}
        </Button>
      )}
    </DeskCard>
  );
}

/** What Atlas understood, answered as a whole: one yes, or one correction. */
export function RecapCard({ recap, items, talk, waiting, refresh }: { recap: Recap; items: DiscoveryItem[]; talk: Talk; waiting: boolean; refresh: () => unknown }) {
  const [correcting, setCorrecting] = useState(false);
  const [text, setText] = useState('');
  const { busy, act } = useAct(refresh);
  return (
    <DeskCard title={tr('Voici ce que j’ai compris')}>
      <Markdown>{recap.content}</Markdown>
      {items.length > 0 && (
        <div className="mt-4 border-t border-separator-border pt-4">
          <p className="mb-2 text-body-medium">{tr('Tu confirmes aussi :')}</p>
          <ul className="list-disc ps-5 text-body-regular">
            {items.map((i) => (
              <li key={i.id} className="break-words">
                {i.text} {i.kind === 'assumption' && <span className="text-text-secondary">{tr('(hypothèse)')}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {correcting ? (
        <form
          noValidate
          className="mt-4 border-t border-separator-border pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void act(() => talk('messages', { content: tr`Corrige le récapitulatif : ${text.trim()}` }));
          }}
        >
          <Textarea label={tr('Ce qui n’est pas juste')} rows={3} maxLength={5000} value={text} onChange={setText} hint={tr('Atlas réécrit le récapitulatif en entier.')} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" size="small" disabled={busy || waiting || !text.trim()}>
              {tr('Envoyer la correction')}
            </Button>
            <Button type="button" variant="secondary" size="small" onClick={() => setCorrecting(false)}>
              {tr('Annuler')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button disabled={busy || waiting} onClick={() => void act(() => api('POST', `/recaps/${recap.id}/confirm`, { items: items.map(({ id, text: t }) => ({ id, text: t })) }), tr('Récapitulatif confirmé'))}>
            {tr('C’est bien ça')}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setCorrecting(true)}>
            {tr('Corriger')}
          </Button>
        </div>
      )}
    </DeskCard>
  );
}
