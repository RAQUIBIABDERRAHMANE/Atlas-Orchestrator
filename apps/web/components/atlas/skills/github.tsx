'use client';
import { plural, type Skill, type SkillPreview, tr } from '@atlas/shared';
import { useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Content, Warnings } from '@/components/atlas/skills/content';
import { Button } from '@/components/base/buttons/button';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { toast } from '@/components/base/toast/toast';
import { api } from '@/lib/api';

/** First the look, then the yes. What gets installed is what was shown. */
export function FromGithub({ onDone, onClose }: { onDone: () => unknown; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [seen, setSeen] = useState<SkillPreview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const save = useSave();
  const look = save.submit(async () => {
    const found = await api<SkillPreview>('POST', '/skills/github/preview', { url });
    setSeen(found);
    const free = found.skills.filter((s) => !s.installed && !s.problem);
    setPicked(free.length === 1 ? [free[0]!.key] : []);
  });
  const install = save.submit(async () => {
    const made = await api<Skill[]>('POST', '/skills/github', { token: seen!.token, keys: picked });
    toast(made.length > 1 ? tr`${made.length} compétences ajoutées` : tr('Compétence ajoutée'), { status: 'success' });
    await onDone();
    onClose();
  });
  return (
    <Modal isOpen onOpenChange={(on) => !on && onClose()} isDismissable={false} size="lg">
      <ModalHeader title={tr('Ajouter depuis GitHub')} description={tr('Atlas télécharge les fichiers et te les montre. Rien n’est lancé, et rien n’est installé avant ton accord.')} closeLabel={tr('Fermer')} />
      <form noValidate className="flex min-h-0 flex-col gap-2" onSubmit={seen ? install : look}>
        <ModalBody>
          <div className="flex flex-col gap-4 pb-2">
            <Input
              label={tr('Adresse')}
              inputDir="ltr"
              placeholder="https://github.com/auteur/depot"
              hint={tr('Un dépôt public, ou un dossier dedans.')}
              value={url}
              onChange={(value) => {
                save.clear('url');
                setUrl(value);
                setSeen(null);
              }}
              {...save.field('url')}
            />
            {seen && (
              <div className="enter-item">
                <p className="mb-3 break-words text-body-2-regular text-text-secondary">
                  {tr`${plural(seen.skills.length, tr('compétence'))} dans ${seen.repository}, version`}{' '}<span className="font-mono">{seen.commit.slice(0, 8)}</span>
                </p>
                <ul className="flex flex-col gap-3">
                  {seen.skills.map((s) => (
                    <li key={s.key} className="rounded-2xl border border-separator-border p-4">
                      <Checkbox isDisabled={s.installed || !!s.problem} isSelected={picked.includes(s.key)} onChange={(on) => setPicked(on ? [...picked, s.key] : picked.filter((k) => k !== s.key))}>
                        {s.name}
                      </Checkbox>
                      <p className="mt-1 break-words text-body-2-regular text-text-secondary">{s.problem ?? (s.installed ? tr('Déjà installée.') : s.description || tr('Sans description : les agents ne sauront pas quand l’utiliser.'))}</p>
                      {!s.problem && (
                        <div className="mt-3 flex flex-col gap-3">
                          <Warnings {...s} />
                          <details>
                            <summary className="w-fit cursor-pointer rounded-sm text-body-2-medium outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring">{tr('Lire son contenu')}</summary>
                            <div className="mt-2">
                              <Content {...s} />
                            </div>
                          </details>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <FormMessage>{save.message}</FormMessage>
          </div>
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            {tr('Annuler')}
          </Button>
          {seen ? (
            <Button type="submit" disabled={save.saving || !picked.length}>
              {save.saving ? tr('Installation…') : tr`Installer (${picked.length})`}
            </Button>
          ) : (
            <Button type="submit" disabled={save.saving || !url.trim()}>
              {save.saving ? tr('Téléchargement…') : tr('Voir ce qu’il contient')}
            </Button>
          )}
        </ModalFooter>
      </form>
    </Modal>
  );
}
