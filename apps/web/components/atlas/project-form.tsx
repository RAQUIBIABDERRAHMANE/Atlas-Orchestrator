'use client';
import { EDITABLE_PROJECT_STATUSES, type Project, type ProjectStatus, tr } from '@atlas/shared';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Input } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { Textarea } from '@/components/base/textarea/textarea';
import { ApiFailure, messageOf } from '@/lib/api';
import { STATUS } from '@/lib/labels';

export interface ProjectValues {
  name: string;
  description: string;
  status: ProjectStatus;
  repositoryPath: string;
}

export const valuesOf = (p?: Project): ProjectValues => ({
  name: p?.name ?? '',
  description: p?.description ?? '',
  status: p?.status ?? 'Idea',
  repositoryPath: p?.repositoryPath ?? '',
});

/** Handles saving state and shows server messages next to the field they concern. */
export function useSave() {
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  const submit = (work: () => Promise<void>) => async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailure(null);
    try {
      await work();
    } catch (e) {
      setFailure({ message: messageOf(e), fields: e instanceof ApiFailure ? e.fields : {} });
    } finally {
      setSaving(false);
    }
  };
  const field = (name: string) => ({ isInvalid: !!failure?.fields[name], errorMessage: failure?.fields[name] });
  /** Drops the messages of fields being corrected. */
  const clear = (...names: string[]) =>
    setFailure((current) => {
      if (!current || !names.some((n) => n in current.fields)) return current;
      const fields = Object.fromEntries(Object.entries(current.fields).filter(([n]) => !names.includes(n)));
      return Object.keys(fields).length ? { ...current, fields } : null;
    });
  return { saving, message: failure?.message, fields: failure?.fields ?? {}, field, clear, submit };
}

export const FormMessage = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p role="alert" className="text-body-medium text-text-error-primary">
      {children}
    </p>
  ) : null;

export function ProjectFields({ values, onChange, save }: { values: ProjectValues; onChange: (v: ProjectValues) => void; save: ReturnType<typeof useSave> }) {
  const set = <K extends keyof ProjectValues>(key: K) => (value: ProjectValues[K]) => {
    save.clear(key);
    onChange({ ...values, [key]: value });
  };
  return (
    <>
      <Input label={tr('Nom')} isRequired validationBehavior="aria" maxLength={120} value={values.name} onChange={set('name')} {...save.field('name')} />
      <Textarea
        label={tr('Description')}
        rows={4}
        value={values.description}
        onChange={set('description')}
        isInvalid={!!save.fields.description}
        hint={save.fields.description ?? tr('L’idée, le but et les contraintes, en quelques lignes.')}
      />
      <Select label={tr('Statut')} selectedKey={values.status} onSelectionChange={(k) => set('status')(k as ProjectStatus)}>
        {EDITABLE_PROJECT_STATUSES.map((s) => (
          <SelectItem key={s} id={s}>
            {STATUS[s].label}
          </SelectItem>
        ))}
      </Select>
      <Input
        label={tr('Dossier du dépôt')}
        placeholder={tr('D:\\mon-projet')}
        hint={tr('Chemin complet sur ce PC. Facultatif. Les agents travaillent dans des copies séparées, jamais dans ce dossier.')}
        inputDir="ltr"
        value={values.repositoryPath}
        onChange={set('repositoryPath')}
        {...save.field('repositoryPath')}
      />
    </>
  );
}
