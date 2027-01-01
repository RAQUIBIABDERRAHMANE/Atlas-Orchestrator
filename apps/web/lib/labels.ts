import type { Agent, Attention, CheckStatus, DocumentStatus, EventType, ExecutionStatus, ItemKind, ItemStatus, ProjectStatus, RepositoryState, ReviewResult, RunStatus, Signal, SkillSource, Task, TaskStatus, Verdict } from '@atlas/shared';
import { AGENT_LABELS, dates } from '@atlas/shared';
import type { ChipColor } from '@/components/base/badges/chip';

export const STATUS: Record<ProjectStatus, { label: string; color: ChipColor }> = {
  Idea: { label: 'Idée', color: 'purple' },
  Discovery: { label: 'Découverte', color: 'cyan' },
  Planning: { label: 'Planification', color: 'blue' },
  Active: { label: 'Actif', color: 'lime' },
  Paused: { label: 'En pause', color: 'yellow' },
  Completed: { label: 'Terminé', color: 'gray' },
  Archived: { label: 'Archivé', color: 'neutral' },
};

export const REPOSITORY: Record<RepositoryState, { label: string; problem: boolean }> = {
  none: { label: 'Aucun dossier associé', problem: false },
  missing: { label: 'Dossier introuvable', problem: true },
  'not-git': { label: "Ce dossier n'est pas un dépôt Git", problem: true },
  git: { label: 'Dépôt Git détecté', problem: false },
};

export const DOCUMENT_STATUS: Record<DocumentStatus, { label: string; color: ChipColor }> = {
  Draft: { label: 'Brouillon', color: 'yellow' },
  'In Review': { label: 'En relecture', color: 'blue' },
  Approved: { label: 'Approuvé', color: 'lime' },
  Superseded: { label: 'Remplacé', color: 'gray' },
};

export const TASK_STATUS: Record<TaskStatus, { label: string; color: ChipColor }> = {
  Backlog: { label: 'En réserve', color: 'gray' },
  Todo: { label: 'À faire', color: 'purple' },
  Ready: { label: 'Prête', color: 'cyan' },
  'In Progress': { label: 'En cours', color: 'blue' },
  Blocked: { label: 'Bloquée', color: 'rose' },
  'In Review': { label: 'En revue', color: 'yellow' },
  Testing: { label: 'En test', color: 'orange' },
  Done: { label: 'Terminée', color: 'lime' },
  Cancelled: { label: 'Annulée', color: 'neutral' },
};
export const PRIORITY: Record<Task['priority'], string> = { P0: 'P0 · indispensable', P1: 'P1 · important', P2: 'P2 · plus tard' };
export const AGENT = AGENT_LABELS;
export const SIZE: Record<NonNullable<Task['size']>, string> = { S: 'Petite', M: 'Moyenne', L: 'Grande' };
export const RISK: Record<NonNullable<Task['risk']>, string> = { low: 'Faible', medium: 'Moyen', high: 'Élevé' };

export const RUN_STATUS: Record<RunStatus, string> = {
  Queued: 'En attente d’une place',
  Running: 'En cours',
  Completed: 'Terminé',
  Failed: 'Échec',
  Cancelled: 'Arrêté',
  'Timed Out': 'Délai dépassé',
  Interrupted: 'Interrompu',
  Unknown: 'Résultat incertain',
};

export const EXECUTION_STATUS: Record<ExecutionStatus, { label: string; color: ChipColor }> = {
  Queued: { label: 'En attente', color: 'gray' },
  Starting: { label: 'Démarrage', color: 'cyan' },
  Running: { label: 'En cours', color: 'blue' },
  Completed: { label: 'Terminée', color: 'lime' },
  Failed: { label: 'Échec', color: 'rose' },
  Cancelled: { label: 'Arrêtée', color: 'neutral' },
  'Timed Out': { label: 'Délai dépassé', color: 'orange' },
  Interrupted: { label: 'Interrompue', color: 'orange' },
  Unknown: { label: 'Résultat incertain', color: 'yellow' },
};
export const EVENT_TYPE: Record<EventType, string> = { status: 'Étape', message: 'Message', command: 'Commande', output: 'Résultat', file: 'Fichier', refusal: 'Refus', error: 'Erreur', notice: 'À vérifier' };

export const CHECK_STATUS: Record<CheckStatus, { label: string; color: ChipColor }> = {
  Queued: { label: 'En attente', color: 'gray' },
  Running: { label: 'En cours', color: 'blue' },
  Passed: { label: 'Réussie', color: 'lime' },
  Failed: { label: 'Échec', color: 'rose' },
  'Timed Out': { label: 'Délai dépassé', color: 'orange' },
  Cancelled: { label: 'Arrêtée', color: 'neutral' },
  Interrupted: { label: 'Interrompue', color: 'orange' },
  'Not Run': { label: 'Non lancée', color: 'yellow' },
};
export const REVIEW_RESULT: Record<ReviewResult, { label: string; color: ChipColor }> = {
  Approved: { label: 'Accepté', color: 'lime' },
  'Changes Requested': { label: 'À corriger', color: 'yellow' },
  Rejected: { label: 'Refusé', color: 'rose' },
};
export const VERDICT: Record<Verdict, string> = { unverified: 'Non vérifié', met: 'Rempli', unmet: 'Non rempli' };
export const ATTENTION: Record<Attention['kind'], { label: string; color: ChipColor }> = {
  command: { label: 'Accord demandé', color: 'orange' },
  question: { label: 'Question', color: 'orange' },
  approval: { label: 'À approuver', color: 'yellow' },
  silent: { label: 'Silencieux', color: 'orange' },
  blocked: { label: 'Bloquée', color: 'rose' },
  review: { label: 'À relire', color: 'yellow' },
  idle: { label: 'À relancer', color: 'blue' },
  prerequisite: { label: 'Sans issue', color: 'purple' },
  held: { label: 'Limite atteinte', color: 'gray' },
};
export const SIGNAL: Record<Signal['kind'], { label: string; color: ChipColor }> = {
  blocked: { label: 'Bloquée', color: 'rose' },
  check: { label: 'Vérification', color: 'rose' },
  uncertain: { label: 'Incertain', color: 'yellow' },
  review: { label: 'Reprise', color: 'yellow' },
  late: { label: 'Retard', color: 'orange' },
  risk: { label: 'Risque', color: 'purple' },
};
export const FILE_CHANGE: Record<string, string> = { A: 'Ajouté', M: 'Modifié', D: 'Supprimé', R: 'Renommé', T: 'Type changé', U: 'En conflit' };

export const ITEM_KIND: Record<ItemKind, string> = { decision: 'Décision', assumption: 'Hypothèse', question: 'Question' };
const ITEM_STATUS: Record<ItemStatus, string> = { proposed: 'proposé', confirmed: 'confirmé', dismissed: 'écarté' };
export const EFFORT: Record<string, string> = { low: 'faible', medium: 'moyen', high: 'élevé', xhigh: 'très élevé', max: 'maximal' };

export { ACTIONS } from '@atlas/shared';

/** Where an installed skill comes from. */
export const SKILL_SOURCE: Record<SkillSource, string> = { pc: 'De ce PC', github: 'De GitHub', own: 'Écrite par toi' };

export const FIELDS: Record<string, string> = {
  language: 'Langue',
  checkReleases: 'Prévenir des nouvelles versions',
  command: 'Commande',
  remembered: 'Pour tout le projet',
  note: 'Note',
  items: 'Éléments',
  name: 'Nom',
  description: 'Description',
  status: 'Statut',
  repositoryPath: 'Dossier du dépôt',
  protectedBranches: 'Branches protégées',
  maxConcurrentSessions: 'Sessions simultanées',
  continueSessionsWhenUiCloses: "Sessions après fermeture de l'interface",
  worktreesPath: 'Dossier des worktrees',
  assistantModel: 'Modèle d’Atlas',
  assistantEffort: 'Effort demandé',
  documentStatus: 'Statut',
  itemStatus: 'État',
  kind: 'Type',
  text: 'Texte',
  changeSummary: 'Résumé',
  checksum: 'Empreinte',
  title: 'Titre',
  tasks: 'Tâches',
  objective: 'Objectif',
  targetDate: 'Date cible',
  acceptanceCriteria: 'Critères d’acceptation',
  priority: 'Priorité',
  agent: 'Confiée à',
  size: 'Taille',
  risk: 'Risque',
  labels: 'Étiquettes',
  epic: 'Épic',
  milestone: 'Jalon',
  dependsOn: 'Dépend de',
  approved: 'Approuvée',
  taskStatus: 'Statut',
  reason: 'Raison',
  evidence: 'Preuve',
  override: 'Acceptée sans preuve',
  tasksAdded: 'Tâches ajoutées',
  epicsAdded: 'Épics ajoutés',
  milestonesAdded: 'Jalons ajoutés',
  removedTasks: 'Tâches retirées',
  setupCommand: 'Commande de préparation',
  previewCommand: 'Construction de l’aperçu',
  previewFolder: 'Dossier de l’aperçu',
  previewIsolated: 'Aperçu construit isolé',
  claudeModel: 'Modèle de Claude Code',
  claudeEffort: 'Effort de Claude Code',
  codexModel: 'Modèle de Codex',
  codexEffort: 'Effort de Codex',
  executionTimeoutMinutes: 'Durée maximale (minutes)',
  automaticRetries: 'Relances automatiques',
  executionStatus: 'Résultat',
  model: 'Modèle demandé',
  effort: 'Effort demandé',
  timeoutMinutes: 'Durée maximale (minutes)',
  instructions: 'Consignes',
  allowUnmerged: 'Lancée sans un travail déjà terminé',
  automatic: 'Relance automatique',
  filesChanged: 'Fichiers modifiés',
  commit: 'Commit',
  branch: 'Branche',
  path: 'Dossier',
  file: 'Fichier',
  stopRunning: 'Sessions arrêtées aussi',
  error: 'Erreur',
  checks: 'Vérifications',
  checkStatus: 'Résultat',
  reviewResult: 'Décision',
  feedback: 'Retour',
  exceptions: 'Ce qui manquait',
  files: 'Fichiers',
  skillSource: 'Provenance',
  origin: 'Adresse',
  entries: 'Éléments',
  stallMinutes: 'Alerte de silence (minutes)',
  checkTimeoutMinutes: 'Durée maximale d’une vérification (minutes)',
};

export function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'vide';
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
  if (typeof value === 'boolean') return value ? 'oui' : 'non';
  const text = Array.isArray(value) ? value.join(', ') || 'aucune' : String(value);
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

const dateTime = dates({ dateStyle: 'medium', timeStyle: 'short' });
export const formatDate = (iso: string) => dateTime.format(new Date(iso));

export const formatDuration = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  return s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};

/** For long periods, where seconds do not matter. */
export const formatSpan = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return formatDuration(ms);
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} j ${hours % 24} h`;
};

const day = dates({ dateStyle: 'long' });
/** For a YYYY-MM-DD date, which has no time zone. */
export const formatDay = (date: string) => day.format(new Date(`${date}T00:00`));

/** "main, release" to a list; an empty field means an empty list. */
export const parseList = (text: string) => text.split(',').map((b) => b.trim()).filter(Boolean);
