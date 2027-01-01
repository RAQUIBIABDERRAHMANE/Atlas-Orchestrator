'use client';
import { type Skill, type SkillDetail, tr } from '@atlas/shared';
import { useState } from 'react';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { Content, Warnings } from '@/components/atlas/skills/content';
import { Loaded, TEXT_LINK } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '@/components/base/modal/modal';
import { Textarea } from '@/components/base/textarea/textarea';
import { toast } from '@/components/base/toast/toast';
import { api, useApi } from '@/lib/api';

function Fields({ skill, onDone, onClose }: { skill?: SkillDetail; onDone: () => unknown; onClose: () => void }) {
  const [v, setV] = useState({ name: skill?.name ?? '', description: skill?.description ?? '', instructions: skill?.text.trim() ?? '' });
  const save = useSave();
  const set = (key: keyof typeof v) => (value: string) => {
    save.clear(key);
    setV({ ...v, [key]: value });
  };
  const area = (key: 'description' | 'instructions', label: string, hint: string, rows: number) => (
    <Textarea label={label} rows={rows} autoResize maxRows={16} value={v[key]} onChange={set(key)} isInvalid={!!save.fields[key]} hint={save.fields[key] ?? hint} />
  );
  return (
    <form
      noValidate
      className="flex min-h-0 flex-col gap-2"
      onSubmit={save.submit(async () => {
        await (skill ? api('PATCH', `/skills/${skill.id}`, { ...v, version: skill.version }) : api('POST', '/skills', v));
        toast(skill ? tr('Compétence enregistrée') : tr('Compétence ajoutée'), { status: 'success' });
        await onDone();
        onClose();
      })}
    >
      <ModalBody>
        <div className="flex flex-col gap-4 pb-2">
          <Input label={tr('Nom')} isRequired validationBehavior="aria" maxLength={64} value={v.name} onChange={set('name')} {...save.field('name')} />
          {area('description', tr('Quand l’utiliser'), tr('L’agent lit cette phrase pour savoir si elle sert à sa tâche.'), 2)}
          {area('instructions', tr('Instructions'), tr('La méthode à suivre, étape par étape.'), 8)}
          <FormMessage>{save.message}</FormMessage>
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {tr('Annuler')}
        </Button>
        <Button type="submit" disabled={save.saving}>
          {tr('Enregistrer')}
        </Button>
      </ModalFooter>
    </form>
  );
}

export const NewSkill = ({ onDone, onClose }: { onDone: () => unknown; onClose: () => void }) => (
  <Modal isOpen onOpenChange={(on) => !on && onClose()} isDismissable={false} size="lg">
    <ModalHeader title={tr('Écrire une compétence')} closeLabel={tr('Fermer')} />
    <Fields onDone={onDone} onClose={onClose} />
  </Modal>
);

/** One the owner wrote can be changed. The others are read as they were installed. */
export function OpenSkill({ skill, onDone, onClose }: { skill: Skill; onDone: () => unknown; onClose: () => void }) {
  const detail = useApi<SkillDetail>(`/skills/${skill.id}`);
  const own = skill.source === 'own';
  return (
    <Modal isOpen onOpenChange={(on) => !on && onClose()} isDismissable={!own} size="lg">
      <ModalHeader title={skill.name} description={own ? undefined : skill.description} closeLabel={tr('Fermer')} />
      {own && detail.data ? (
        <Fields skill={detail.data} onDone={onDone} onClose={onClose} />
      ) : (
        <ModalBody>
          <div className="flex flex-col gap-4 pb-4">
            <Loaded {...detail}>
              {(d) => (
                <>
                  {d.origin && (
                    <p className="break-all text-caption-1-regular text-text-secondary">
                      {tr('Copiée depuis')}{' '}
                      {d.source === 'github' ? (
                        <a className={TEXT_LINK} href={d.origin} target="_blank" rel="noreferrer">
                          {d.origin}
                        </a>
                      ) : (
                        d.origin
                      )}
                    </p>
                  )}
                  <Warnings {...d} />
                  <Content {...d} />
                </>
              )}
            </Loaded>
          </div>
        </ModalBody>
      )}
    </Modal>
  );
}
