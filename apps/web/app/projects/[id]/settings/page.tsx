'use client';
import { type AllowedCommand, type Project, tr } from '@atlas/shared';
import { useState } from 'react';
import { ExportPanel } from '@/components/atlas/backups';
import { useProject } from '@/components/atlas/project-context';
import { FormMessage, ProjectFields, useSave, valuesOf } from '@/components/atlas/project-form';
import { Loaded, Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { AlertDialog } from '@/components/base/modal/modal';
import { Switch } from '@/components/base/switch/switch';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { formatDate, parseList } from '@/lib/labels';

function EditForm({ project, onSaved }: { project: Project; onSaved: (p: Project) => void }) {
  const [values, setValues] = useState(valuesOf(project));
  // The version these fields were filled from: a change made elsewhere meanwhile must be refused, not erased.
  const [version, setVersion] = useState(project.version);
  const [ownBranches, setOwnBranches] = useState(project.protectedBranches !== null);
  const [branches, setBranches] = useState((project.protectedBranches ?? []).join(', '));
  const [setupCommand, setSetup] = useState(project.setupCommand ?? '');
  const [checks, setChecks] = useState(project.checks);
  const [preview, setPreview] = useState(project.preview);
  const save = useSave();
  return (
    <form
      noValidate
      className="flex max-w-xl flex-col gap-4"
      onSubmit={save.submit(async () => {
        const saved = await api<Project>('PATCH', `/projects/${project.id}`, { version, ...values, setupCommand, checks, preview, protectedBranches: ownBranches ? parseList(branches) : null });
        setVersion(saved.version);
        onSaved(saved);
        toast(tr('Projet enregistré'), { status: 'success' });
      })}
    >
      <ProjectFields values={values} onChange={setValues} save={save} />
      <Input label={tr('Commande de préparation')} placeholder="npm ci" hint={tr('Facultatif. Lancée une seule fois dans chaque nouvelle copie de travail, avant l’agent, avec les mêmes droits que toi. Utile à Codex, qui n’a pas Internet.')} inputDir="ltr" value={setupCommand} onChange={(v) => { save.clear('setupCommand'); setSetup(v); }} {...save.field('setupCommand')} />
      <fieldset>
        <legend className="text-body-medium">{tr('Vérifications')}</legend>
        <p className="mt-1 text-caption-1-medium text-text-secondary">{tr('Les commandes qui testent le travail d’un agent, par exemple « npm test ». Tu les lances pendant la relecture. Isolées, elles n’ont ni Internet ni accès à tes autres fichiers : si elles ont besoin de paquets, installe-les avec la commande de préparation.')}</p>
        <ul className="mt-3 flex flex-col gap-4">
          {checks.map((c, i) => {
            const set = (patch: Partial<typeof c>) => {
              save.clear('checks');
              setChecks(checks.map((x, j) => (i === j ? { ...x, ...patch } : x)));
            };
            return (
              <li key={i} className="flex flex-col gap-2 border-t border-separator-border pt-4 first:border-0 first:pt-0">
                <div className="grid gap-2 sm:grid-cols-[10rem_1fr_auto]">
                  <Input aria-label={tr`Nom de la vérification ${i + 1}`} placeholder={tr('Tests')} value={c.name} onChange={(name) => set({ name })} />
                  <Input aria-label={tr`Commande de la vérification ${i + 1}`} placeholder="npm test" inputDir="ltr" value={c.command} onChange={(command) => set({ command })} />
                  <Button type="button" variant="secondary" aria-label={tr`Retirer la vérification ${i + 1}`} onClick={() => { save.clear('checks'); setChecks(checks.filter((_, j) => j !== i)); }}>
                    {tr('Retirer')}
                  </Button>
                </div>
                <Checkbox isSelected={!c.isolated} onChange={(on) => set({ isolated: !on })}>
                  {tr('Sans isolation : elle tourne avec tes droits et Internet')}
                </Checkbox>
              </li>
            );
          })}
        </ul>
        {save.fields.checks && <p role="alert" className="mt-2 text-caption-1-medium text-text-error-primary">{save.fields.checks}</p>}
        {checks.length < 6 && (
          <Button type="button" className="mt-3" size="small" variant="secondary" onClick={() => setChecks([...checks, { name: '', command: '', isolated: true }])}>
            {tr('Ajouter une vérification')}
          </Button>
        )}
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="text-body-medium">{tr('Aperçu du site')}</legend>
        <p className="text-caption-1-medium text-text-secondary">{tr('Pour voir, pendant la relecture, le site fait par un agent. Laisse vide : Atlas trouve tout seul dans la plupart des projets.')}</p>
        <Input label={tr('Commande de construction')} placeholder="npm run build" inputDir="ltr" value={preview.command ?? ''} onChange={(command) => { save.clear('preview'); setPreview({ ...preview, command }); }} />
        <Input label={tr('Dossier du site')} placeholder="dist" hint={tr('Celui qui contient index.html une fois le site construit.')} inputDir="ltr" value={preview.folder ?? ''} onChange={(folder) => { save.clear('preview'); setPreview({ ...preview, folder }); }} />
        <Checkbox isSelected={!preview.isolated} onChange={(on) => setPreview({ ...preview, isolated: !on })}>
          {tr('Sans isolation : la construction tourne avec tes droits et Internet')}
        </Checkbox>
        {save.fields.preview && <p role="alert" className="text-caption-1-medium text-text-error-primary">{save.fields.preview}</p>}
      </fieldset>
      <Switch isSelected={ownBranches} onChange={setOwnBranches}>
        {tr('Branches protégées propres à ce projet')}
      </Switch>
      {ownBranches && (
        <Input label={tr('Branches protégées')} hint={tr('Sépare les noms par des virgules.')} inputDir="ltr" value={branches} onChange={(v) => { save.clear('protectedBranches'); setBranches(v); }} {...save.field('protectedBranches')} />
      )}
      <FormMessage>{save.message}</FormMessage>
      <Button type="submit" className="self-start" disabled={save.saving}>
        {save.saving ? tr('Enregistrement…') : tr('Enregistrer')}
      </Button>
    </form>
  );
}

/** What the owner allowed for good in this project. */
function AllowedCommands({ projectId }: { projectId: string }) {
  const list = useApi<AllowedCommand[]>(`/projects/${projectId}/allowed-commands`);
  const withdraw = async (id: string) => {
    try {
      await api('POST', `/allowed-commands/${id}/withdraw`);
      toast(tr('Autorisation retirée'), { status: 'success' });
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
    }
    await list.reload();
  };
  return (
    <Panel title={tr('Commandes toujours autorisées')}>
      <p className="mb-4 text-body-regular text-text-secondary">{tr('Les agents de ce projet lancent ces commandes exactes sans te demander. Retire une autorisation pour qu’Atlas te pose à nouveau la question.')}</p>
      <Loaded {...list}>
        {(all) =>
          all.length ? (
            <ul aria-label={tr('Commandes toujours autorisées')} className="divide-y divide-separator-border">
              {all.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="min-w-0 flex-1 basis-60">
                    <code className="block break-all font-mono text-body-2-regular">{c.command}</code>
                    <span className="text-caption-1-regular text-text-secondary">{tr`depuis le ${formatDate(c.createdAt)}`}</span>
                  </span>
                  <Button variant="secondary" size="small" aria-label={tr`Retirer l’autorisation : ${c.command}`} onClick={() => void withdraw(c.id)}>
                    {tr('Retirer')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-regular">{tr('Aucune pour le moment.')}</p>
          )
        }
      </Loaded>
    </Panel>
  );
}

export default function ProjectSettings() {
  const { project, setProject } = useProject();
  const [asking, setAsking] = useState(false);

  async function move(action: 'archive' | 'reopen') {
    try {
      setProject(await api<Project>('POST', `/projects/${project.id}/${action}`, { version: project.version }));
      toast(action === 'archive' ? tr('Projet archivé') : tr('Projet rouvert'), { status: 'success' });
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
      throw e;
    }
  }

  if (project.status === 'Archived') {
    return (
      <div className="flex flex-col gap-6">
        <Panel title={tr('Projet archivé')}>
          <p className="mb-4 text-body-regular text-text-secondary">{tr`Archivé le ${formatDate(project.archivedAt!)}. Rouvre-le pour le modifier ; il retrouvera son statut précédent.`}</p>
          <Button onClick={() => void move('reopen').catch(() => {})}>{tr('Rouvrir le projet')}</Button>
        </Panel>
        <ExportPanel project={project} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <Panel>
        <EditForm project={project} onSaved={setProject} />
      </Panel>
      <AllowedCommands projectId={project.id} />
      <ExportPanel project={project} />
      <Panel title={tr('Archiver le projet')}>
        <p className="mb-4 text-body-regular text-text-secondary">{tr('Le projet quitte la liste principale et n’est plus modifiable. Rien n’est supprimé et tu peux le rouvrir.')}</p>
        <Button variant="secondary" onClick={() => setAsking(true)}>
          {tr('Archiver')}
        </Button>
      </Panel>
      <AlertDialog
        isOpen={asking}
        onOpenChange={setAsking}
        variant="default"
        title={tr`Archiver « ${project.name} » ?`}
        description={tr('Le projet ne sera plus modifiable tant qu’il est archivé. Ses données et son dossier restent intacts.')}
        confirmLabel={tr('Archiver')}
        cancelLabel={tr('Annuler')}
        pendingLabel={tr('Archivage…')}
        onConfirm={() => move('archive')}
      />
    </div>
  );
}
