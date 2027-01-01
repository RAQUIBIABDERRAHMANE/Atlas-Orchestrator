'use client';
import { type AnswerCommand, type CommandRequest, type DeskExtras, type ExecutionSummary, isRunner, type Plan, plural, type Project, tr } from '@atlas/shared';
import { RiPauseLine, RiPlayLine } from '@remixicon/react';
import { useState } from 'react';
import { Arrive } from '@/components/atlas/arrive';
import { useProject } from '@/components/atlas/project-context';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Textarea } from '@/components/base/textarea/textarea';
import { api } from '@/lib/api';
import { AGENT } from '@/lib/labels';
import { useAct } from './parts';

const CARD = 'rounded-3xl border border-border-button-default bg-background-primary-default p-5';

/** An agent stands still until the owner answers. */
export function CommandCard({ request: c, refresh }: { request: CommandRequest; refresh: () => unknown }) {
  const [refusing, setRefusing] = useState(false);
  const [note, setNote] = useState('');
  const { busy, act } = useAct(refresh);
  const answer = (body: AnswerCommand, done: string) => act(() => api('POST', `/commands/${c.id}/answer`, body), done);
  return (
    <Arrive aria-label={tr`Commande demandée pour T-${c.taskNumber}`} data-surface="raised" className={CARD}>
      <p className="break-words text-headline-semibold">{tr`${AGENT[c.agent]} demande à lancer une commande`}</p>
      <p className="mt-1 break-words text-body-2-regular text-text-secondary">
        {tr`Pour T-${c.taskNumber} ${c.taskTitle}`}
      </p>
      <pre tabIndex={0} role="region" aria-label={tr('Commande')} className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-background-secondary-default p-4 font-mono text-body-2-regular outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
        {c.command}
      </pre>
      {c.purpose && <p className="mt-2 break-words text-body-regular text-text-secondary">{tr`Selon l’agent : ${c.purpose}`}</p>}
      {c.warnings.map((w) => (
        <p key={w} className="mt-2 break-words text-body-regular">
          <strong className="text-body-medium">{tr('Attention :')}</strong> {w}
        </p>
      ))}
      {refusing ? (
        <form
          noValidate
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void answer({ answer: 'refuse', note }, tr('Commande refusée'));
          }}
        >
          <Textarea label={tr('Ce que l’agent doit faire à la place')} hint={tr('Facultatif. Il reçoit ta réponse et continue.')} rows={2} maxLength={1000} value={note} onChange={setNote} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" size="small" disabled={busy}>
              {tr('Refuser la commande')}
            </Button>
            <Button type="button" variant="secondary" size="small" onClick={() => setRefusing(false)}>
              {tr('Annuler')}
            </Button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void answer({ answer: 'once' }, tr('Commande autorisée'))}>
            {tr('Autoriser une fois')}
          </Button>
          {!c.masked && (
            <Button variant="secondary" disabled={busy} onClick={() => void answer({ answer: 'always' }, tr('Commande autorisée pour ce projet'))}>
              {tr('Toujours autoriser cette commande')}
            </Button>
          )}
          <Button variant="secondary" disabled={busy} onClick={() => setRefusing(true)}>
            {tr('Refuser')}
          </Button>
        </div>
      )}
      {c.masked && <p className="mt-2 text-caption-1-regular text-text-secondary">{tr('Un élément qui ressemble à un mot de passe est masqué : cette commande ne peut être autorisée qu’une fois.')}</p>}
    </Arrive>
  );
}

/** The agents need a folder under Git. Asked here, so that the owner does not have to leave the chat. */
function Folder({ project, onSaved }: { project: Project; onSaved: (p: Project) => void }) {
  const [path, setPath] = useState(project.repositoryPath ?? '');
  const { busy, act } = useAct(() => {});
  return (
    <form
      noValidate
      className="mt-3"
      onSubmit={(e) => {
        e.preventDefault();
        void act(async () => {
          // Only the folder changes here, so a newer version of the rest is no conflict.
          const { version } = await api<Project>('GET', `/projects/${project.id}`);
          onSaved(await api<Project>('PATCH', `/projects/${project.id}`, { version, repositoryPath: path.trim() }));
        }, tr('Dossier enregistré'));
      }}
    >
      <Input label={tr('Dossier du projet')} placeholder={tr('D:\\mon-projet')} inputDir="ltr" value={path} onChange={setPath} hint={project.repositoryState === 'not-git' ? tr('Ce dossier n’est pas encore un dépôt Git. Ouvre un terminal dedans et lance : git init, puis git commit --allow-empty -m "Départ".') : tr('Un dossier de ce PC suivi par Git, avec au moins un commit. Les agents travaillent dans des copies, jamais dedans.')} />
      <Button type="submit" className="mt-3" size="small" disabled={busy || !path.trim()}>
        {tr('Utiliser ce dossier')}
      </Button>
    </form>
  );
}

/** Where the project stands while Atlas leads it. */
export function PilotCard({ extras, plan, executions, projectId, refresh }: { extras: DeskExtras; plan: Plan; executions: ExecutionSummary[]; projectId: string; refresh: () => unknown }) {
  const { project, setProject, reload } = useProject();
  const { autopilot, paused } = extras;
  const { busy, act } = useAct(async () => {
    await reload();
    await refresh();
  });
  const count = (...s: string[]) => plan.tasks.filter((t) => s.includes(t.status)).length;
  const asking = executions.filter((e) => e.asking).length;
  const working = executions.filter((e) => !e.asking && e.status !== 'Queued').length;
  const facts = [
    working && plural(working, tr('agent au travail'), tr('agents au travail')),
    asking && tr`${plural(asking, tr('agent attend'), tr('agents attendent'))} ton accord`,
    count('In Review', 'Testing') > 0 && tr`${count('In Review', 'Testing')} à relire`,
    tr`${plural(count('Done'), tr('tâche acceptée'), tr('tâches acceptées'))} sur ${plan.tasks.length - count('Cancelled')}`,
  ].filter(Boolean);
  const pause = (on: boolean) => act(() => api('POST', '/runtime/pause', { projectId, paused: on }), on ? tr('Projet en pause') : tr('Reprise'));
  const mine = plan.tasks.filter((t) => t.status === 'Ready' && !isRunner(t.agent)).length;
  return (
    <Arrive aria-label={tr('Atlas mène le projet')} data-surface="raised" className={CARD}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-60 text-headline-semibold">{paused ? tr('Projet en pause') : tr('Atlas mène le projet')}</p>
        {paused === 'project' ? (
          <Button size="small" leadingIcon={RiPlayLine} disabled={busy} onClick={() => void pause(false)}>
            {tr('Reprendre')}
          </Button>
        ) : (
          !paused && (
            <Button variant="secondary" size="small" leadingIcon={RiPauseLine} disabled={busy} onClick={() => void pause(true)}>
              {tr('Pause')}
            </Button>
          )
        )}
        <Button variant="secondary" size="small" disabled={busy} onClick={() => void act(() => api('POST', `/projects/${projectId}/autopilot`, { on: false }), tr('Tu reprends la main'))}>
          {tr('Reprendre la main')}
        </Button>
      </div>
      <p role="status" className="mt-1 break-words text-body-regular text-text-secondary">{facts.join(' · ')}</p>
      {paused && <p className="mt-2 text-body-regular">{paused === 'global' ? tr('Atlas entier est en pause. Reprends-le depuis la page Exécutions.') : tr('Plus aucun agent ne démarre. Ceux qui travaillent finissent leur tâche.')}</p>}
      {!paused && !executions.length && mine > 0 && <p className="mt-2 text-body-regular">{tr('Atlas attend tes réponses ci-dessous pour continuer.')}</p>}
      {project.repositoryState !== 'git' ? (
        <Folder
          project={project}
          onSaved={(p) => {
            setProject(p);
            void refresh();
          }}
        />
      ) : (
        autopilot.problems.length > 0 && (
          <ul role="alert" className="mt-3 flex flex-col gap-1 text-body-regular">
            {autopilot.problems.map((p) => {
              const task = plan.tasks.find((t) => t.id === p.taskId);
              return (
                <li key={p.taskId ?? ''} className="break-words">
                  {task && <span className="text-body-medium">T-{task.number}{tr(' : ')}</span>}
                  {tr`${p.reason} Atlas réessaie chaque minute.`}
                </li>
              );
            })}
          </ul>
        )
      )}
    </Arrive>
  );
}
