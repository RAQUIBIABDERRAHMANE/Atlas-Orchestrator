'use client';
import { type ConflictSolution, type ConflictState, type ExecutionSummary, type Runner, RUNNERS, type SolveConflict, tr } from '@atlas/shared';
import { RiFileCopyLine } from '@remixicon/react';
import { useState } from 'react';
import { useAct } from '@/components/atlas/desk/parts';
import { OneFile } from '@/components/atlas/review/diff';
import { Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api } from '@/lib/api';
import { AGENT } from '@/lib/labels';

const SAME = 'same';
const FILES = 8;
const sides = (c: ConflictState) => [...c.others.map((n) => `T-${n}`), ...(c.owner ? [tr('tes propres commits')] : [])].join(', ') || tr('un autre travail');

/** Two pieces of finished work that cannot be joined as they are: who solves it, and how it went. */
export function Conflict({ conflict: c, version, pilot, refresh, onReview }: { conflict: ConflictState; version: number; pilot: boolean; refresh: () => unknown; onReview?: () => void }) {
  const [words, setWords] = useState('');
  const [agent, setAgent] = useState<string>(SAME);
  const [byHand, setByHand] = useState(false);
  const { busy, act } = useAct(refresh);
  const send = (body: Omit<SolveConflict, 'version'>, done: string) => act(() => api<ExecutionSummary>('POST', `/tasks/${c.taskId}/conflict`, { version, ...body }), done);
  const command = c.copy?.merge && `git merge ${c.copy.merge}`;
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <p className="min-w-0 flex-1 basis-60 break-words text-headline-semibold">
          <span className="text-text-secondary">T-{c.taskNumber}</span> {c.taskTitle}
        </p>
        <Chip variant="caption" color={c.solving ? 'blue' : 'orange'}>{c.solving ? tr('Conflit en cours de règlement') : c.question ? tr('Ton choix est attendu') : tr('Conflit')}</Chip>
      </div>
      <p className="mt-2 break-words text-body-regular">{tr`Ce travail contredit ${sides(c)}.`}</p>
      {c.files.length > 0 && (
        <p className="mt-1 break-all font-mono text-body-2-regular text-text-secondary">
          {c.files.slice(0, FILES).join(', ')}
          {c.files.length > FILES && tr` et ${c.files.length - FILES} autres`}
        </p>
      )}
      {c.solving ? (
        <p role="status" className="mt-2 text-body-regular">{tr('Un agent réunit les deux versions. Atlas vérifiera le résultat avant de l’utiliser.')}</p>
      ) : (
        <>
          {c.question && (
            <div className="mt-3">
              <p className="text-body-medium">{tr('L’agent ne peut pas garder les deux. Il te demande :')}</p>
              <blockquote className="mt-1 whitespace-pre-wrap break-words border-s-2 border-separator-border ps-3 text-body-regular">{c.question}</blockquote>
            </div>
          )}
          {c.result === 'failed' && <p className="mt-2 break-words text-body-regular">{tr('Le dernier essai n’a pas abouti.')}{' '}{c.error}{' '}{tr('Rien n’est perdu : ce travail est resté comme avant.')}</p>}
          {c.result === 'stopped' && <p className="mt-2 text-body-regular">{tr('Tu as arrêté l’agent. Ce travail est resté comme avant.')}</p>}
          {!c.result && pilot && <p className="mt-2 text-body-regular">{tr('Atlas le confie à un agent dès que possible.')}</p>}
          {byHand && c.copy ? (
            <div className="mt-4">
              <ol className="flex list-decimal flex-col gap-2 ps-5 text-body-regular">
                <li>
                  {tr('Ouvre ce dossier :')}{' '}<code className="break-all font-mono text-body-2-regular">{c.copy.path}</code>
                </li>
                {command ? (
                  <li>
                    {tr('Lance')}{' '}<code className="break-all font-mono text-body-2-regular">{command}</code>{' '}
                    <Button variant="secondary" size="xs" leadingIcon={RiFileCopyLine} aria-label={tr`Copier la commande : ${command}`} onClick={() => navigator.clipboard.writeText(command).then(() => toast(tr('Commande copiée'), { status: 'success' }))}>
                      {tr('Copier')}
                    </Button>
                  </li>
                ) : (
                  <li>{tr('Fusionne ta branche habituelle dans ce dossier.')}</li>
                )}
                <li>{tr('Garde ce qu’il faut dans les fichiers ci-dessus et enlève les marques de conflit.')}</li>
              </ol>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="small" disabled={busy} onClick={() => void send({ mine: true }, tr('Conflit réglé'))}>
                  {tr('J’ai réglé le conflit')}
                </Button>
                <Button size="small" variant="secondary" onClick={() => setByHand(false)}>
                  {tr('Revenir')}
                </Button>
              </div>
            </div>
          ) : (
            <form
              noValidate
              className="mt-4"
              onSubmit={(e) => {
                e.preventDefault();
                void send({ agent: agent === SAME ? null : (agent as Runner), instructions: words }, tr('Un agent règle ce conflit'));
              }}
            >
              <Textarea label={c.question ? tr('Ta réponse') : tr('Consigne pour l’agent')} hint={c.question ? undefined : tr('Facultatif. Par exemple, la version qui compte le plus.')} rows={2} maxLength={5000} value={words} onChange={setWords} />
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Select label={tr('Agent')} className="w-56" selectedKey={agent} onSelectionChange={(k) => setAgent(String(k))}>
                  <SelectItem id={SAME}>{tr('Celui de la tâche')}</SelectItem>
                  {RUNNERS.map((a) => (
                    <SelectItem key={a} id={a}>
                      {AGENT[a]}
                    </SelectItem>
                  ))}
                </Select>
                <Button type="submit" disabled={busy || (!!c.question && !words.trim())}>
                  {c.question ? tr('Répondre et continuer') : tr('Faire régler par un agent')}
                </Button>
                {c.copy && (
                  <Button variant="secondary" onClick={() => setByHand(true)}>
                    {tr('Je m’en occupe')}
                  </Button>
                )}
                {onReview && (
                  <Button variant="secondary" onClick={onReview}>
                    {tr('Voir son travail')}
                  </Button>
                )}
              </div>
            </form>
          )}
        </>
      )}
    </>
  );
}

const KEPT: Record<ConflictSolution['files'][number]['kept'], string> = { get ours() { return tr('version de cette tâche gardée'); }, get theirs() { return tr('autre version gardée'); }, get both() { return tr('les deux versions réunies'); }, get none() { return tr('fichier supprimé'); } };

/** What was kept in each file, next to both versions from before. */
export function SolutionPanel({ taskId, number, solution: s }: { taskId: string; number: number; solution: ConflictSolution }) {
  const [path, setPath] = useState(s.files[0]!.path);
  const file = s.files.find((f) => f.path === path) ?? s.files[0]!;
  return (
    <Panel title={tr('Conflit réglé')}>
      <p className="mb-4 text-body-regular">{tr`${s.byOwner ? tr('Tu as réuni toi-même les deux versions.') : tr('Un agent a réuni les deux versions.')} Vérifie que rien d’important n’a disparu, d’un côté comme de l’autre.`}</p>
      <Select aria-label={tr('Fichier en conflit')} className="max-w-xl" selectedKey={file.path} onSelectionChange={(k) => setPath(String(k))}>
        {s.files.map((f) => (
          <SelectItem key={f.path} id={f.path} textValue={f.path}>{`${f.path}${tr(' : ')}${KEPT[f.kept]}`}</SelectItem>
        ))}
      </Select>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {([['ours', tr`Par rapport à T-${number} avant`, s.ours], ['theirs', tr('Par rapport à l’autre travail'), s.theirs]] as const).map(([side, title, from]) => (
          <section key={side} aria-label={title} className="min-w-0 overflow-hidden rounded-xl border border-separator-border">
            <h4 className="border-b border-separator-border px-3 py-2 text-body-medium">{title}</h4>
            {file.kept === side ? <p className="p-4 text-body-regular text-text-secondary">{tr('Identique : cette version a été gardée telle quelle.')}</p> : <OneFile key={`${file.path}${from}`} taskId={taskId} path={file.path} from={from} to={s.commit} />}
          </section>
        ))}
      </div>
    </Panel>
  );
}
