'use client';
import { type LocalSkill, plural, type Skill, tr } from '@atlas/shared';
import { RiAddLine, RiDeleteBinLine, RiGithubLine, RiSearchLine } from '@remixicon/react';
import { useState } from 'react';
import { Arrivals, Arrive } from '@/components/atlas/arrive';
import { IconButton } from '@/components/atlas/icon-button';
import { weight } from '@/components/atlas/skills/content';
import { NewSkill, OpenSkill } from '@/components/atlas/skills/editor';
import { FromGithub } from '@/components/atlas/skills/github';
import { Loaded, PageHeader, Panel } from '@/components/atlas/ui';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { AlertDialog } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api, messageOf, useApi } from '@/lib/api';
import { SKILL_SOURCE } from '@/lib/labels';

function OnThisPc({ skills, onDone }: { skills: LocalSkill[]; onDone: () => unknown }) {
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState('');
  const needle = search.trim().toLocaleLowerCase('fr');
  const shown = skills.filter((s) => `${s.name}\n${s.description}`.toLocaleLowerCase('fr').includes(needle));
  const add = async (s: LocalSkill) => {
    setAdding(s.key);
    try {
      await api('POST', '/skills/local', { key: s.key });
      toast(tr('Compétence ajoutée'), { status: 'success' });
    } catch (e) {
      toast(tr('Ajout impossible'), { status: 'error', description: messageOf(e) });
    } finally {
      await onDone();
      setAdding('');
    }
  };
  if (!skills.length) return <p className="text-body-regular text-text-secondary">{tr('Aucune compétence dans les dossiers de Claude Code et de Codex.')}</p>;
  return (
    <>
      <Input className="mb-2 max-w-80" aria-label={tr('Chercher sur ce PC')} placeholder={tr('Chercher')} leadingIcon={RiSearchLine} value={search} onChange={setSearch} />
      <ul className="divide-y divide-separator-border">
        {shown.map((s) => (
          <li key={s.key} aria-label={s.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 basis-60">
              <p className="break-words text-body-medium">
                {s.name} <span className="ms-1 text-caption-1-regular text-text-secondary">{s.folder}</span>
              </p>
              <p className="line-clamp-2 break-words text-body-2-regular text-text-secondary">{s.problem ?? s.description}</p>
            </div>
            {s.installed ? (
              <Chip variant="caption" color="lime">
                {tr('Installée')}
              </Chip>
            ) : (
              <Button variant="secondary" size="small" aria-label={tr`Ajouter ${s.name}`} disabled={!!s.problem || !!adding} onClick={() => void add(s)}>
                {adding === s.key ? tr('Ajout…') : tr('Ajouter')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {!shown.length && <p className="py-3 text-body-regular text-text-secondary">{tr('Rien ne correspond à ces mots.')}</p>}
    </>
  );
}

export default function Skills() {
  const installed = useApi<Skill[]>('/skills');
  const local = useApi<LocalSkill[]>('/skills/local');
  const [open, setOpen] = useState<'new' | 'github' | Skill | null>(null);
  const [leaving, setLeaving] = useState<Skill | null>(null);
  const reload = () => Promise.all([installed.reload(), local.reload()]);
  const close = () => setOpen(null);
  const remove = async (s: Skill) => {
    try {
      await api('DELETE', `/skills/${s.id}`);
      toast(tr('Compétence retirée'), { status: 'success' });
    } catch (e) {
      toast(tr('Action impossible'), { status: 'error', description: messageOf(e) });
    }
    setLeaving(null);
    await reload();
  };
  return (
    <>
      <PageHeader title={tr('Compétences')}>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" leadingIcon={RiGithubLine} onClick={() => setOpen('github')}>
            {tr('Ajouter depuis GitHub')}
          </Button>
          <Button leadingIcon={RiAddLine} onClick={() => setOpen('new')}>
            {tr('Écrire la mienne')}
          </Button>
        </div>
      </PageHeader>
      <p className="mb-6 max-w-3xl text-body-regular text-text-secondary">{tr('Une compétence est une méthode de travail. Atlas prête celles installées ici à chaque agent, dans tous les projets, et l’agent lit celles qui servent à sa tâche. Elles ne lui donnent aucun droit de plus.')}</p>
      <div className="flex flex-col gap-6">
        <section aria-label={tr('Compétences installées')}>
          <Loaded {...installed}>
            {(all) => (
              <>
                <h2 className="mb-3 text-headline-semibold">{tr`Installées (${all.length})`}</h2>
                {!all.length && <p className="text-body-regular text-text-secondary">{tr('Aucune pour l’instant. Ajoutes-en une de ce PC ci-dessous, depuis GitHub, ou écris la tienne.')}</p>}
                <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  <Arrivals>
                    {all.map((s) => (
                      <Arrive key={s.id} aria-label={s.name} data-surface="raised" className="flex flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="min-w-0 break-words text-body-semibold">{s.name}</h3>
                          <IconButton label={tr`Retirer ${s.name}`} icon={RiDeleteBinLine} onClick={() => setLeaving(s)} />
                        </div>
                        <p className="line-clamp-3 flex-1 break-words text-body-2-regular text-text-secondary">{s.description || tr('Sans description.')}</p>
                        <div className="flex flex-wrap items-center gap-2 text-caption-1-regular text-text-secondary">
                          <Chip variant="caption">{SKILL_SOURCE[s.source]}</Chip>
                          <span className="flex-1">
                            {plural(s.fileCount, tr('fichier'))} · {weight(s.size)}
                          </span>
                          <Button variant="secondary" size="xs" aria-label={`${s.source === 'own' ? tr('Modifier') : tr('Voir')} ${s.name}`} onClick={() => setOpen(s)}>
                            {s.source === 'own' ? tr('Modifier') : tr('Voir')}
                          </Button>
                        </div>
                      </Arrive>
                    ))}
                  </Arrivals>
                </ul>
              </>
            )}
          </Loaded>
        </section>
        <Panel title={tr('Sur ce PC')}>
          <Loaded {...local}>{(skills) => <OnThisPc skills={skills} onDone={reload} />}</Loaded>
        </Panel>
      </div>
      {open === 'new' && <NewSkill onDone={reload} onClose={close} />}
      {open === 'github' && <FromGithub onDone={reload} onClose={close} />}
      {open && typeof open === 'object' && <OpenSkill skill={open} onDone={reload} onClose={close} />}
      <AlertDialog
        isOpen={!!leaving}
        onOpenChange={(on) => !on && setLeaving(null)}
        title={leaving ? tr`Retirer « ${leaving.name} » ?` : ''}
        description={tr('Les prochains agents ne la recevront plus. Le dossier d’origine, s’il est sur ce PC, ne change pas.')}
        confirmLabel={tr('Retirer')}
        cancelLabel={tr('Annuler')}
        pendingLabel={tr('Retrait…')}
        onConfirm={() => remove(leaving!)}
      />
    </>
  );
}
