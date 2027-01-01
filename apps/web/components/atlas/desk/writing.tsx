'use client';
import { DOCUMENT_LABELS, DOCUMENT_TYPES, type DocumentContent, type DocumentSummary, type DocumentType, type Plan, plural, type Run, type Task, tr } from '@atlas/shared';
import { RiEditLine, RiPlayLine, RiQuillPenLine } from '@remixicon/react';
import { useState } from 'react';
import { Arrive } from '@/components/atlas/arrive';
import { DocumentChip } from '@/components/atlas/document-chip';
import { DocumentEditor } from '@/components/atlas/document-editor';
import { Markdown } from '@/components/atlas/markdown';
import { TaskModal } from '@/components/atlas/plan/task-form';
import { TaskContent, TaskFacts } from '@/components/atlas/plan/task-parts';
import { useProject } from '@/components/atlas/project-context';
import { RunDetails, RunState } from '@/components/atlas/run';
import { Loaded } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Textarea } from '@/components/base/textarea/textarea';
import { api, useApi } from '@/lib/api';
import { DeskCard, useAct } from './parts';
import { Remarks, WhatChanged } from './remarks';

type What = DocumentType | 'plan';
const nameOf = (what: What) => (what === 'plan' ? tr('Plan de tâches') : DOCUMENT_LABELS[what]);
const SUMMARY = 'w-fit cursor-pointer rounded-sm text-body-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring';

export function WritingCard({ what, run, next, projectId, refresh }: { what: What; run: Run; next: DocumentType[]; projectId: string; refresh: () => unknown }) {
  const { busy, act } = useAct(refresh);
  return (
    <Arrive aria-label={tr`Rédaction : ${nameOf(what)}`} data-surface="raised" className="rounded-3xl border border-border-button-default bg-background-primary-default p-5">
      <p className="mb-3 text-headline-semibold">{nameOf(what)}</p>
      <RunState run={run} busy={what === 'plan' ? tr('Atlas prépare le plan. Tu peux continuer à discuter.') : tr('Atlas rédige. Tu peux continuer à discuter.')} onChange={refresh} />
      {next.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 basis-52 break-words text-body-2-regular text-text-secondary">{tr`Ensuite : ${next.map(nameOf).join(', ')}.`}</p>
          <Button variant="secondary" size="xs" disabled={busy} onClick={() => void act(() => api('POST', `/projects/${projectId}/documents/batch/stop`))}>
            {tr('Ne pas rédiger la suite')}
          </Button>
        </div>
      )}
    </Arrive>
  );
}

/** All the documents the project needs, in one click. */
export function DocumentsCard({ suggested, documents, projectId, refresh }: { suggested: DocumentType[]; documents: DocumentSummary[]; projectId: string; refresh: () => unknown }) {
  const [chosen, setChosen] = useState<DocumentType[]>(suggested);
  const { busy, act } = useAct(refresh);
  const others = DOCUMENT_TYPES.filter((t) => !suggested.includes(t) && !documents.find((d) => d.type === t)!.latest);
  const row = (t: DocumentType) => (
    <li key={t}>
      <Checkbox isSelected={chosen.includes(t)} onChange={(on) => setChosen(on ? [...chosen, t] : chosen.filter((x) => x !== t))}>
        {DOCUMENT_LABELS[t]}
      </Checkbox>
    </li>
  );
  return (
    <DeskCard title={tr('Les documents de ce projet')} detail={plural(suggested.length, tr('conseillé'))}>
      <p className="mb-3 text-body-regular text-text-secondary">{tr('Atlas les écrit l’un après l’autre, le PRD d’abord. Tu les reliras ici.')}</p>
      <ul aria-label={tr('Documents conseillés')} className="flex flex-col gap-2">{suggested.map(row)}</ul>
      {others.length > 0 && (
        <details className="mt-3">
          <summary className={SUMMARY}>{tr('Autres documents')}</summary>
          <ul className="mt-2 flex flex-col gap-2">{others.map(row)}</ul>
        </details>
      )}
      <Button className="mt-4" leadingIcon={RiQuillPenLine} disabled={busy || !chosen.length} onClick={() => void act(() => api('POST', `/projects/${projectId}/documents/batch`, { types: chosen }))}>
        {chosen.length > 1 ? tr`Tout rédiger (${chosen.length})` : tr('Rédiger')}
      </Button>
    </DeskCard>
  );
}

/** One click writes; instructions stay optional. */
export function StartCard({ what, exists, blocker, projectId, refresh }: { what: What; exists: boolean; blocker: string | null; projectId: string; refresh: () => unknown }) {
  const [instructions, setInstructions] = useState('');
  const { busy, act } = useAct(refresh);
  const start = () => act(() => api('POST', `/projects/${projectId}/${what === 'plan' ? 'plan/propose' : `documents/${what}/draft`}`, { instructions }));
  const label = what === 'plan' ? (exists ? tr('Compléter le plan de tâches') : tr('Préparer le plan de tâches')) : `${exists ? tr('Mettre à jour') : tr('Rédiger')} : ${nameOf(what)}`;
  return (
    <DeskCard title={what === 'plan' ? tr('Étape suivante : le plan de tâches') : tr`Étape suivante : ${nameOf(what)}`}>
      {blocker ? <p className="mb-3 text-body-regular">{blocker}</p> : <p className="mb-3 text-body-regular text-text-secondary">{what === 'plan' ? tr('Atlas propose les tâches à partir de tes documents approuvés. Rien ne démarre sans ton accord.') : tr('Atlas écrit une version à partir de ce que tu as confirmé. Tu la reliras ici.')}</p>}
      <Button leadingIcon={RiQuillPenLine} disabled={busy || !!blocker} onClick={() => void start()}>
        {label}
      </Button>
      {!blocker && (
        <details className="mt-3">
          <summary className={SUMMARY}>{tr('Ajouter une consigne')}</summary>
          <Textarea className="mt-2" aria-label={tr`Consigne : ${nameOf(what)}`} placeholder={tr('Ce qu’il faut ajouter, corriger ou éviter')} rows={3} maxLength={5000} value={instructions} onChange={setInstructions} />
        </details>
      )}
    </DeskCard>
  );
}

/** Asks what should change. Shared by documents and the plan. */
function ChangeForm({ label, hint, busy, onSend, onCancel }: { label: string; hint: string; busy: boolean; onSend: (instructions: string) => unknown; onCancel: () => void }) {
  const [text, setText] = useState('');
  return (
    <form
      noValidate
      className="mt-4 border-t border-separator-border pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) void onSend(text.trim());
      }}
    >
      <Textarea label={label} hint={hint} rows={3} maxLength={5000} value={text} onChange={setText} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" size="small" disabled={busy || !text.trim()}>
          {tr('Envoyer à Atlas')}
        </Button>
        <Button type="button" variant="secondary" size="small" onClick={onCancel}>
          {tr('Annuler')}
        </Button>
      </div>
    </form>
  );
}

export function DocumentCard({ type, number, outdated, projectId, refresh }: { type: DocumentType; number: number; outdated: string | null; projectId: string; refresh: () => unknown }) {
  const path = `/projects/${projectId}/documents/${type}`;
  const version = useApi<DocumentContent>(`${path}/versions/${number}`);
  const [mode, setMode] = useState<'read' | 'change' | 'edit' | 'reject'>('read');
  const { busy, act } = useAct(async () => {
    await version.reload();
    await refresh();
  });
  const at = `${path}/versions/${number}`;
  const [text, setText] = useState<HTMLDivElement | null>(null);
  return (
    <DeskCard title={tr`${DOCUMENT_LABELS[type]} à relire`} detail={tr`version ${number}`}>
      <Loaded {...version}>
        {(v) =>
          mode === 'edit' ? (
            <DocumentEditor
              path={path}
              base={number}
              initial={v.content}
              restoring={false}
              onClose={(saved) => {
                setMode('read');
                if (saved) void refresh();
              }}
            />
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <DocumentChip status={v.status} />
                <p className="min-w-0 flex-1 basis-52 break-words text-body-2-regular text-text-secondary">{v.changeSummary}</p>
              </div>
              {outdated && <p className="mb-3 break-words text-body-regular"><strong className="text-body-medium">{tr('À savoir :')}</strong> {outdated}</p>}
              {number > 1 && v.source === 'atlas' && <WhatChanged path={path} number={number} now={v.content} />}
              <div ref={setText} role="region" aria-label={tr`Texte : ${DOCUMENT_LABELS[type]}`} tabIndex={0} className="max-h-112 overflow-y-auto rounded-2xl border border-separator-border p-4 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                <Markdown>{v.content}</Markdown>
              </div>
              {mode === 'read' && <Remarks at={at} text={text} refresh={refresh} />}
              {v.run && (
                <div className="mt-3">
                  <RunDetails run={v.run} />
                </div>
              )}
              {mode === 'read' && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        // Two steps on the server, one decision for the owner: the text on screen is this exact version.
                        if (v.status === 'Draft') await api('POST', `${at}/submit`);
                        await api('POST', `${at}/approve`);
                      }, tr`${DOCUMENT_LABELS[type]} approuvé`)
                    }
                  >
                    {tr('Approuver')}
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setMode('change')}>
                    {tr('Demander un changement')}
                  </Button>
                  <Button variant="secondary" leadingIcon={RiEditLine} disabled={busy} onClick={() => setMode('edit')}>
                    {tr('Modifier moi-même')}
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setMode('reject')}>
                    {tr('Refuser')}
                  </Button>
                </div>
              )}
              {mode === 'change' && <ChangeForm label={tr('Ce qu’il faut changer')} hint={tr('Atlas écrit une nouvelle version. Celle-ci reste dans l’historique.')} busy={busy} onSend={(instructions) => act(() => api('POST', `${path}/draft`, { instructions }))} onCancel={() => setMode('read')} />}
              {mode === 'reject' && (
                <div className="mt-4 border-t border-separator-border pt-4">
                  <p className="mb-3 text-body-regular">{tr('Refuser cette version ? Elle reste dans l’historique, mais ne servira pas. Une version approuvée avant elle reste en vigueur.')}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="small" disabled={busy} onClick={() => void act(() => api('POST', `${at}/reject`), tr('Version refusée'))}>
                      {tr('Refuser la version')}
                    </Button>
                    <Button variant="secondary" size="small" onClick={() => setMode('read')}>
                      {tr('Annuler')}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )
        }
      </Loaded>
    </DeskCard>
  );
}

export function PlanCard({ tasks, plan, replaceRunId, projectId, refresh }: { tasks: Task[]; plan: Plan; replaceRunId: string | null; projectId: string; refresh: () => unknown }) {
  // What the owner took out, so that a task added meanwhile is not approved unseen by mistake: it appears ticked, in full view.
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<'read' | 'change' | 'reject'>('read');
  const [editing, setEditing] = useState<string | null>(null);
  const { busy, act } = useAct(refresh);
  const chosen = tasks.filter((t) => !off.has(t.id));
  const { project } = useProject();
  const [keepChecks, setKeep] = useState(true);
  const checks = plan.proposedChecks;
  const base = `/projects/${projectId}/plan`;
  const approve = (start: boolean) =>
    act(() => api('POST', `${base}/approve`, { tasks: chosen.map(({ id, version }) => ({ id, version })), start, checksRunId: checks && keepChecks ? checks.runId : null }), start ? tr('Plan approuvé, Atlas démarre') : tr('Tâches approuvées'));
  const edited = tasks.find((t) => t.id === editing);
  return (
    <DeskCard title={tr('Plan à approuver')} detail={plural(tasks.length, tr('tâche'))}>
      <ul aria-label={tr('Tâches à approuver')} className="divide-y divide-separator-border">
        {tasks.map((t) => (
          <li key={t.id} aria-label={`T-${t.number} ${t.title}`} className="flex items-start gap-3 py-3">
            <Checkbox className="mt-0.5" aria-label={tr`Approuver T-${t.number}`} isSelected={!off.has(t.id)} onChange={(on) => setOff((s) => new Set(on ? [...s].filter((x) => x !== t.id) : [...s, t.id]))} />
            <div className="min-w-0 flex-1">
              <p className="break-words text-body-medium">
                <span className="text-text-secondary">T-{t.number}</span> {t.title}
              </p>
              <TaskFacts task={t} plan={plan} />
              <details className="mt-1">
                <summary className={SUMMARY}>{tr('Contenu')}</summary>
                <div className="mt-3">
                  <TaskContent task={t} plan={plan} />
                </div>
              </details>
            </div>
            <Button variant="secondary" size="xs" aria-label={tr`Modifier T-${t.number}`} disabled={busy} onClick={() => setEditing(t.id)}>
              {tr('Modifier')}
            </Button>
          </li>
        ))}
      </ul>
      {checks && (
        <div className="mt-4 border-t border-separator-border pt-4">
          <Checkbox isSelected={keepChecks} onChange={setKeep}>
            {tr('Vérifier le travail de chaque agent avec ces commandes')}
          </Checkbox>
          <ul aria-label={tr('Vérifications proposées')} className="mt-2 flex flex-col gap-1 text-body-2-regular">
            {checks.setupCommand && (
              <li className="break-words">
                {tr('Préparation :')}{' '}<code className="break-all font-mono">{checks.setupCommand}</code> <span className="text-text-secondary">{tr('(avec tes droits et Internet, dans chaque nouvelle copie)')}</span>
              </li>
            )}
            {checks.checks.map((c) => (
              <li key={c.name} className="break-words">
                {c.name}{tr(' : ')}<code className="break-all font-mono">{c.command}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!checks && !project.checks.length && <p className="mt-4 text-body-2-regular text-text-secondary">{tr('Ce projet n’a aucune vérification : Atlas s’arrêtera après chaque tâche pour que tu la relises.')}</p>}
      {mode === 'read' && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button leadingIcon={RiPlayLine} disabled={busy || !chosen.length} onClick={() => void approve(true)}>
            {chosen.length === tasks.length ? tr('Approuver et démarrer') : tr`Approuver la sélection et démarrer (${chosen.length})`}
          </Button>
          <Button variant="secondary" disabled={busy || !chosen.length} onClick={() => void approve(false)}>
            {tr('Approuver sans démarrer')}
          </Button>
          {replaceRunId && (
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setMode('change')}>
                {tr('Demander un changement')}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setMode('reject')}>
                {tr('Refuser')}
              </Button>
            </>
          )}
        </div>
      )}
      {mode === 'change' && replaceRunId && (
        <ChangeForm
          label={tr('Ce qu’il faut changer')}
          hint={tr('Atlas refait sa proposition. L’ancienne reste là jusqu’à ce que la nouvelle soit prête. Les tâches que tu as modifiées toi-même restent.')}
          busy={busy}
          onSend={async (instructions) => {
            if (await act(() => api('POST', `${base}/propose`, { instructions, replaceRunId }))) setMode('read');
          }}
          onCancel={() => setMode('read')}
        />
      )}
      {mode === 'reject' && replaceRunId && (
        <div className="mt-4 border-t border-separator-border pt-4">
          <p className="mb-3 text-body-regular">{tr('Refuser cette proposition ? Ses tâches disparaissent. Celles que tu as modifiées ou approuvées restent.')}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              disabled={busy}
              onClick={async () => {
                if (await act(() => api('POST', `${base}/discard`, { runId: replaceRunId }), tr('Proposition retirée'))) setMode('read');
              }}
            >
              {tr('Refuser la proposition')}
            </Button>
            <Button variant="secondary" size="small" onClick={() => setMode('read')}>
              {tr('Annuler')}
            </Button>
          </div>
        </div>
      )}
      <TaskModal isOpen={!!edited} onOpenChange={(on) => !on && setEditing(null)} projectId={projectId} plan={plan} task={edited} onSaved={refresh} />
    </DeskCard>
  );
}
