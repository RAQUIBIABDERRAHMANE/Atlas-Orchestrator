'use client';
import { later, tr } from '@atlas/shared';
import { useEffect, useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api } from '@/lib/api';

const ABANDON = later('Abandonner tes modifications ?');

/** Writes a new version by hand. Asks before unsaved text is lost. */
export function DocumentEditor({ path, base, initial, restoring, onClose }: { path: string; base: number; initial: string; restoring: boolean; onClose: (saved: boolean) => void }) {
  const [content, setContent] = useState(initial);
  const [changeSummary, setChangeSummary] = useState('');
  const save = useSave();
  const dirty = content !== initial;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    // Links inside Atlas do not reload the page, so the browser warning alone would miss them.
    const ask = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('a[href]') || confirm(tr(ABANDON))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener('beforeunload', warn);
    document.addEventListener('click', ask, true);
    return () => {
      removeEventListener('beforeunload', warn);
      document.removeEventListener('click', ask, true);
    };
  }, [dirty]);
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={save.submit(async () => {
        await api('POST', `${path}/versions`, { baseNumber: base, content, changeSummary });
        toast(tr('Version enregistrée'), { status: 'success' });
        onClose(true);
      })}
    >
      <Textarea label="Texte (Markdown)" rows={24} resize="vertical" value={content} onChange={(v) => { save.clear('content'); setContent(v); }} isInvalid={!!save.fields.content} hint={save.fields.content} />
      <Input label={tr('Ce qui change')} placeholder={tr('Une phrase, facultatif')} maxLength={500} value={changeSummary} onChange={setChangeSummary} />
      <FormMessage>{save.message}</FormMessage>
      <div className="flex gap-3">
        <Button type="submit" disabled={save.saving || !(dirty || restoring)}>
          {tr`Enregistrer la version ${base + 1}`}
        </Button>
        <Button type="button" variant="secondary" onClick={() => (!dirty || confirm(tr(ABANDON))) && onClose(false)}>
          {tr('Annuler')}
        </Button>
      </div>
    </form>
  );
}
