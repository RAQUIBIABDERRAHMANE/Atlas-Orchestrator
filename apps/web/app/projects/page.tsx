'use client';
import { type Project, PROJECT_STATUSES, type ProjectStatus, tr } from '@atlas/shared';
import { RiAddLine, RiSearchLine } from '@remixicon/react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { FormMessage, ProjectFields, useSave, valuesOf } from '@/components/atlas/project-form';
import { Loaded, PageHeader, Panel, ProjectList } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { api, useApi } from '@/lib/api';
import { STATUS } from '@/lib/labels';

function CreateForm({ close }: { close: () => void }) {
  const router = useRouter();
  const [values, setValues] = useState(valuesOf());
  const save = useSave();
  return (
    <form
      noValidate
      className="flex min-h-0 flex-col gap-2"
      onSubmit={save.submit(async () => {
        const project = await api<Project>('POST', '/projects', values);
        router.push(`/projects/${project.id}`);
      })}
    >
      <ModalHeader title={tr('Nouveau projet')} closeLabel={tr('Fermer')} />
      <ModalBody>
        <div className="flex flex-col gap-4 pb-2">
          <ProjectFields values={values} onChange={setValues} save={save} />
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={close}>
          {tr('Annuler')}
        </Button>
        <Button type="submit" disabled={save.saving}>
          {save.saving ? tr('Création…') : tr('Créer le projet')}
        </Button>
      </ModalFooter>
    </form>
  );
}

function Projects() {
  const router = useRouter();
  const param = useSearchParams().get('status');
  const status = PROJECT_STATUSES.includes(param as ProjectStatus) ? (param as ProjectStatus) : 'open';
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const projects = useApi<Project[]>('/projects');
  const needle = search.trim().toLocaleLowerCase('fr');
  const matches = (p: Project) =>
    (status === 'open' ? p.status !== 'Archived' : p.status === status) && `${p.name}\n${p.description}`.toLocaleLowerCase('fr').includes(needle);

  return (
    <>
      <PageHeader title={tr('Projets')}>
        <Button leadingIcon={RiAddLine} onClick={() => setCreating(true)}>
          {tr('Nouveau projet')}
        </Button>
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-80" aria-label={tr('Chercher un projet')} placeholder={tr('Chercher un projet')} leadingIcon={RiSearchLine} value={search} onChange={setSearch} />
        <Select className="w-52" aria-label={tr('Filtrer par statut')} selectedKey={status} onSelectionChange={(k) => router.replace(k === 'open' ? '/projects' : `/projects?status=${k}`)}>
          <SelectItem id="open">{tr('Tous sauf archivés')}</SelectItem>
          {PROJECT_STATUSES.map((s) => (
            <SelectItem key={s} id={s}>
              {STATUS[s].label}
            </SelectItem>
          ))}
        </Select>
      </div>
      <Panel>
        <Loaded {...projects}>
          {(all) => {
            const shown = all.filter(matches);
            if (shown.length) return <ProjectList projects={shown} />;
            return <p className="text-body-regular text-text-secondary">{all.length ? tr('Aucun projet ne correspond à ces filtres.') : tr('Aucun projet pour l’instant. Crée le premier avec « Nouveau projet ».')}</p>;
          }}
        </Loaded>
      </Panel>
      <Modal isOpen={creating} onOpenChange={setCreating} size="md">
        {({ close }) => <CreateForm close={close} />}
      </Modal>
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Projects />
    </Suspense>
  );
}
