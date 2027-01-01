'use client';
import { type ReviewRequest, type ReviewResult, type ReviewState, tr, type Verdict } from '@atlas/shared';
import { type FormEvent, useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { AlertDialog } from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api } from '@/lib/api';
import { VERDICT } from '@/lib/labels';

const DONE: Record<ReviewResult, string> = { get Approved() { return tr('Travail accepté'); }, get 'Changes Requested'() { return tr('Corrections demandées'); }, get Rejected() { return tr('Travail refusé'); } };

/** Mount it again for each commit: a verdict is about one precise state of the work. */
export function DecisionPanel({ state: s, onDecided }: { state: ReviewState; onDecided: (next: ReviewState) => void }) {
  const [criteria, setCriteria] = useState(s.task.acceptanceCriteria.map(() => ({ verdict: 'unverified' as Verdict, note: '' })));
  const [feedback, setFeedback] = useState('');
  const [overrideReason, setReason] = useState('');
  const [refusing, setRefusing] = useState(false);
  const save = useSave();
  const set = (i: number, patch: Partial<(typeof criteria)[number]>) => setCriteria(criteria.map((c, j) => (i === j ? { ...c, ...patch } : c)));
  const open = criteria.filter((c) => c.verdict !== 'met').length;
  const missing = [...s.exceptions, ...(open ? [open > 1 ? tr`${open} critères ne sont pas marqués « Rempli ».` : tr('Un critère n’est pas marqué « Rempli ».')] : [])];
  const decide = (result: ReviewResult) =>
    save.submit(async () => {
      onDecided(await api<ReviewState>('POST', `/tasks/${s.task.id}/review`, { version: s.task.version, commit: s.commit, result, criteria, feedback, overrideReason } satisfies ReviewRequest));
      toast(DONE[result], { status: 'success' });
    });
  const event = { preventDefault: () => {} } as FormEvent;
  return (
    <Panel title={tr('Ta décision')}>
      <form noValidate className="flex flex-col gap-5" onSubmit={(e) => e.preventDefault()}>
        <ul aria-label={tr('Critères d’acceptation')} className="flex flex-col gap-4">
          {s.task.acceptanceCriteria.map((text, i) => (
            <li key={i} className="flex flex-col gap-2">
              <div className="flex flex-wrap items-start gap-3">
                <span className="min-w-0 flex-1 basis-60 break-words pt-1.5 text-body-regular">{text}</span>
                <Select aria-label={tr`Critère : ${text}`} size="sm" className="w-36" selectedKey={criteria[i]!.verdict} onSelectionChange={(k) => set(i, { verdict: k as Verdict })}>
                  {(Object.keys(VERDICT) as Verdict[]).map((v) => (
                    <SelectItem key={v} id={v}>
                      {VERDICT[v]}
                    </SelectItem>
                  ))}
                </Select>
              </div>
              {criteria[i]!.verdict === 'unmet' && <Input aria-label={tr`Ce qui manque : ${text}`} placeholder={tr('Ce qui manque')} value={criteria[i]!.note} onChange={(note) => { save.clear('feedback'); set(i, { note }); }} />}
            </li>
          ))}
        </ul>
        <Textarea
          label={tr('Ton retour')}
          rows={4}
          value={feedback}
          onChange={(v) => { save.clear('feedback'); setFeedback(v); }}
          isInvalid={!!save.fields.feedback}
          hint={save.fields.feedback ?? tr('Nécessaire pour demander des corrections ou refuser. La prochaine tentative le recevra.')}
        />
        {missing.length > 0 && (
          <div className="border-t border-separator-border pt-4">
            <p className="text-body-medium">{tr('Pour accepter, il manque :')}</p>
            <ul className="mt-1 mb-4 list-disc pl-5 text-body-regular">
              {missing.map((m) => (
                <li key={m} className="break-words">{m}</li>
              ))}
            </ul>
            <Textarea
              label={tr('Pourquoi tu acceptes quand même')}
              rows={2}
              value={overrideReason}
              onChange={(v) => { save.clear('overrideReason'); setReason(v); }}
              isInvalid={!!save.fields.overrideReason}
              hint={save.fields.overrideReason ?? tr('Seulement si tu acceptes malgré tout. Cette raison reste dans le journal.')}
            />
          </div>
        )}
        <FormMessage>{save.message}</FormMessage>
        <div className="flex flex-wrap gap-3">
          <Button type="button" disabled={save.saving} onClick={() => void decide('Approved')(event)}>
            {tr('Accepter le travail')}
          </Button>
          <Button type="button" variant="secondary" disabled={save.saving} onClick={() => void decide('Changes Requested')(event)}>
            {tr('Demander des corrections')}
          </Button>
          <Button type="button" variant="secondary" disabled={save.saving} onClick={() => setRefusing(true)}>
            {tr('Refuser')}
          </Button>
        </div>
        <p className="text-caption-1-regular text-text-secondary">{tr('Corrections : l’agent repart de ce travail. Refus : la prochaine tentative repart de zéro.')}</p>
      </form>
      <AlertDialog
        isOpen={refusing}
        onOpenChange={setRefusing}
        title={tr('Refuser ce travail ?')}
        description={tr`Le dossier de travail est supprimé du disque${s.branch ? tr`, mais la branche ${s.branch} garde ses commits` : ''}. La tâche redevient prête et repart de zéro.`}
        confirmLabel={tr('Refuser')}
        cancelLabel={tr('Annuler')}
        pendingLabel={tr('Refus…')}
        onConfirm={() => decide('Rejected')(event)}
      />
    </Panel>
  );
}
