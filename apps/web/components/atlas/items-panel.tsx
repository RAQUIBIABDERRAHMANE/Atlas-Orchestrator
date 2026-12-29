'use client';
import type { DiscoveryItem, ItemKind } from '@atlas/shared';
import { useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf } from '@/lib/api';
import { ITEM_KIND } from '@/lib/labels';

function Item({ item, readOnly, onChange }: { item: DiscoveryItem; readOnly: boolean; onChange: () => unknown }) {
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const question = item.kind === 'question';
  const decide = async (body: { status: 'confirmed' | 'dismissed'; text?: string; kind?: ItemKind }) => {
    setSaving(true);
    try {
      await api('PATCH', `/items/${item.id}`, body);
      setText(null);
      await onChange();
    } catch (e) {
      toast('Enregistrement impossible', { status: 'error', description: messageOf(e) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="py-3">
      <p className="text-caption-1-medium text-text-secondary">{ITEM_KIND[item.kind]}</p>
      {text === null || question ? <p className="break-words text-body-regular">{item.text}</p> : null}
      {text !== null && <Textarea className="mt-2" aria-label={question ? 'Ta réponse' : 'Texte corrigé'} placeholder={question ? 'Ta réponse' : undefined} rows={3} value={text} onChange={setText} />}
      {!readOnly && (
        <div className="mt-2 flex flex-wrap gap-2">
          {text !== null ? (
            <>
              <Button size="xs" disabled={saving || !text.trim()} onClick={() => void decide(question ? { status: 'confirmed', kind: 'decision', text: `${item.text} ${text.trim()}` } : { status: 'confirmed', text })}>
                {question ? 'Enregistrer la réponse' : 'Confirmer'}
              </Button>
              <Button variant="secondary" size="xs" onClick={() => setText(null)}>
                Annuler
              </Button>
            </>
          ) : (
            <>
              {question ? (
                <Button size="xs" onClick={() => setText('')}>
                  Répondre
                </Button>
              ) : (
                <>
                  {item.status !== 'confirmed' && (
                    <Button size="xs" disabled={saving} onClick={() => void decide({ status: 'confirmed' })}>
                      Confirmer
                    </Button>
                  )}
                  <Button variant="secondary" size="xs" onClick={() => setText(item.text)}>
                    Modifier
                  </Button>
                </>
              )}
              {item.status !== 'dismissed' && (
                <Button variant="secondary" size="xs" disabled={saving} onClick={() => void decide({ status: 'dismissed' })}>
                  Écarter
                </Button>
              )}
            </>
          )}
        </div>
      )}
    </li>
  );
}

export const ItemList = ({ items, readOnly, onChange }: { items: DiscoveryItem[]; readOnly: boolean; onChange: () => unknown }) => (
  <ul className="divide-y divide-separator-border">
    {items.map((i) => (
      <Item key={i.id} item={i} readOnly={readOnly} onChange={onChange} />
    ))}
  </ul>
);

/** What is settled. What still waits is in the cards of the chat. */
export function ItemsPanel({ items, readOnly, onChange }: { items: DiscoveryItem[]; readOnly: boolean; onChange: () => unknown }) {
  const by = (status: DiscoveryItem['status']) => items.filter((i) => i.status === status);
  const [confirmed, dismissed] = [by('confirmed'), by('dismissed')];
  if (!confirmed.length && !dismissed.length) return <p className="text-body-regular text-text-secondary">Tes décisions confirmées s’afficheront ici. Rien ne compte comme décidé sans ton accord.</p>;
  return (
    <>
      {[
        ['Confirmé', confirmed] as const,
        ['Écarté', dismissed] as const,
      ].map(
        ([label, some]) =>
          some.length > 0 && (
            <details key={label} className="[details+&]:mt-3 [details+&]:border-t [details+&]:border-separator-border [details+&]:pt-3">
              <summary className="cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                {label} ({some.length})
              </summary>
              <ItemList items={some} readOnly={readOnly} onChange={onChange} />
            </details>
          ),
      )}
    </>
  );
}
