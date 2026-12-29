'use client';
import { type ConflictSolution, type ConflictState, type ExecutionSummary, RUNNERS, type Runner, type SolveConflict } from '@atlas/shared';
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
const sides = (c: ConflictState) => [...c.others.map((n) => `T-${n}`), ...(c.owner ? ['tes propres commits'] : [])].join(', ') || 'un autre travail';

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
        <Chip variant="caption" color={c.solving ? 'blue' : 'orange'}>{c.solving ? 'Conflit en cours de règlement' : c.question ? 'Ton choix est attendu' : 'Conflit'}</Chip>
      </div>
      <p className="mt-2 break-words text-body-regular">Ce travail contredit {sides(c)}.</p>
      {c.files.length > 0 && (
        <p className="mt-1 break-all font-mono text-body-2-regular text-text-secondary">
          {c.files.slice(0, FILES).join(', ')}
          {c.files.length > FILES && ` et ${c.files.length - FILES} autres`}
        </p>
      )}
      {c.solving ? (
        <p role="status" className="mt-2 text-body-regular">Un agent réunit les deux versions. Atlas vérifiera le résultat avant de l’utiliser.</p>
      ) : (
        <>
          {c.question && (
            <div className="mt-3">
              <p className="text-body-medium">L’agent ne peut pas garder les deux. Il te demande :</p>
              <blockquote className="mt-1 whitespace-pre-wrap break-words border-s-2 border-separator-border ps-3 text-body-regular">{c.question}</blockquote>
            </div>
          )}
          {c.result === 'failed' && <p className="mt-2 break-words text-body-regular">Le dernier essai n’a pas abouti. {c.error} Rien n’est perdu : ce travail est resté comme avant.</p>}
          {c.result === 'stopped' && <p className="mt-2 text-body-regular">Tu as arrêté l’agent. Ce travail est resté comme avant.</p>}
          {!c.result && pilot && <p className="mt-2 text-body-regular">Atlas le confie à un agent dès que possible.</p>}
          {byHand && c.copy ? (
            <div className="mt-4">
              <ol className="flex list-decimal flex-col gap-2 ps-5 text-body-regular">
                <li>
                  Ouvre ce dossier : <code className="break-all font-mono text-body-2-regular">{c.copy.path}</code>
                </li>
                {command ? (
                  <li>
                    Lance <code className="break-all font-mono text-body-2-regular">{command}</code>{' '}
                    <Button variant="secondary" size="xs" leadingIcon={RiFileCopyLine} aria-label={`Copier la commande : ${command}`} onClick={() => navigator.clipboard.writeText(command).then(() => toast('Commande copiée', { status: 'success' }))}>
                      Copier
                    </Button>
                  </li>
                ) : (
                  <li>Fusionne ta branche habituelle dans ce dossier.</li>
                )}
                <li>Garde ce qu’il faut dans les fichiers ci-dessus et enlève les marques de conflit.</li>
              </ol>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button size="small" disabled={busy} onClick={() => void send({ mine: true }, 'Conflit réglé')}>
                  J’ai réglé le conflit
                </Button>
                <Button size="small" variant="secondary" onClick={() => setByHand(false)}>
                  Revenir
                </Button>
              </div>
            </div>
          ) : (
            <form
              noValidate
              className="mt-4"
              onSubmit={(e) => {
                e.preventDefault();
                void send({ agent: agent === SAME ? null : (agent as Runner), instructions: words }, 'Un agent règle ce conflit');
              }}
            >
              <Textarea label={c.question ? 'Ta réponse' : 'Consigne pour l’agent'} hint={c.question ? undefined : 'Facultatif. Par exemple, la version qui compte le plus.'} rows={2} maxLength={5000} value={words} onChange={setWords} />
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Select label="Agent" className="w-56" selectedKey={agent} onSelectionChange={(k) => setAgent(String(k))}>
                  <SelectItem id={SAME}>Celui de la tâche</SelectItem>
                  {RUNNERS.map((a) => (
                    <SelectItem key={a} id={a}>
                      {AGENT[a]}
                    </SelectItem>
                  ))}
                </Select>
                <Button type="submit" disabled={busy || (!!c.question && !words.trim())}>
                  {c.question ? 'Répondre et continuer' : 'Faire régler par un agent'}
                </Button>
                {c.copy && (
                  <Button variant="secondary" onClick={() => setByHand(true)}>
                    Je m’en occupe
                  </Button>
                )}
                {onReview && (
                  <Button variant="secondary" onClick={onReview}>
                    Voir son travail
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

const KEPT: Record<ConflictSolution['files'][number]['kept'], string> = { ours: 'version de cette tâche gardée', theirs: 'autre version gardée', both: 'les deux versions réunies', none: 'fichier supprimé' };

/** What was kept in each file, next to both versions from before. */
export function SolutionPanel({ taskId, number, solution: s }: { taskId: string; number: number; solution: ConflictSolution }) {
  const [path, setPath] = useState(s.files[0]!.path);
  const file = s.files.find((f) => f.path === path) ?? s.files[0]!;
  return (
    <Panel title="Conflit réglé">
      <p className="mb-4 text-body-regular">{s.byOwner ? 'Tu as réuni toi-même les deux versions.' : 'Un agent a réuni les deux versions.'} Vérifie que rien d’important n’a disparu, d’un côté comme de l’autre.</p>
      <Select aria-label="Fichier en conflit" className="max-w-xl" selectedKey={file.path} onSelectionChange={(k) => setPath(String(k))}>
        {s.files.map((f) => (
          <SelectItem key={f.path} id={f.path} textValue={f.path}>{`${f.path} : ${KEPT[f.kept]}`}</SelectItem>
        ))}
      </Select>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {([['ours', `Par rapport à T-${number} avant`, s.ours], ['theirs', 'Par rapport à l’autre travail', s.theirs]] as const).map(([side, title, from]) => (
          <section key={side} aria-label={title} className="min-w-0 overflow-hidden rounded-xl border border-separator-border">
            <h4 className="border-b border-separator-border px-3 py-2 text-body-medium">{title}</h4>
            {file.kept === side ? <p className="p-4 text-body-regular text-text-secondary">Identique : cette version a été gardée telle quelle.</p> : <OneFile key={`${file.path}${from}`} taskId={taskId} path={file.path} from={from} to={s.commit} />}
          </section>
        ))}
      </div>
    </Panel>
  );
}
