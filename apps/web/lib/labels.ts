import { type Agent, type Attention, type CheckStatus, type DocumentStatus, type EventType, type ExecutionStatus, type ItemKind, type ItemStatus, type ProjectStatus, type RepositoryState, type ReviewResult, type RunStatus, type Signal, type SkillSource, type Task, type TaskStatus, tr, type Verdict } from '@atlas/shared';
import { AGENT_LABELS, dates } from '@atlas/shared';
import type { ChipColor } from '@/components/base/badges/chip';

export const STATUS: Record<ProjectStatus, { label: string; color: ChipColor }> = {
  Idea: { get label() { return tr('Idée'); }, color: 'purple' },
  Discovery: { get label() { return tr('Découverte'); }, color: 'cyan' },
  Planning: { get label() { return tr('Planification'); }, color: 'blue' },
  Active: { get label() { return tr('Actif'); }, color: 'lime' },
  Paused: { get label() { return tr('En pause'); }, color: 'yellow' },
  Completed: { get label() { return tr('Terminé'); }, color: 'gray' },
  Archived: { get label() { return tr('Archivé'); }, color: 'neutral' },
};

export const REPOSITORY: Record<RepositoryState, { label: string; problem: boolean }> = {
  none: { get label() { return tr('Aucun dossier associé'); }, problem: false },
  missing: { get label() { return tr('Dossier introuvable'); }, problem: true },
  'not-git': { get label() { return tr("Ce dossier n'est pas un dépôt Git"); }, problem: true },
  git: { get label() { return tr('Dépôt Git détecté'); }, problem: false },
};

export const DOCUMENT_STATUS: Record<DocumentStatus, { label: string; color: ChipColor }> = {
  Draft: { get label() { return tr('Brouillon'); }, color: 'yellow' },
  'In Review': { get label() { return tr('En relecture'); }, color: 'blue' },
  Approved: { get label() { return tr('Approuvé'); }, color: 'lime' },
  Superseded: { get label() { return tr('Remplacé'); }, color: 'gray' },
};

export const TASK_STATUS: Record<TaskStatus, { label: string; color: ChipColor }> = {
  Backlog: { get label() { return tr('En réserve'); }, color: 'gray' },
  Todo: { get label() { return tr('À faire'); }, color: 'purple' },
  Ready: { get label() { return tr('Prête'); }, color: 'cyan' },
  'In Progress': { get label() { return tr('En cours'); }, color: 'blue' },
  Blocked: { get label() { return tr('Bloquée'); }, color: 'rose' },
  'In Review': { get label() { return tr('En revue'); }, color: 'yellow' },
  Testing: { get label() { return tr('En test'); }, color: 'orange' },
  Done: { get label() { return tr('Terminée'); }, color: 'lime' },
  Cancelled: { get label() { return tr('Annulée'); }, color: 'neutral' },
};
export const PRIORITY: Record<Task['priority'], string> = { get P0() { return tr('P0 · indispensable'); }, get P1() { return tr('P1 · important'); }, get P2() { return tr('P2 · plus tard'); } };
export const AGENT = AGENT_LABELS;
export const SIZE: Record<NonNullable<Task['size']>, string> = { get S() { return tr('Petite'); }, get M() { return tr('Moyenne'); }, get L() { return tr('Grande'); } };
export const RISK: Record<NonNullable<Task['risk']>, string> = { get low() { return tr('Faible'); }, get medium() { return tr('Moyen'); }, get high() { return tr('Élevé'); } };

export const RUN_STATUS: Record<RunStatus, string> = {
  get Queued() { return tr('En attente d’une place'); },
  get Running() { return tr('En cours'); },
  get Completed() { return tr('Terminé'); },
  get Failed() { return tr('Échec'); },
  get Cancelled() { return tr('Arrêté'); },
  get 'Timed Out'() { return tr('Délai dépassé'); },
  get Interrupted() { return tr('Interrompu'); },
  get Unknown() { return tr('Résultat incertain'); },
};

export const EXECUTION_STATUS: Record<ExecutionStatus, { label: string; color: ChipColor }> = {
  Queued: { get label() { return tr('En attente'); }, color: 'gray' },
  Starting: { get label() { return tr('Démarrage'); }, color: 'cyan' },
  Running: { get label() { return tr('En cours'); }, color: 'blue' },
  Completed: { get label() { return tr('Terminée'); }, color: 'lime' },
  Failed: { get label() { return tr('Échec'); }, color: 'rose' },
  Cancelled: { get label() { return tr('Arrêtée'); }, color: 'neutral' },
  'Timed Out': { get label() { return tr('Délai dépassé'); }, color: 'orange' },
  Interrupted: { get label() { return tr('Interrompue'); }, color: 'orange' },
  Unknown: { get label() { return tr('Résultat incertain'); }, color: 'yellow' },
};
export const EVENT_TYPE: Record<EventType, string> = { get status() { return tr('Étape'); }, get message() { return tr('Message'); }, get command() { return tr('Commande'); }, get output() { return tr('Résultat'); }, get file() { return tr('Fichier'); }, get refusal() { return tr('Refus'); }, get error() { return tr('Erreur'); }, get notice() { return tr('À vérifier'); } };

export const CHECK_STATUS: Record<CheckStatus, { label: string; color: ChipColor }> = {
  Queued: { get label() { return tr('En attente'); }, color: 'gray' },
  Running: { get label() { return tr('En cours'); }, color: 'blue' },
  Passed: { get label() { return tr('Réussie'); }, color: 'lime' },
  Failed: { get label() { return tr('Échec'); }, color: 'rose' },
  'Timed Out': { get label() { return tr('Délai dépassé'); }, color: 'orange' },
  Cancelled: { get label() { return tr('Arrêtée'); }, color: 'neutral' },
  Interrupted: { get label() { return tr('Interrompue'); }, color: 'orange' },
  'Not Run': { get label() { return tr('Non lancée'); }, color: 'yellow' },
};
export const REVIEW_RESULT: Record<ReviewResult, { label: string; color: ChipColor }> = {
  Approved: { get label() { return tr('Accepté'); }, color: 'lime' },
  'Changes Requested': { get label() { return tr('À corriger'); }, color: 'yellow' },
  Rejected: { get label() { return tr('Refusé'); }, color: 'rose' },
};
export const VERDICT: Record<Verdict, string> = { get unverified() { return tr('Non vérifié'); }, get met() { return tr('Rempli'); }, get unmet() { return tr('Non rempli'); } };
export const ATTENTION: Record<Attention['kind'], { label: string; color: ChipColor }> = {
  command: { get label() { return tr('Accord demandé'); }, color: 'orange' },
  question: { get label() { return tr('Question'); }, color: 'orange' },
  approval: { get label() { return tr('À approuver'); }, color: 'yellow' },
  silent: { get label() { return tr('Silencieux'); }, color: 'orange' },
  blocked: { get label() { return tr('Bloquée'); }, color: 'rose' },
  review: { get label() { return tr('À relire'); }, color: 'yellow' },
  idle: { get label() { return tr('À relancer'); }, color: 'blue' },
  prerequisite: { get label() { return tr('Sans issue'); }, color: 'purple' },
  held: { get label() { return tr('Limite atteinte'); }, color: 'gray' },
};
export const SIGNAL: Record<Signal['kind'], { label: string; color: ChipColor }> = {
  blocked: { get label() { return tr('Bloquée'); }, color: 'rose' },
  check: { get label() { return tr('Vérification'); }, color: 'rose' },
  uncertain: { get label() { return tr('Incertain'); }, color: 'yellow' },
  review: { get label() { return tr('Reprise'); }, color: 'yellow' },
  late: { get label() { return tr('Retard'); }, color: 'orange' },
  risk: { get label() { return tr('Risque'); }, color: 'purple' },
};
export const FILE_CHANGE: Record<string, string> = { get A() { return tr('Ajouté'); }, get M() { return tr('Modifié'); }, get D() { return tr('Supprimé'); }, get R() { return tr('Renommé'); }, get T() { return tr('Type changé'); }, get U() { return tr('En conflit'); } };

export const ITEM_KIND: Record<ItemKind, string> = { get decision() { return tr('Décision'); }, get assumption() { return tr('Hypothèse'); }, get question() { return tr('Question'); } };
const ITEM_STATUS: Record<ItemStatus, string> = { get proposed() { return tr('proposé'); }, get confirmed() { return tr('confirmé'); }, get dismissed() { return tr('écarté'); } };
export const EFFORT: Record<string, string> = { get low() { return tr('faible'); }, get medium() { return tr('moyen'); }, get high() { return tr('élevé'); }, get xhigh() { return tr('très élevé'); }, get max() { return tr('maximal'); } };

export { ACTIONS } from '@atlas/shared';

/** Where an installed skill comes from. */
export const SKILL_SOURCE: Record<SkillSource, string> = { get pc() { return tr('De ce PC'); }, get github() { return tr('De GitHub'); }, get own() { return tr('Écrite par toi'); } };

export const FIELDS: Record<string, string> = {
  get language() { return tr('Langue'); },
  get checkReleases() { return tr('Prévenir des nouvelles versions'); },
  get command() { return tr('Commande'); },
  get remembered() { return tr('Pour tout le projet'); },
  get note() { return tr('Note'); },
  get items() { return tr('Éléments'); },
  get name() { return tr('Nom'); },
  get description() { return tr('Description'); },
  get status() { return tr('Statut'); },
  get repositoryPath() { return tr('Dossier du dépôt'); },
  get protectedBranches() { return tr('Branches protégées'); },
  get maxConcurrentSessions() { return tr('Sessions simultanées'); },
  get continueSessionsWhenUiCloses() { return tr("Sessions après fermeture de l'interface"); },
  get worktreesPath() { return tr('Dossier des worktrees'); },
  get assistantModel() { return tr('Modèle d’Atlas'); },
  get assistantEffort() { return tr('Effort demandé'); },
  get documentStatus() { return tr('Statut'); },
  get itemStatus() { return tr('État'); },
  get kind() { return tr('Type'); },
  get text() { return tr('Texte'); },
  get changeSummary() { return tr('Résumé'); },
  get checksum() { return tr('Empreinte'); },
  get title() { return tr('Titre'); },
  get tasks() { return tr('Tâches'); },
  get objective() { return tr('Objectif'); },
  get targetDate() { return tr('Date cible'); },
  get acceptanceCriteria() { return tr('Critères d’acceptation'); },
  get priority() { return tr('Priorité'); },
  get agent() { return tr('Confiée à'); },
  get size() { return tr('Taille'); },
  get risk() { return tr('Risque'); },
  get labels() { return tr('Étiquettes'); },
  get epic() { return tr('Épic'); },
  get milestone() { return tr('Jalon'); },
  get dependsOn() { return tr('Dépend de'); },
  get approved() { return tr('Approuvée'); },
  get taskStatus() { return tr('Statut'); },
  get reason() { return tr('Raison'); },
  get evidence() { return tr('Preuve'); },
  get override() { return tr('Acceptée sans preuve'); },
  get tasksAdded() { return tr('Tâches ajoutées'); },
  get epicsAdded() { return tr('Épics ajoutés'); },
  get milestonesAdded() { return tr('Jalons ajoutés'); },
  get removedTasks() { return tr('Tâches retirées'); },
  get setupCommand() { return tr('Commande de préparation'); },
  get previewCommand() { return tr('Construction de l’aperçu'); },
  get previewFolder() { return tr('Dossier de l’aperçu'); },
  get previewIsolated() { return tr('Aperçu construit isolé'); },
  get claudeModel() { return tr('Modèle de Claude Code'); },
  get claudeEffort() { return tr('Effort de Claude Code'); },
  get codexModel() { return tr('Modèle de Codex'); },
  get codexEffort() { return tr('Effort de Codex'); },
  get executionTimeoutMinutes() { return tr('Durée maximale (minutes)'); },
  get automaticRetries() { return tr('Relances automatiques'); },
  get executionStatus() { return tr('Résultat'); },
  get model() { return tr('Modèle demandé'); },
  get effort() { return tr('Effort demandé'); },
  get timeoutMinutes() { return tr('Durée maximale (minutes)'); },
  get instructions() { return tr('Consignes'); },
  get allowUnmerged() { return tr('Lancée sans un travail déjà terminé'); },
  get automatic() { return tr('Relance automatique'); },
  get filesChanged() { return tr('Fichiers modifiés'); },
  get commit() { return tr('Commit'); },
  get branch() { return tr('Branche'); },
  get path() { return tr('Dossier'); },
  get file() { return tr('Fichier'); },
  get stopRunning() { return tr('Sessions arrêtées aussi'); },
  get error() { return tr('Erreur'); },
  get checks() { return tr('Vérifications'); },
  get checkStatus() { return tr('Résultat'); },
  get reviewResult() { return tr('Décision'); },
  get feedback() { return tr('Retour'); },
  get exceptions() { return tr('Ce qui manquait'); },
  get files() { return tr('Fichiers'); },
  get skillSource() { return tr('Provenance'); },
  get origin() { return tr('Adresse'); },
  get entries() { return tr('Éléments'); },
  get stallMinutes() { return tr('Alerte de silence (minutes)'); },
  get checkTimeoutMinutes() { return tr('Durée maximale d’une vérification (minutes)'); },
};

export function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return tr('vide');
  if (field === 'status') return STATUS[value as ProjectStatus]?.label ?? String(value);
  if (field === 'documentStatus') return DOCUMENT_STATUS[value as DocumentStatus]?.label ?? String(value);
  if (field === 'taskStatus') return TASK_STATUS[value as TaskStatus]?.label ?? String(value);
  if (field === 'executionStatus') return EXECUTION_STATUS[value as ExecutionStatus]?.label ?? String(value);
  if (field === 'checkStatus') return CHECK_STATUS[value as CheckStatus]?.label ?? String(value);
  if (field === 'reviewResult') return REVIEW_RESULT[value as ReviewResult]?.label ?? String(value);
  if (field === 'agent') return AGENT[value as Agent] ?? String(value);
  if (field === 'size') return SIZE[value as 'S'] ?? String(value);
  if (field === 'risk') return RISK[value as 'low'] ?? String(value);
  if (field === 'targetDate') return formatDay(String(value));
  if (field === 'skillSource') return SKILL_SOURCE[value as SkillSource] ?? String(value);
  if (field === 'itemStatus') return ITEM_STATUS[value as ItemStatus] ?? String(value);
  if (field === 'kind') return ITEM_KIND[value as ItemKind] ?? String(value);
  if (/effort$/i.test(field)) return EFFORT[String(value)] ?? String(value);
  if (field === 'checksum' || field === 'commit') return String(value).slice(0, 12);
  if (typeof value === 'boolean') return value ? tr('oui') : tr('non');
  const text = Array.isArray(value) ? value.join(', ') || tr('aucune') : String(value);
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

const dateTime = dates({ dateStyle: 'medium', timeStyle: 'short' });
export const formatDate = (iso: string) => dateTime.format(new Date(iso));

export const formatDuration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  return s < 3600 ? tr`${Math.floor(s / 60)} min ${s % 60} s` : tr`${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};

/** For long periods, where seconds do not matter. */
export const formatSpan = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return formatDuration(ms);
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? tr`${hours} h ${minutes % 60} min` : tr`${Math.floor(hours / 24)} j ${hours % 24} h`;
};

const day = dates({ dateStyle: 'long' });
/** For a YYYY-MM-DD date, which has no time zone. */
export const formatDay = (date: string) => day.format(new Date(`${date}T00:00`));

/** "main, release" to a list; an empty field means an empty list. */
export const parseList = (text: string) => text.split(',').map((b) => b.trim()).filter(Boolean);
