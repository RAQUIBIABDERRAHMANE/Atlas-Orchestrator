'use client';
import { type AgentInfo, ASSISTANT_EFFORTS, CLAUDE_MODELS, isRunner, type Language, LANGUAGE_NAMES, LANGUAGES, type SettingsDocument, tr } from '@atlas/shared';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { Backups } from '@/components/atlas/backups';
import { DesktopPanel } from '@/components/atlas/desktop';
import { FormMessage, useSave } from '@/components/atlas/project-form';
import { ReleasePanel } from '@/components/atlas/releases';
import { Loaded, PageHeader, Panel } from '@/components/atlas/ui';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { NumberField } from '@/components/base/number-field/number-field';
import { Select, SelectItem } from '@/components/base/select/select';
import { Switch } from '@/components/base/switch/switch';
import { toast } from '@/components/base/toast/toast';
import { EffortField, keepEffort, ModelField } from '@/components/atlas/runtime/options';
import { api, messageOf, useApi } from '@/lib/api';
import { EFFORT, parseList } from '@/lib/labels';
import { OVERVIEWS } from '@/lib/overviews';

function SettingsForm({ settings, onSaved }: { settings: SettingsDocument; onSaved: (s: SettingsDocument) => void }) {
  const [loaded, setLoaded] = useState(settings.values);
  const [values, setValues] = useState(settings.values);
  const [branches, setBranches] = useState(settings.values.protectedBranches.join(', '));
  const save = useSave();
  const agents = useApi<AgentInfo[]>('/agents');
  const set = (patch: Partial<typeof values>) => {
    save.clear(...Object.keys(patch));
    setValues({ ...values, ...patch });
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={save.submit(async () => {
        // Only what was changed here: the rest of this page saves its own choices.
        const now = { ...values, protectedBranches: parseList(branches) };
        const mine = Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(loaded[k as keyof typeof loaded])));
        const saved = await api<SettingsDocument>('PATCH', '/settings', { version: settings.version, ...mine });
        setLoaded(saved.values);
        onSaved(saved);
        toast(tr('Réglages enregistrés'), { status: 'success' });
      })}
    >
      <Panel title={tr('Réponses et documents d’Atlas')}>
        <p className="mb-4 text-body-regular text-text-secondary">{tr('Atlas passe par Claude Code, avec ton abonnement. Il ne lui donne ici aucun outil : ni fichiers, ni commandes, ni Internet.')}</p>
        <div className="flex max-w-xl flex-col gap-4">
          <ModelField agent={{ models: CLAUDE_MODELS }} required value={values.assistantModel} onChange={(m) => m && set({ assistantModel: m })} error={save.fields.assistantModel} />
          <Select label={tr('Effort demandé')} selectedKey={values.assistantEffort} onSelectionChange={(k) => set({ assistantEffort: k as typeof values.assistantEffort })}>
            {ASSISTANT_EFFORTS.map((e) => (
              <SelectItem key={e} id={e}>
                {EFFORT[e]}
              </SelectItem>
            ))}
          </Select>
        </div>
      </Panel>
      <Panel title={tr('Exécution')}>
        <p className="mb-4 text-body-regular text-text-secondary">{tr('Les réponses et les rédactions d’Atlas comptent aussi dans la limite de sessions.')}</p>
        <div className="flex max-w-xl flex-col gap-4">
          <NumberField
            label={tr('Sessions simultanées au maximum')}
            minValue={1}
            maxValue={8}
            hint={save.fields.maxConcurrentSessions ?? tr('Au-delà de 2, ce PC a montré des lenteurs pendant les tests.')}
            isInvalid={!!save.fields.maxConcurrentSessions}
            value={values.maxConcurrentSessions}
            onChange={(n) => set({ maxConcurrentSessions: Number.isNaN(n) ? settings.values.maxConcurrentSessions : n })}
          />
          <NumberField
            label={tr('Durée maximale d’une tentative (minutes)')}
            minValue={1}
            maxValue={480}
            hint={save.fields.executionTimeoutMinutes ?? tr('Au-delà, Atlas arrête l’agent et garde ce qu’il a écrit.')}
            isInvalid={!!save.fields.executionTimeoutMinutes}
            value={values.executionTimeoutMinutes}
            onChange={(n) => set({ executionTimeoutMinutes: Number.isNaN(n) ? settings.values.executionTimeoutMinutes : n })}
          />
          <NumberField
            label={tr('Relances automatiques après un échec technique')}
            minValue={0}
            maxValue={3}
            hint={save.fields.automaticRetries ?? tr('Zéro : c’est toi qui relances. Chaque relance consomme ton abonnement.')}
            isInvalid={!!save.fields.automaticRetries}
            value={values.automaticRetries}
            onChange={(n) => set({ automaticRetries: Number.isNaN(n) ? settings.values.automaticRetries : n })}
          />
          <NumberField
            label={tr('Signaler un agent silencieux après (minutes)')}
            minValue={1}
            maxValue={240}
            hint={save.fields.stallMinutes ?? tr('Atlas te prévient, sans arrêter l’agent.')}
            isInvalid={!!save.fields.stallMinutes}
            value={values.stallMinutes}
            onChange={(n) => set({ stallMinutes: Number.isNaN(n) ? settings.values.stallMinutes : n })}
          />
          <NumberField
            label={tr('Durée maximale d’une vérification (minutes)')}
            minValue={1}
            maxValue={120}
            hint={save.fields.checkTimeoutMinutes ?? tr('Les commandes de vérification se règlent dans chaque projet.')}
            isInvalid={!!save.fields.checkTimeoutMinutes}
            value={values.checkTimeoutMinutes}
            onChange={(n) => set({ checkTimeoutMinutes: Number.isNaN(n) ? settings.values.checkTimeoutMinutes : n })}
          />
          <Switch isSelected={values.continueSessionsWhenUiCloses} onChange={(v) => set({ continueSessionsWhenUiCloses: v })}>
            {tr('Continuer les sessions quand l’interface se ferme')}
          </Switch>
          <Input
            label={tr('Dossier des copies de travail')}
            placeholder="D:\atlas-worktrees"
            hint={tr('Chaque tâche y a sa propre copie. Vide : un dossier d’Atlas dans ton profil Windows.')}
            inputDir="ltr"
            value={values.worktreesPath ?? ''}
            onChange={(v) => set({ worktreesPath: v })}
            {...save.field('worktreesPath')}
          />
        </div>
      </Panel>
      <Panel title={tr('Choix par défaut des agents')}>
        <p className="mb-4 text-body-regular text-text-secondary">{tr('Tu peux les changer à chaque lancement.')}</p>
        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          {agents.data?.filter((a) => isRunner(a.id)).map((a) => {
            const [m, e] = a.id === 'claude' ? (['claudeModel', 'claudeEffort'] as const) : (['codexModel', 'codexEffort'] as const);
            return (
              <Fragment key={a.id}>
                <ModelField agent={a} label={tr`Modèle de ${a.name}`} value={values[m]} onChange={(v) => set({ [m]: v, [e]: keepEffort(a, v, values[e]) })} error={save.fields[m]} />
                <EffortField agent={a} model={values[m]} label={tr`Effort de ${a.name}`} value={values[e]} onChange={(v) => set({ [e]: v })} />
              </Fragment>
            );
          })}
        </div>
      </Panel>
      <Panel title={tr('Projets')}>
        <div className="flex max-w-xl flex-col gap-4">
          <Input
            label={tr('Branches protégées')}
            hint={tr('Toute fusion vers ces branches demandera ton accord. Sépare les noms par des virgules.')}
            inputDir="ltr"
            value={branches}
            onChange={(v) => {
              save.clear('protectedBranches');
              setBranches(v);
            }}
            {...save.field('protectedBranches')}
          />
        </div>
      </Panel>
      <FormMessage>{save.message}</FormMessage>
      <Button type="submit" className="self-start" disabled={save.saving}>
        {save.saving ? tr('Enregistrement…') : tr('Enregistrer')}
      </Button>
    </form>
  );
}

/** Saved at once: the page is then drawn again in the new language. */
function LanguagePanel({ settings }: { settings: SettingsDocument }) {
  const [saving, setSaving] = useState(false);
  const choose = async (language: Language) => {
    if (language === settings.values.language) return;
    setSaving(true);
    try {
      await api('PATCH', '/settings', { version: settings.version, language });
      location.reload();
    } catch (error) {
      toast(messageOf(error), { status: 'error' });
      setSaving(false);
    }
  };
  return (
    <Panel title={settings.values.language === 'fr' ? 'Langue · Language' : 'Language · Langue'}>
      <div className="max-w-xl">
        <Select
          label={tr('Langue d’Atlas')}
          isDisabled={saving}
          selectedKey={settings.values.language}
          onSelectionChange={(k) => void choose(k as Language)}
        >
          {LANGUAGES.map((l) => (
            <SelectItem key={l} id={l}>
              {LANGUAGE_NAMES[l]}
            </SelectItem>
          ))}
        </Select>
        <p className="mt-2 text-body-2-regular text-text-secondary">{tr('Ce qui est déjà écrit dans l’historique reste dans sa langue. Dans le chat, Atlas répond dans la langue de ton message.')}</p>
      </div>
    </Panel>
  );
}

export default function SettingsPage() {
  const settings = useApi<SettingsDocument>('/settings');
  return (
    <>
      <PageHeader title={tr('Réglages')} />
      <Loaded {...settings}>{(data) => <div className="mb-6"><LanguagePanel settings={data} /></div>}</Loaded>
      <Loaded {...settings} error={undefined}>{(data) => <SettingsForm settings={data} onSaved={settings.setData} />}</Loaded>
      <div className="mt-6 flex flex-col gap-6">
        <DesktopPanel />
        <ReleasePanel onChange={settings.reload} />
        <Backups />
        <Panel title={tr('Tous les projets à la fois')}>
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {OVERVIEWS.map((o) => (
              <li key={o.href}>
                <Link href={o.href} className="-mx-3 block rounded-xl px-3 py-2.5 outline-none transition-colors duration-150 hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring">
                  <span className="block text-body-medium">{o.label}</span>
                  <span className="block text-body-2-regular text-text-secondary">{o.detail}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
