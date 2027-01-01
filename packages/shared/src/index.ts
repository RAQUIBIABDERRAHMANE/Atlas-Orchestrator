import { z } from 'zod';
import { LANGUAGES, later, tr } from './i18n.js';

export * from './i18n.js';

/** Of this Atlas. A test keeps it equal to the one of the packages. */
export const VERSION = '0.2.0';
export interface Releases {
  version: string;
  /** Null for a copy that is published nowhere. */
  repository: string | null;
  /** Only when it is newer than this one, and the owner wants to know. */
  latest: { version: string; url: string } | null;
  checkedAt: string | null;
  error: string | null;
}

/** PRD Appendix A. */
export const PROJECT_STATUSES = ['Idea', 'Discovery', 'Planning', 'Active', 'Paused', 'Completed', 'Archived'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];
/** Archiving and reopening are separate actions, so an edit can never archive by accident. */
export const EDITABLE_PROJECT_STATUSES = PROJECT_STATUSES.filter((s) => s !== 'Archived') as Exclude<ProjectStatus, 'Archived'>[];

const absolutePath = z
  .string()
  .trim()
  .max(500)
  .refine((p) => /^[A-Za-z]:[\\/]/.test(p) || /^\/(?!\/)/.test(p), later('Indique un chemin absolu, par exemple D:\\mon-projet.'))
  .refine((p) => !p.split(/[\\/]/).includes('..'), later('Le chemin ne doit pas contenir « .. ».'));
const optionalPath = z.union([z.literal('').transform(() => null), z.null(), absolutePath]);

const branchName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^(?![-/.])(?!.*(\.\.|\/\/|@\{))[^\s~^:?*[\\]+(?<![/.])$/, later('Nom de branche invalide.'));
const branches = z.array(branchName).max(20).transform((b) => [...new Set(b)]);

const commandLine = z.string().trim().max(500).regex(/^[^\r\n]*$/, later('Écris la commande sur une seule ligne.'));
const projectCheck = z.strictObject({
  name: z.string().trim().min(1, later('Donne un nom à chaque vérification.')).max(60),
  // Atlas passes the command in a variable, where Windows does not expand a second one.
  command: commandLine.min(1, later('Écris la commande de chaque vérification.')).regex(/^[^%]*$/, later('Le signe % n’est pas accepté dans une vérification.')),
  /** False runs it with the owner's rights, for a command that needs the Internet or another folder. */
  isolated: z.boolean().default(true),
});
export type ProjectCheck = z.output<typeof projectCheck>;
/** Also for commands that Atlas proposes. */
export const projectCheckSchema = projectCheck;

/** How to show the website of a project. Without a command or a folder, Atlas looks by itself. */
const projectPreview = z.strictObject({
  command: z.union([z.literal('').transform(() => null), z.null(), commandLine.regex(/^[^%]*$/, later('Le signe % n’est pas accepté ici.'))]),
  folder: z.union([z.literal('').transform(() => null), z.null(), z.string().trim().max(300).regex(/^(?![\\/])(?!.*(^|[\\/])\.\.([\\/]|$))[^:*?"<>|\r\n]+$/, later('Indique un dossier du projet, par exemple « dist ».'))]),
  isolated: z.boolean().default(true),
});
export type ProjectPreview = z.output<typeof projectPreview>;

const projectFields = {
  get name() { return z.string().trim().min(1, tr('Donne un nom au projet.')).max(120); },
  description: z.string().trim().max(5000),
  status: z.enum(EDITABLE_PROJECT_STATUSES),
  repositoryPath: optionalPath,
  /** Null means the global setting applies. */
  protectedBranches: branches.nullable(),
  get checks() { return z.array(projectCheck).max(6, tr('6 vérifications au maximum.')).refine((c) => new Set(c.map((x) => x.name.toLowerCase())).size === c.length, tr('Donne un nom différent à chaque vérification.')); },
  preview: projectPreview,
  /** Run once in each new working copy, before the agent starts. */
  setupCommand: z.union([z.literal('').transform(() => null), z.null(), commandLine.min(1)]),
};

export const createProjectSchema = z.strictObject({
  name: projectFields.name,
  description: projectFields.description.default(''),
  status: projectFields.status.default('Idea'),
  repositoryPath: optionalPath.default(null),
});
export type CreateProject = z.input<typeof createProjectSchema>;

const version = z.number().int().positive();
export const updateProjectSchema = z.strictObject({ version, ...z.object(projectFields).partial().shape });
export type UpdateProject = z.input<typeof updateProjectSchema>;
export const versionSchema = z.strictObject({ version });

export type RepositoryState = 'none' | 'missing' | 'not-git' | 'git';
export interface Project {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  repositoryPath: string | null;
  repositoryState: RepositoryState;
  protectedBranches: string[] | null;
  setupCommand: string | null;
  /** Commands that check the work of agents, run when the owner asks. */
  checks: ProjectCheck[];
  preview: ProjectPreview;
  /** Atlas starts approved tasks by itself, checks their work and combines it. */
  autopilot: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const WITHOUT_XHIGH = ['low', 'medium', 'high', 'max'];
const CREDITS = later('Fable peut demander des crédits d’usage en plus de l’abonnement.');
/**
 * Claude Code cannot list its models, so Atlas keeps the list. Each version answered, or was refused only for
 * lack of credits (Fable), on 2026-12-29. The four short names always follow the latest version.
 */
export const CLAUDE_MODELS: AgentModel[] = [
  { id: 'sonnet', get name() { return tr('Sonnet (dernière version)'); }, efforts: EFFORTS },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6', efforts: EFFORTS },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', efforts: EFFORTS },
  { id: 'claude-sonnet-5', name: 'Sonnet 5', efforts: EFFORTS },
  { id: 'claude-sonnet-4-6', name: 'Sonnet 4.6', efforts: WITHOUT_XHIGH },
  { id: 'opus', get name() { return tr('Opus (dernière version)'); }, efforts: EFFORTS },
  { id: 'claude-opus-5-6', name: 'Opus 5.6', efforts: EFFORTS },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', efforts: EFFORTS },
  { id: 'claude-opus-5', name: 'Opus 5', efforts: EFFORTS },
  { id: 'claude-opus-4-8', name: 'Opus 4.8', efforts: EFFORTS },
  { id: 'claude-opus-4-7', name: 'Opus 4.7', efforts: EFFORTS },
  { id: 'claude-opus-4-6', name: 'Opus 4.6', efforts: WITHOUT_XHIGH },
  { id: 'fable', get name() { return tr('Fable (dernière version)'); }, efforts: EFFORTS, note: CREDITS },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', efforts: EFFORTS, note: CREDITS },
  { id: 'claude-fable-5-1', name: 'Fable 5.1', efforts: EFFORTS, note: CREDITS },
  { id: 'claude-fable-5', name: 'Fable 5', efforts: EFFORTS, note: CREDITS },
  { id: 'haiku', get name() { return tr('Haiku (dernière version)'); }, efforts: EFFORTS },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', efforts: EFFORTS },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5', efforts: [], get note() { return tr('Haiku 4.5 n’a pas de réglage d’effort.'); } },
];
/** Readable name of a model; Claude Code may add a date to the one it reports. Other names stay as they are. */
export const modelLabel = (id: string) => CLAUDE_MODELS.find((m) => m.id === id || id.startsWith(`${m.id}-20`))?.name ?? id;
export const ASSISTANT_EFFORTS = ['low', 'medium', 'high'] as const;

/** Starts with a letter or digit, so it can never be read as an option. */
const modelName = z.string().trim().regex(/^[A-Za-z0-9][\w.:[\]-]{0,99}$/, later('Nom de modèle invalide.'));
const effortName = z.string().trim().regex(/^[a-z]{1,20}$/, later('Effort invalide.'));
const timeoutMinutes = z.number().int().min(1, later('Une minute au minimum.')).max(480, later('8 heures au maximum.'));

export const settingsSchema = z.strictObject({
  /** Of the interface, and of what Atlas writes in it. An answer in the chat follows the language of the message. */
  language: z.enum(LANGUAGES),
  /** May Atlas ask GitHub for the latest version, once a day? Null until the owner answers: nothing is sent before. */
  checkReleases: z.boolean().nullable(),
  assistantModel: modelName,
  assistantEffort: z.enum(ASSISTANT_EFFORTS),
  maxConcurrentSessions: z.number().int().min(1).max(8),
  continueSessionsWhenUiCloses: z.boolean(),
  protectedBranches: branches,
  worktreesPath: optionalPath,
  /** Null means the CLI's own default. */
  claudeModel: modelName.nullable(),
  claudeEffort: effortName.nullable(),
  codexModel: modelName.nullable(),
  codexEffort: effortName.nullable(),
  executionTimeoutMinutes: timeoutMinutes,
  /** New attempts Atlas may start by itself after a technical failure. */
  automaticRetries: z.number().int().min(0).max(3),
  /** Minutes without any output before Atlas reports a session as silent. It never stops it. */
  stallMinutes: z.number().int().min(1, later('Une minute au minimum.')).max(240, later('4 heures au maximum.')),
  checkTimeoutMinutes: z.number().int().min(1, later('Une minute au minimum.')).max(120, later('2 heures au maximum.')),
});
export type Settings = z.output<typeof settingsSchema>;
export const DEFAULT_SETTINGS: Settings = {
  language: 'fr',
  checkReleases: null,
  assistantModel: 'sonnet',
  assistantEffort: 'medium',
  maxConcurrentSessions: 2,
  continueSessionsWhenUiCloses: true,
  protectedBranches: ['main', 'master'],
  worktreesPath: null,
  claudeModel: 'sonnet',
  claudeEffort: 'medium',
  codexModel: null,
  codexEffort: 'medium',
  executionTimeoutMinutes: 60,
  automaticRetries: 0,
  stallMinutes: 10,
  checkTimeoutMinutes: 10,
};
export const updateSettingsSchema = z.strictObject({ version, ...settingsSchema.partial().shape });
export type UpdateSettings = z.input<typeof updateSettingsSchema>;
export interface SettingsDocument {
  values: Settings;
  version: number;
  updatedAt: string | null;
}

export const AUDIT_ACTIONS = [
  'project.created',
  'project.updated',
  'project.archived',
  'project.reopened',
  'item.decided',
  'document.saved',
  'document.submitted',
  'document.returned',
  'document.approved',
  'document.rejected',
  'plan.proposed',
  'plan.discarded',
  'milestone.created',
  'milestone.updated',
  'milestone.deleted',
  'epic.created',
  'epic.updated',
  'epic.deleted',
  'task.created',
  'task.updated',
  'task.deleted',
  'task.approved',
  'task.moved',
  'execution.launched',
  'execution.stopped',
  'execution.ended',
  'execution.stalled',
  'command.allowed',
  'command.refused',
  'command.withdrawn',
  'recap.confirmed',
  'autopilot.on',
  'autopilot.off',
  'work.combined',
  'work.removed',
  'work.merged',
  'work.unmerged',
  'work.sent',
  'check.started',
  'check.ended',
  'review.recorded',
  'workspace.cleaned',
  'workspace.removed',
  'runtime.paused',
  'runtime.resumed',
  'settings.updated',
  'data.saved',
  'data.restored',
  'project.exported',
  'skill.added',
  'skill.updated',
  'skill.removed',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
/** What the history shows. */
export const ACTIONS: Record<AuditAction, string> = {
  get 'project.created'() { return tr('Projet créé'); },
  get 'project.updated'() { return tr('Projet modifié'); },
  get 'project.archived'() { return tr('Projet archivé'); },
  get 'project.reopened'() { return tr('Projet rouvert'); },
  get 'item.decided'() { return tr('Élément tranché'); },
  get 'document.saved'() { return tr('Nouvelle version'); },
  get 'document.submitted'() { return tr('Envoyé en relecture'); },
  get 'document.returned'() { return tr('Remis en brouillon'); },
  get 'document.approved'() { return tr('Document approuvé'); },
  get 'document.rejected'() { return tr('Version refusée'); },
  get 'plan.proposed'() { return tr('Plan proposé'); },
  get 'plan.discarded'() { return tr('Proposition retirée'); },
  get 'milestone.created'() { return tr('Jalon ajouté'); },
  get 'milestone.updated'() { return tr('Jalon modifié'); },
  get 'milestone.deleted'() { return tr('Jalon supprimé'); },
  get 'epic.created'() { return tr('Épic ajouté'); },
  get 'epic.updated'() { return tr('Épic modifié'); },
  get 'epic.deleted'() { return tr('Épic supprimé'); },
  get 'task.created'() { return tr('Tâche ajoutée'); },
  get 'task.updated'() { return tr('Tâche modifiée'); },
  get 'task.deleted'() { return tr('Tâche supprimée'); },
  get 'task.approved'() { return tr('Tâche approuvée'); },
  get 'task.moved'() { return tr('Tâche déplacée'); },
  get 'recap.confirmed'() { return tr('Récapitulatif confirmé'); },
  get 'autopilot.on'() { return tr('Atlas mène le projet'); },
  get 'autopilot.off'() { return tr('Atlas ne mène plus le projet'); },
  get 'command.allowed'() { return tr('Commande autorisée'); },
  get 'command.refused'() { return tr('Commande refusée'); },
  get 'command.withdrawn'() { return tr('Autorisation retirée'); },
  get 'work.combined'() { return tr('Travail réuni aux autres'); },
  get 'work.removed'() { return tr('Travail retiré de l’ensemble'); },
  get 'work.merged'() { return tr('Travail fusionné dans ta branche'); },
  get 'work.unmerged'() { return tr('Fusion annulée'); },
  get 'work.sent'() { return tr('Travail envoyé sur GitHub'); },
  get 'settings.updated'() { return tr('Réglages modifiés'); },
  get 'data.saved'() { return tr('Données sauvegardées'); },
  get 'data.restored'() { return tr('Données restaurées'); },
  get 'project.exported'() { return tr('Projet exporté'); },
  get 'skill.added'() { return tr('Compétence ajoutée'); },
  get 'skill.updated'() { return tr('Compétence modifiée'); },
  get 'skill.removed'() { return tr('Compétence retirée'); },
  get 'execution.launched'() { return tr('Agent lancé'); },
  get 'execution.stopped'() { return tr('Arrêt demandé'); },
  get 'execution.ended'() { return tr('Travail d’un agent terminé'); },
  get 'execution.stalled'() { return tr('Agent silencieux'); },
  get 'check.started'() { return tr('Vérifications lancées'); },
  get 'check.ended'() { return tr('Vérification terminée'); },
  get 'review.recorded'() { return tr('Revue enregistrée'); },
  get 'workspace.cleaned'() { return tr('Copie de travail nettoyée'); },
  get 'workspace.removed'() { return tr('Copie de travail retirée'); },
  get 'runtime.paused'() { return tr('Mise en pause'); },
  get 'runtime.resumed'() { return tr('Reprise'); },
};
export interface AuditEvent {
  id: number;
  at: string;
  actor: 'owner' | 'atlas';
  action: AuditAction;
  objectType: 'project' | 'settings' | 'data' | 'skill' | 'item' | 'document' | 'plan' | 'milestone' | 'epic' | 'task' | 'execution' | 'command' | 'check' | 'review' | 'workspace' | 'runtime';
  objectId: string;
  /** Name of the object when the event was recorded. */
  objectLabel: string;
  projectId: string | null;
  /** Only the fields that changed. */
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}
export interface AuditPage {
  events: AuditEvent[];
  /** Pass as `before` to read older events; null at the end. */
  nextCursor: number | null;
}

/** A whole copy of Atlas's data. */
export interface Backup {
  name: string;
  kind: 'auto' | 'manual' | 'before-restore' | 'update' | 'other';
  createdAt: string;
  bytes: number;
}
export interface BackupState {
  /** Null when the data are not in a file. */
  folder: string | null;
  backups: Backup[];
  /** Why the last daily copy failed. */
  problem: string | null;
  /** Changes when Atlas opens again, for example after a restore. */
  startedAt: string;
}
export interface ProjectExport {
  folder: string;
  files: number;
}

export const auditQuerySchema = z.object({
  projectId: z.uuid().optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

/** PRD Appendix A execution states; "Starting" is not used for Atlas's own runs. */
export type RunStatus = 'Queued' | 'Running' | 'Completed' | 'Failed' | 'Cancelled' | 'Timed Out' | 'Interrupted' | 'Unknown';
export const isActive = (status: RunStatus) => status === 'Queued' || status === 'Running';

export interface Source {
  origin: 'document' | 'skill' | 'file';
  label: string;
  /** SHA-256 of the whole source when it was read. */
  checksum: string;
}
/** One call made by Atlas to Claude Code, for a reply or a document. */
export interface Run {
  id: string;
  projectId: string;
  kind: 'chat' | 'document' | 'plan';
  conversationId: string | null;
  messageId: number | null;
  documentType: DocumentType | null;
  baseVersion: number | null;
  instructions: string;
  /** The proposal this one rewrites; only for a plan. */
  replacesRunId: string | null;
  status: RunStatus;
  error: string | null;
  modelRequested: string;
  effortRequested: string;
  modelUsed: string | null;
  sources: Source[];
  /** What the owner should know about the context, e.g. a document was too long to send. */
  notices: string[];
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface Conversation {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}
/** A file the owner shows to Atlas or to the agents. */
export interface Attachment {
  id: string;
  name: string;
  type: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | 'text/plain';
  size: number;
  /** A text that seems to hold a password or a key. */
  secret: boolean;
}
export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export interface Message {
  id: number;
  role: 'owner' | 'atlas';
  content: string;
  createdAt: string;
  /** What Atlas offers to write next. */
  suggestedDocument: DocumentType | 'plan' | null;
  files: Attachment[];
  /** The run that wrote this message; null for the owner's messages. */
  run: Run | null;
}
export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
  /** Latest run, whatever its state. */
  run: Run | null;
}
export interface MessageHit {
  messageId: number;
  conversationId: string;
  conversationTitle: string;
  role: Message['role'];
  createdAt: string;
  /** Plain text; matches are between \u0001 and \u0002. */
  snippet: string;
}
export const sendMessageSchema = z
  .strictObject({
    content: z.string().trim().max(20_000, later('Message trop long (20 000 caractères au maximum).')).default(''),
    files: z.array(z.uuid()).max(MAX_FILES, later('10 fichiers au maximum par message.')).default([]),
  })
  .refine((m) => m.content || m.files.length, { path: ['content'], message: later('Écris un message.') });
export const fileNameSchema = z.object({ name: z.string().trim().min(1, later('Donne un nom au fichier.')).max(1000) });
export const attachFilesSchema = z.strictObject({ files: z.array(z.uuid()).min(1).max(MAX_FILES), tasks: z.array(z.uuid()).min(1, later('Choisis au moins une tâche.')).max(500) });
export const renameSchema = z.strictObject({ title: z.string().trim().min(1, later('Donne un titre.')).max(120) });
/** Ways of working that the owner gives to the coding agents, in every project. */
export const SKILL_SOURCES = ['pc', 'github', 'own'] as const;
export type SkillSource = (typeof SKILL_SOURCES)[number];
export interface SkillFile {
  path: string;
  size: number;
}
/** What a skill holds, before or after it is installed. */
export interface SkillContent {
  name: string;
  description: string;
  files: SkillFile[];
  /** Files that can run as programs. */
  scripts: string[];
  /** Asks for rights of its own. Atlas never grants them. */
  asksForRights: boolean;
  /** Its SKILL.md, whole. */
  text: string;
}
export interface Skill {
  id: string;
  slug: string;
  name: string;
  description: string;
  source: SkillSource;
  origin: string | null;
  fileCount: number;
  size: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface SkillDetail extends Skill, SkillContent {}
/** A skill found in the folders of Claude Code or Codex on this PC. */
export interface LocalSkill {
  key: string;
  name: string;
  description: string;
  folder: string;
  installed: boolean;
  /** Why it cannot be installed. */
  problem: string | null;
}
/** What a GitHub address holds, as Atlas downloaded it. Nothing is installed yet. */
export interface SkillPreview {
  token: string;
  repository: string;
  commit: string;
  skills: (Omit<SkillContent, 'text'> & { key: string; folder: string; text: string; installed: boolean; problem: string | null })[];
}
const skillName = z.string().trim().min(1, later('Donne un nom.')).max(64, later('64 caractères au maximum.')).regex(/[\p{L}\p{N}]/u, later('Utilise au moins une lettre.'));
const skillDescription = z.string().trim().min(1, later('Dis quand l’agent doit l’utiliser.')).max(1000, later('1 000 caractères au maximum.'));
export const createSkillSchema = z.strictObject({ name: skillName, description: skillDescription, instructions: z.string().trim().min(1, later('Écris les instructions.')).max(100_000, later('Texte trop long (100 000 caractères au maximum).')) });
export const updateSkillSchema = createSkillSchema.extend({ version: z.number().int().positive() });
export const installLocalSkillSchema = z.strictObject({ key: z.string().min(1).max(100) });
export const previewSkillsSchema = z.strictObject({ url: z.string().trim().min(1, later('Colle une adresse GitHub.')).max(500) });
export const installSkillsSchema = z.strictObject({ token: z.uuid(), keys: z.array(z.string().max(500)).min(1, later('Choisis au moins une compétence.')).max(100) });

export const searchSchema = z.object({ q: z.string().trim().min(1).max(200) });

export const ITEM_KINDS = ['decision', 'assumption', 'question'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEM_STATUSES = ['proposed', 'confirmed', 'dismissed'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export interface DiscoveryItem {
  id: number;
  kind: ItemKind;
  text: string;
  /** Answers Atlas suggests; only for a question. */
  options: string[];
  status: ItemStatus;
  createdAt: string;
  decidedAt: string | null;
}
export const decideItemSchema = z.strictObject({
  status: z.enum(['confirmed', 'dismissed']),
  kind: z.enum(ITEM_KINDS).optional(),
  text: z.string().trim().min(1, later('Le texte est vide.')).max(2000).optional(),
});
/** What the owner filled in under the conversation. Recorded together, then sent to Atlas as one message. */
export const answerQuestionsSchema = z.strictObject({
  answers: z.array(z.strictObject({ id: z.number().int().positive(), answer: z.string().trim().min(1, later('La réponse est vide.')).max(2000) })).min(1, later('Réponds à au moins une question.')).max(50),
});
export const confirmItemsSchema = z.strictObject({
  /** Exactly what the owner saw: an element changed since then is refused. */
  items: z.array(z.strictObject({ id: z.number().int().positive(), text: z.string() })).min(1).max(200),
});

/** Order matters: later documents build on earlier ones. */
export const DOCUMENT_TYPES = ['prd', 'architecture', 'data-model', 'api', 'security', 'test', 'deployment'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  prd: 'PRD',
  architecture: 'Architecture',
  get 'data-model'() { return tr('Modèle de données'); },
  api: 'API',
  get security() { return tr('Sécurité'); },
  get test() { return tr('Plan de test'); },
  get deployment() { return tr('Déploiement'); },
};
export type DocumentStatus = 'Draft' | 'In Review' | 'Approved' | 'Superseded';
export interface DocumentVersion {
  number: number;
  status: DocumentStatus;
  source: 'owner' | 'atlas';
  changeSummary: string;
  checksum: string;
  createdAt: string;
  approvedAt: string | null;
}
export interface DocumentSummary {
  type: DocumentType;
  latest: DocumentVersion | null;
  approvedNumber: number | null;
  run: Run | null;
  /** Set when it was written from an older version of the PRD. */
  outdated: string | null;
}
export interface DocumentDetail {
  type: DocumentType;
  /** Newest first. */
  versions: DocumentVersion[];
  run: Run | null;
}
export interface DocumentContent extends DocumentVersion {
  content: string;
  run: Run | null;
}
export const saveDocumentSchema = z.strictObject({
  /** Latest version the owner saw; 0 when the document does not exist yet. */
  baseNumber: z.number().int().min(0),
  content: z.string().trim().min(1, later('Le document est vide.')).max(400_000, later('Document trop long.')),
  changeSummary: z.string().trim().max(500).default(''),
});
export const draftDocumentSchema = z.strictObject({ instructions: z.string().trim().max(5000).default('') });
/** Several documents asked for together, written one after the other, the PRD first. */
export const batchSchema = z.strictObject({
  types: z.array(z.enum(DOCUMENT_TYPES)).min(1, later('Choisis au moins un document.')).max(DOCUMENT_TYPES.length).refine((t) => new Set(t).size === t.length, later('Un document est choisi deux fois.')),
  instructions: z.string().trim().max(5000).default(''),
});
export interface DocumentBatch {
  /** In writing order. */
  types: DocumentType[];
  /** What is not written yet. */
  left: DocumentType[];
}
/** A remark on a passage, kept until all of them are sent to Atlas. */
export interface DocumentComment {
  id: number;
  quote: string;
  comment: string;
}
export const documentCommentSchema = z.strictObject({
  quote: z.string().trim().min(1, later('Sélectionne un passage du document.')).max(2000, later('Sélectionne un passage plus court.')),
  comment: z.string().trim().min(1, later('Écris ta remarque.')).max(2000),
});
/** What Atlas understood of the project, and the documents it suggests. */
export interface Recap {
  id: number;
  content: string;
  documents: DocumentType[];
  status: 'proposed' | 'confirmed';
  createdAt: string;
}
export const confirmRecapSchema = z.strictObject({
  /** The decisions and assumptions shown with it, confirmed together. */
  items: z.array(z.strictObject({ id: z.number().int().positive(), text: z.string() })).max(500),
});

/** PRD Appendix A. */
export const TASK_STATUSES = ['Backlog', 'Todo', 'Ready', 'In Progress', 'Blocked', 'In Review', 'Testing', 'Done', 'Cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const PRIORITIES = ['P0', 'P1', 'P2'] as const;
export const AGENTS = ['claude', 'codex', 'antigravity', 'owner'] as const;
export type Agent = (typeof AGENTS)[number];
export const AGENT_LABELS: Record<Agent, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', get owner() { return tr('Toi'); } };
export const SIZES = ['S', 'M', 'L'] as const;
export const RISKS = ['low', 'medium', 'high'] as const;

const OWNER_MOVES: Record<Exclude<TaskStatus, 'Blocked'>, TaskStatus[]> = {
  Backlog: ['Cancelled'], // to Todo only by approval
  Todo: ['Backlog', 'Cancelled'], // to Ready only when its dependencies are done
  Ready: ['In Progress', 'Backlog', 'Blocked', 'Cancelled'],
  'In Progress': ['In Review', 'Testing', 'Todo', 'Blocked', 'Cancelled'],
  'In Review': ['Done', 'Testing', 'In Progress', 'Blocked', 'Cancelled'],
  Testing: ['Done', 'In Review', 'In Progress', 'Blocked', 'Cancelled'],
  Done: ['In Progress'],
  Cancelled: ['Backlog'],
};
/** Cancelled tasks do not count, so cancelling one never looks like a setback. */
export function progressOf(tasks: { status: TaskStatus }[]) {
  const counted = tasks.filter((t) => t.status !== 'Cancelled');
  const done = counted.filter((t) => t.status === 'Done').length;
  return { done, total: counted.length, percent: counted.length ? Math.floor((done / counted.length) * 100) : 0 };
}
/** Moves the owner may make. Atlas makes the others: Todo on approval, Ready when every dependency is done. */
export const ownerMoves = (task: { status: TaskStatus; blockedFrom: TaskStatus | null }): TaskStatus[] =>
  task.status === 'Blocked' ? [task.blockedFrom === 'Ready' ? 'Todo' : task.blockedFrom!, 'Cancelled'] : OWNER_MOVES[task.status];
/** From here on, what the owner approved can no longer be edited. */
export const isDefinitionOpen = (status: TaskStatus) => status === 'Backlog' || status === 'Todo' || status === 'Ready';

export interface Milestone {
  id: string;
  title: string;
  description: string;
  /** YYYY-MM-DD, without a time zone. */
  targetDate: string | null;
  version: number;
}
export interface Epic {
  id: string;
  title: string;
  objective: string;
  version: number;
}
export interface Task {
  id: string;
  number: number;
  epicId: string | null;
  milestoneId: string | null;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  priority: (typeof PRIORITIES)[number];
  agent: Agent | null;
  /** Why Atlas suggested this agent. */
  agentReason: string | null;
  size: (typeof SIZES)[number] | null;
  risk: (typeof RISKS)[number] | null;
  labels: string[];
  dependsOn: string[];
  status: TaskStatus;
  blockedFrom: TaskStatus | null;
  blockedReason: string | null;
  unblockCondition: string | null;
  approvedAt: string | null;
  /** The run that proposed it; null when the owner wrote it. */
  runId: string | null;
  /** What prevents approval or progress. */
  issues: string[];
  /** Only a task that never left Backlog can be deleted. */
  deletable: boolean;
  /** Attempts by agents. From the first one on, only a review can finish the task. */
  attempts: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface ProposedChecks {
  runId: string;
  setupCommand: string | null;
  checks: ProjectCheck[];
}
export interface Plan {
  milestones: Milestone[];
  epics: Epic[];
  tasks: Task[];
  run: Run | null;
  /** Why Atlas cannot propose a plan yet. */
  proposalBlocker: string | null;
  /** Commands to check the work with, proposed with the plan. They count only once approved. */
  proposedChecks: ProposedChecks | null;
}
export interface TaskTransition {
  id: number;
  from: TaskStatus;
  to: TaskStatus;
  actor: 'owner' | 'atlas';
  reason: string | null;
  evidence: string | null;
  overridden: boolean;
  at: string;
}

const uuid = z.uuid();
const milestoneFields = {
  get title() { return z.string().trim().min(1, tr('Donne un titre.')).max(200); },
  description: z.string().trim().max(2000),
  get targetDate() { return z.union([z.literal('').transform(() => null), z.null(), z.iso.date(tr('Date invalide.'))]); },
};
export const createMilestoneSchema = z.strictObject({ title: milestoneFields.title, description: milestoneFields.description.default(''), targetDate: milestoneFields.targetDate.default(null) });
export const updateMilestoneSchema = z.strictObject({ version, ...z.object(milestoneFields).partial().shape });
const epicFields = { title: milestoneFields.title, objective: z.string().trim().max(2000) };
export const createEpicSchema = z.strictObject({ title: epicFields.title, objective: epicFields.objective.default('') });
export const updateEpicSchema = z.strictObject({ version, ...z.object(epicFields).partial().shape });

const taskFields = {
  title: milestoneFields.title,
  description: z.string().trim().max(10_000),
  get acceptanceCriteria() { return z.array(z.string().trim().min(1).max(1000)).max(30, tr('30 critères au maximum.')); },
  priority: z.enum(PRIORITIES),
  agent: z.enum(AGENTS).nullable(),
  epicId: uuid.nullable(),
  milestoneId: uuid.nullable(),
  size: z.enum(SIZES).nullable(),
  risk: z.enum(RISKS).nullable(),
  get labels() { return z.array(z.string().trim().min(1).max(40)).max(10, tr('10 étiquettes au maximum.')).transform((l) => [...new Set(l)]); },
  dependsOn: z.array(uuid).max(50).transform((d) => [...new Set(d)]),
};
export const createTaskSchema = z.strictObject({
  title: taskFields.title,
  description: taskFields.description.default(''),
  acceptanceCriteria: taskFields.acceptanceCriteria.default([]),
  priority: taskFields.priority.default('P1'),
  agent: taskFields.agent.default(null),
  epicId: taskFields.epicId.default(null),
  milestoneId: taskFields.milestoneId.default(null),
  size: taskFields.size.default(null),
  risk: taskFields.risk.default(null),
  labels: taskFields.labels.default([]),
  dependsOn: taskFields.dependsOn.default([]),
});
export const updateTaskSchema = z.strictObject({ version, ...z.object(taskFields).partial().shape });
export const shiftSchema = z.strictObject({ direction: z.enum(['up', 'down']) });
export const approveTasksSchema = z.strictObject({
  /** Exactly what the owner saw: a task changed since then is refused. */
  tasks: z.array(z.strictObject({ id: uuid, version })).min(1, later('Choisis au moins une tâche.')).max(500),
  /** Atlas then starts the agents by itself. */
  start: z.boolean().default(false),
  /** The proposed checks the owner saw and keeps. */
  checksRunId: uuid.nullable().default(null),
});
export const proposePlanSchema = z.strictObject({
  instructions: z.string().trim().max(5000).default(''),
  /** The proposal to rewrite. Its tasks go away once the new ones are ready, unless the owner touched them. */
  replaceRunId: uuid.nullable().default(null),
});
export const discardPlanSchema = z.strictObject({ runId: uuid });
const note = z.string().trim().max(5000).optional().transform((t) => t || null);
export const moveTaskSchema = z
  .strictObject({ version, to: z.enum(TASK_STATUSES), reason: note, unblockCondition: note, evidence: note, override: z.boolean().default(false) })
  .superRefine((m, ctx) => {
    const need = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (m.to === 'Blocked' && !m.reason) need('reason', tr('Indique ce qui bloque.'));
    if (m.to === 'Done' && !m.override && !m.evidence) need('evidence', tr('Indique la preuve : test, résultat, lien.'));
    if (m.to === 'Done' && m.override && !m.reason) need('reason', tr('Explique pourquoi tu acceptes sans preuve.'));
  });

/** Finishes a task that only the owner can do, usually a decision. The answer is its evidence. */
export const answerTaskSchema = z.strictObject({ version, answer: z.string().trim().min(1, later('Écris ta réponse.')).max(5000) });
/** True for a task the owner does alone, from the moment it can start. */
export const isOwnerAnswer = (t: Pick<Task, 'agent' | 'attempts' | 'status'>) => t.agent === 'owner' && !t.attempts && ['Ready', 'In Progress', 'In Review', 'Testing'].includes(t.status);

/** Agents Atlas can launch. The PRD also names Antigravity, which is integrated last. */
export const RUNNERS = ['claude', 'codex'] as const;
export type Runner = (typeof RUNNERS)[number];
export const isRunner = (agent: Agent | null): agent is Runner => (RUNNERS as readonly (string | null)[]).includes(agent);

export interface Diagnostic {
  label: string;
  ok: boolean;
  detail: string;
}
export interface AgentModel {
  id: string;
  /** Shown instead of the id. */
  name?: string;
  /** Effort levels it accepts; empty when it has none. */
  efforts: string[];
  /** Shown once it is chosen. */
  note?: string;
}
export type Support = 'yes' | 'no' | 'unknown';
export interface AgentCapability {
  label: string;
  support: Support;
  detail: string;
}
export interface AgentInfo {
  id: Agent;
  name: string;
  /** False when Atlas has no adapter for it. */
  available: boolean;
  /** Why it is not available. */
  unavailableReason: string | null;
  ready: boolean;
  executable: string | null;
  version: string | null;
  minimumVersion: string | null;
  /** Version the adapter was tried with. */
  testedVersion: string | null;
  checkedAt: string | null;
  diagnostics: Diagnostic[];
  models: AgentModel[];
  capabilities: AgentCapability[];
  /** What this agent can and cannot reach. */
  containment: string;
  defaults: { model: string | null; effort: string | null };
  /** Quota exhausted: nothing starts before this date. */
  heldUntil: string | null;
  heldReason: string | null;
}

/** PRD Appendix A. */
export const EXECUTION_STATUSES = ['Queued', 'Starting', 'Running', 'Completed', 'Failed', 'Cancelled', 'Timed Out', 'Interrupted', 'Unknown'] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];
export const isExecutionActive = (s: ExecutionStatus) => s === 'Queued' || s === 'Starting' || s === 'Running';

export interface FileChange {
  path: string;
  /** Git's letter: A added, M modified, D deleted, R renamed… */
  change: string;
}
export interface Commit {
  hash: string;
  subject: string;
}
/** One attempt by one agent at one task. */
export interface ExecutionSummary {
  id: string;
  projectId: string;
  projectName: string;
  taskId: string;
  taskNumber: number;
  taskTitle: string;
  attempt: number;
  /** Started by Atlas after a technical failure, not by the owner. */
  automatic: boolean;
  /** Its only job is to join this task's work with what contradicts it. */
  conflict: boolean;
  agent: Runner;
  modelRequested: string | null;
  effortRequested: string | null;
  /** Null when the CLI does not say which model it used. */
  modelUsed: string | null;
  status: ExecutionStatus;
  /** The owner asked to stop it and the program is not gone yet. */
  stopping: boolean;
  error: string | null;
  /** Why a queued execution has not started. */
  waitingFor: string | null;
  /** Running, but nothing came out of the program since this date. */
  silentSince: string | null;
  /** The agent waits for the owner's answer about a command. */
  asking: boolean;
  refusalCount: number;
  fileCount: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}
export interface Execution extends ExecutionSummary {
  timeoutMinutes: number;
  instructions: string;
  definitionChecksum: string;
  cliVersion: string | null;
  command: string[] | null;
  prompt: string | null;
  sources: Source[];
  exitCode: number | null;
  /** The agent's own words: a claim, not a proof. */
  summary: string | null;
  refusals: string[];
  notices: string[];
  usage: Record<string, unknown> | null;
  branch: string | null;
  workspacePath: string | null;
  headBefore: string | null;
  headAfter: string | null;
  commits: Commit[];
  files: FileChange[];
}
export interface ExecutionPage {
  executions: ExecutionSummary[];
  nextCursor: number | null;
}
export const EVENT_TYPES = ['status', 'message', 'command', 'output', 'file', 'refusal', 'error', 'notice'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export interface ExecutionEvent {
  seq: number;
  at: string;
  type: EventType;
  text: string;
}
export interface ExecutionEventPage {
  events: ExecutionEvent[];
  /** Pass as `after` to read what follows. */
  cursor: number;
  more: boolean;
}
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
export const executionQuerySchema = z.object({
  projectId: z.uuid().optional(),
  taskId: z.uuid().optional(),
  agent: z.enum(RUNNERS).optional(),
  status: z.enum(EXECUTION_STATUSES).optional(),
  active: flag.optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(30),
});
export const eventQuerySchema = z.object({
  after: z.coerce.number().int().min(0).default(0),
  type: z.enum(EVENT_TYPES).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export const autopilotSchema = z.strictObject({ on: z.boolean() });
/** Work of one task in the combined branch, or why it is not there. */
/** Two pieces of work that cannot be joined as they are. */
export interface Conflict {
  /** Empty for a conflict found before Atlas kept this list. */
  files: string[];
  /** Numbers of the tasks on the other side. */
  others: number[];
  /** The owner's own commits are on the other side. */
  owner: boolean;
}
/** `whole`: a file without lines to compare, such as an image. `deleted-*`: one side removed it, the other changed it. */
export interface ConflictFile {
  path: string;
  kind: 'text' | 'whole' | 'deleted-ours' | 'deleted-theirs';
}
export type ConflictResult = 'solved' | 'question' | 'failed' | 'stopped';
export interface ConflictState extends Conflict {
  taskId: string;
  taskNumber: number;
  taskTitle: string;
  /** An agent is on it, or about to be. */
  solving: boolean;
  /** How the last try ended. */
  result: ConflictResult | null;
  /** The agent's own words: it cannot keep both sides and asks which one matters. */
  question: string | null;
  error: string | null;
  /** To settle it by hand: where, and what to merge there. */
  copy: { path: string; merge: string | null } | null;
}
export interface ConflictSolution {
  attempt: number;
  byOwner: boolean;
  /** The task's work before, what it was joined with, and the result. */
  ours: string;
  theirs: string;
  commit: string;
  files: (ConflictFile & { kept: 'ours' | 'theirs' | 'both' | 'none' })[];
}
export const solveConflictSchema = z.strictObject({
  version,
  /** Null: the agent that did the task. */
  agent: z.enum(['claude', 'codex']).nullable().default(null),
  instructions: z.string().trim().max(5000).default(''),
  /** The owner already joined both sides in the copy: Atlas only checks and records it. */
  mine: z.boolean().default(false),
});
export type SolveConflict = z.input<typeof solveConflictSchema>;

export interface CombinedWork {
  taskId: string;
  taskNumber: number;
  commit: string;
  problem: string | null;
  conflict: Conflict | null;
}
export interface AutopilotState {
  on: boolean;
  /** Finished work is gathered here so that the next tasks continue from it. Null until the first one. */
  branch: string | null;
  work: CombinedWork[];
  /** Conflicts that nobody has solved yet. */
  conflicts: ConflictState[];
  /** Why something cannot go on by itself now; `taskId` is null when it concerns the whole project. */
  problems: { taskId: string | null; reason: string }[];
}

/** A command an agent wants to run. It waits until the owner answers. */
export interface CommandRequest {
  id: string;
  projectId: string;
  projectName: string;
  taskId: string;
  taskNumber: number;
  taskTitle: string;
  executionId: string;
  agent: Runner;
  command: string;
  /** The agent's own words. */
  purpose: string;
  /** What this kind of command can do, in plain words. */
  warnings: string[];
  /** Something that looks like a password is hidden, so this command cannot be allowed for good. */
  masked: boolean;
  createdAt: string;
}
export const answerCommandSchema = z.strictObject({
  answer: z.enum(['once', 'always', 'refuse']),
  /** Sent to the agent with a refusal. */
  note: z.string().trim().max(1000).default(''),
});
export type AnswerCommand = z.input<typeof answerCommandSchema>;
/** The exact command runs without asking in this project. */
export interface AllowedCommand {
  id: string;
  command: string;
  createdAt: string;
}

/** What the chat page needs besides the items, the documents, the plan and the agents. */
export interface DeskExtras {
  /** The one that waits, or the last one confirmed. */
  recap: Recap | null;
  batch: DocumentBatch | null;
  commands: CommandRequest[];
  autopilot: AutopilotState;
  /** The global pause wins over the project's own. */
  paused: 'project' | 'global' | null;
}

const launchOptions = {
  model: modelName.nullable(),
  effort: effortName.nullable(),
  timeoutMinutes,
  instructions: z.string().trim().max(5000).default(''),
  /** Start although the work of a finished prerequisite is not in the starting branch. */
  allowUnmerged: z.boolean().default(false),
};
export const launchSchema = z.strictObject({ version, ...launchOptions });
export type LaunchRequest = z.input<typeof launchSchema>;
export const launchGroupSchema = z.strictObject({ tasks: z.array(z.strictObject({ id: uuid, version })).min(1, later('Choisis au moins une tâche.')).max(50) });
export interface LaunchPreview {
  /** Reasons that forbid a launch; empty when it is possible. */
  blockers: string[];
  /** Finished prerequisites whose work is missing from the starting point: needs an explicit yes. */
  unmerged: string[];
  warnings: string[];
  agent: AgentInfo | null;
  /** Where the work starts. */
  base: { branch: string | null; commit: string } | null;
  /** Existing copy that will be reused, with the work it already holds. */
  workspace: { path: string; branch: string } | null;
  setupCommand: string | null;
  defaults: { model: string | null; effort: string | null; timeoutMinutes: number };
}
export interface LaunchGroupResult {
  taskId: string;
  executionId: string | null;
  /** Why it was not launched. */
  problem: string | null;
}

export interface Pause {
  reason: string | null;
  at: string;
}
export interface RuntimeState {
  globalPause: Pause | null;
  projectPauses: (Pause & { projectId: string; projectName: string })[];
  running: number;
  queued: number;
  /** Includes Atlas's own replies and drafts. */
  busySessions: number;
  maxSessions: number;
}
export const pauseSchema = z.strictObject({
  /** Null for everything. */
  projectId: uuid.nullable(),
  paused: z.boolean(),
  reason: z.string().trim().max(500).optional().transform((t) => t || null),
  /** Also stop what is running now. */
  stopRunning: z.boolean().default(false),
});

export interface Workspace {
  id: string;
  projectId: string;
  projectName: string;
  taskId: string;
  taskNumber: number;
  taskTitle: string;
  taskStatus: TaskStatus;
  path: string;
  /** False when the folder disappeared from the disk. */
  exists: boolean;
  branch: string;
  baseBranch: string | null;
  baseCommit: string;
  files: FileChange[];
  commits: Commit[];
  /** Work not committed yet: an agent is running, or somebody edited the copy. */
  uncommitted: FileChange[];
  /** The branch is already part of the main folder's current branch. */
  merged: boolean;
  /** Tasks not accepted yet whose work is also in this branch: merging it would bring them along. */
  carries: number[];
  /** Other open tasks that change the same files. */
  overlaps: { taskNumber: number; files: string[] }[];
  /** Why Git could not be read. */
  problem: string | null;
  busy: boolean;
  createdAt: string;
}

export const CHECK_STATUSES = ['Queued', 'Running', 'Passed', 'Failed', 'Timed Out', 'Cancelled', 'Interrupted', 'Not Run'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];
export interface CheckRun {
  id: string;
  name: string;
  command: string;
  isolated: boolean;
  commit: string;
  status: CheckStatus;
  exitCode: number | null;
  /** Why it did not give a result. */
  error: string | null;
  /** The end of what the command printed. */
  output: string;
  notices: string[];
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}
export interface ChangedFile extends FileChange {
  additions: number;
  deletions: number;
  /** Tests, scripts or tool settings: the work can change what its own checks prove. */
  affectsChecks: boolean;
}
export interface FileDiff {
  path: string;
  /** Unified diff, as plain text. */
  text: string;
  binary: boolean;
  truncated: boolean;
}
export const REVIEW_RESULTS = ['Approved', 'Changes Requested', 'Rejected'] as const;
export type ReviewResult = (typeof REVIEW_RESULTS)[number];
export const VERDICTS = ['met', 'unmet', 'unverified'] as const;
export type Verdict = (typeof VERDICTS)[number];
export interface Review {
  id: string;
  number: number;
  attempt: number;
  result: ReviewResult;
  commit: string | null;
  criteria: { text: string; verdict: Verdict; note: string }[];
  feedback: string;
  exceptions: string[];
  overrideReason: string | null;
  checks: { name: string; status: CheckStatus }[];
  createdAt: string;
}
/** Everything needed to decide on the work of one task. */
export interface ReviewState {
  task: Task;
  /** Why no decision can be taken now; null when it can. */
  blocker: string | null;
  attempts: ExecutionSummary[];
  /** The last agent's own report: a claim, not a proof. */
  summary: string | null;
  branch: string | null;
  baseBranch: string | null;
  base: string | null;
  commit: string | null;
  files: ChangedFile[];
  /** Changes in the working copy that are in no commit, so not part of what is reviewed. */
  uncommitted: FileChange[];
  workspace: { id: string; path: string } | null;
  merged: boolean;
  /** Tasks not accepted yet whose work is also in this branch. */
  carries: number[];
  conflict: ConflictState | null;
  solution: ConflictSolution | null;
  checks: { name: string; command: string; isolated: boolean; run: CheckRun | null }[];
  checking: boolean;
  /** Why checks cannot start now. */
  checkBlocker: string | null;
  /** What is missing, apart from the criteria. Approving then needs a reason. */
  exceptions: string[];
  reviews: Review[];
  problem: string | null;
}
const commitHash = z.string().regex(/^[0-9a-f]{40,64}$/);
export const changesQuerySchema = z.object({ from: commitHash, to: commitHash });
export const diffQuerySchema = z.object({ path: z.string().min(1).max(4000), ...changesQuerySchema.shape });
export const startPreviewSchema = z.strictObject({ commit: commitHash });
export interface PreviewState {
  /** False when nothing in the project looks like a website, and nothing is written in its settings. */
  possible: boolean;
  /** Why it cannot start now. */
  blocker: string | null;
  /** Builds the website first; null when its files are ready to show. */
  command: string | null;
  isolated: boolean;
  folder: string | null;
  commit: string | null;
  /** Where to look at it, while it is open. */
  url: string | null;
  /** The latest build of this commit. */
  build: CheckRun | null;
  problem: string | null;
}
export const runChecksSchema = z.strictObject({
  /** The commit shown on screen. */
  commit: commitHash,
  /** One check only; all of them when absent. */
  name: z.string().max(60).optional(),
});
export const reviewSchema = z
  .strictObject({
    version,
    commit: commitHash.nullable(),
    result: z.enum(REVIEW_RESULTS),
    /** In the order of the task's criteria. */
    criteria: z.array(z.strictObject({ verdict: z.enum(VERDICTS), note: z.string().trim().max(1000).default('') })).max(30),
    feedback: z.string().trim().max(10_000).default(''),
    overrideReason: z.string().trim().max(2000).default(''),
  })
  .refine((r) => r.result === 'Approved' || r.feedback || r.criteria.some((c) => c.verdict === 'unmet' && c.note), { path: ['feedback'], message: later('Explique ce qui ne va pas : l’agent recevra ce texte.') });
export type ReviewRequest = z.input<typeof reviewSchema>;

export const ATTENTION_KINDS = ['command', 'question', 'approval', 'review', 'blocked', 'silent', 'idle', 'held', 'prerequisite'] as const;
/** Something that waits for the owner, with a suggestion. Atlas acts on none of them by itself. */
export interface Attention {
  kind: (typeof ATTENTION_KINDS)[number];
  projectId: string | null;
  projectName: string | null;
  taskId: string | null;
  taskNumber: number | null;
  executionId: string | null;
  title: string;
  reason: string;
  advice: string;
  since: string;
  /** The page where the owner can act. */
  path: string;
  /** Atlas asks only one thing, and suggests answers: one click is enough. */
  question?: { id: number; conversationId: string; options: string[] };
}

/** What a figure is made of: opens the task, the attempt or the operation it comes from. */
export interface MetricSource {
  kind: 'task' | 'execution' | 'project' | 'milestone';
  id: string;
  projectId: string;
  label: string;
  detail: string | null;
  ms: number | null;
}
export interface Metric {
  key: string;
  label: string;
  /** How it is computed, in words. */
  formula: string;
  /** Null when there is nothing to measure yet. */
  value: number | null;
  unit: 'count' | 'percent' | 'duration';
  /** For a percentage: value = counted / total. */
  counted: number | null;
  total: number | null;
  /** Every source behind the figure, and what was left out of it. */
  groups: { label: string; sources: MetricSource[] }[];
}
export interface Metrics {
  /** Null for the whole history. */
  since: string | null;
  metrics: Metric[];
}
export const metricsQuerySchema = z.object({ projectId: z.uuid().optional(), days: z.coerce.number().int().min(1).max(3650).optional() });
/** Tokens, as the agents declare them. */
export interface UsageTotal {
  /** Read, what came from the cache included. */
  input: number;
  cached: number;
  output: number;
  sessions: number;
  /** Sessions that declared nothing: stopped before the end, or older than this count. */
  unknown: number;
}
export type UsageLine = UsageTotal & { id: string };
/** An agent working on tasks, or Atlas itself (through Claude Code) for the chat, the documents and the plans. */
export type UsageWho = Runner | 'atlas';
export interface Usage {
  /** Null for the whole history. */
  since: string | null;
  total: UsageTotal;
  projects: (UsageLine & { name: string; archived: boolean })[];
  agents: (UsageLine & { id: UsageWho })[];
  /** YYYY-MM-DD on this PC, the last one first. */
  days: UsageLine[];
}
export interface Signal {
  kind: 'check' | 'blocked' | 'review' | 'risk' | 'late' | 'uncertain';
  text: string;
  source: MetricSource;
}
export interface Dashboard {
  projects: { id: string; name: string; status: ProjectStatus; done: number; total: number; percent: number }[];
  milestones: { id: string; projectId: string; projectName: string; title: string; targetDate: string | null; done: number; total: number; percent: number }[];
  /** Facts that deserve a look. No score: each one links to its source. */
  signals: Signal[];
}
export const dashboardQuerySchema = z.object({ projectId: z.uuid().optional() });

export interface Overview {
  projectsByStatus: Record<ProjectStatus, number>;
  recentProjects: Project[];
}

export interface ApiError {
  message: string;
  /** Field name to message, for forms. */
  fields?: Record<string, string>;
}

/** Accepted work that is not in the owner's branch yet, and what can be done with it. */
export interface Integration {
  /** The owner's branch; null when none is checked out. */
  branch: string | null;
  /** Both go back with a request: Atlas refuses when something moved since the page was shown. */
  base: string | null;
  seal: string;
  tasks: { id: string; number: number; title: string; checks: { name: string; status: CheckStatus | null }[] }[];
  /** Accepted, but it cannot go now. */
  aside: { number: number; title: string; reason: string }[];
  /** Finished, and not read by the owner yet. */
  waiting: number[];
  files: ChangedFile[];
  /** The project's checks passed on exactly these files, all pieces together. */
  verified: boolean;
  /** Why it cannot be merged on this PC now. */
  blocker: string | null;
  /** Null when the project is not on GitHub. */
  github: { repository: string; target: string; /** Commits of the owner's branch that GitHub does not have; null when unknown. */ ahead: number | null } | null;
  /** The last merge, while it can still be taken back. */
  undo: { id: string; branch: string; tasks: number[]; at: string; blocker: string | null } | null;
  /** The last branch sent to GitHub whose work is not in the owner's branch. */
  sent: { branch: string; url: string; at: string; /** False when more work was accepted since. */ current: boolean } | null;
}
export const integrateSchema = z.strictObject({ base: z.string().regex(/^[0-9a-f]{40,64}$/), seal: z.string().max(100) });
export const undoSchema = z.strictObject({ id: z.uuid() });
