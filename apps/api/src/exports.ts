import { mkdirSync, renameSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ConflictException, Controller, Inject, Injectable, Logger, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ACTIONS, AGENT_LABELS, type AuditAction, DOCUMENT_LABELS, type DocumentType, type Project, type ProjectExport } from '@atlas/shared';
import { FILE_NAMES } from './attachments.js';
import { Audit } from './audit.js';
import { DATABASE_FILE } from './backups.js';
import { Database } from './database.js';
import { Projects } from './projects.js';
import { redactLog } from './redact.js';
import { Reviews } from './reviews.js';
import { slug } from './workspaces.js';

type Row = Record<string, string | number | null>;

const PROJECT: Record<string, string> = { Idea: 'Idée', Discovery: 'Découverte', Planning: 'Planification', Active: 'Actif', Paused: 'En pause', Completed: 'Terminé', Archived: 'Archivé' };
const DOCUMENT: Record<string, string> = { Draft: 'brouillon', 'In Review': 'en relecture', Approved: 'approuvée', Superseded: 'remplacée' };
const TASK: Record<string, string> = { Backlog: 'En réserve', Todo: 'À faire', Ready: 'Prête', 'In Progress': 'En cours', Blocked: 'Bloquée', 'In Review': 'En revue', Testing: 'En test', Done: 'Terminée', Cancelled: 'Annulée' };
const ATTEMPT: Record<string, string> = { Queued: 'en attente', Starting: 'au démarrage', Running: 'en cours', Completed: 'terminée', Failed: 'en échec', Cancelled: 'arrêtée', 'Timed Out': 'délai dépassé', Interrupted: 'interrompue', Unknown: 'résultat incertain' };
const CHECK: Record<string, string> = { Queued: 'en attente', Running: 'en cours', Passed: 'réussie', Failed: 'en échec', 'Timed Out': 'délai dépassé', Cancelled: 'arrêtée', Interrupted: 'interrompue', 'Not Run': 'non lancée' };
const REVIEW: Record<string, string> = { Approved: 'accepté', 'Changes Requested': 'à corriger', Rejected: 'refusé' };
const VERDICT: Record<string, string> = { unverified: 'non vérifié', met: 'rempli', unmet: 'non rempli' };
const ITEM: Record<string, string> = { decision: 'Décisions', assumption: 'Hypothèses', question: 'Questions' };
const ITEM_STATUS: Record<string, string> = { proposed: 'proposé, pas confirmé', confirmed: 'confirmé', dismissed: 'écarté' };
const ANSWER: Record<string, string> = { Waiting: 'en attente', Allowed: 'autorisée', Refused: 'refusée', Expired: 'sans réponse' };
const WHO: Record<string, string> = { owner: 'Toi', atlas: 'Atlas' };

const dateTime = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset' });
const at = (iso: unknown) => (iso ? dateTime.format(new Date(String(iso))) : '');
const quote = (text: string) => text.trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
/** Longer than any fence in the text, so that the text cannot close it. */
const code = (text: string) => {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`{3,}/g) ?? []).map((f) => f.length + 1)));
  return `${fence}\n${text.trimEnd()}\n${fence}`;
};
const inline = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();
const list = (lines: string[]) => lines.map((l) => `- ${l}`).join('\n');
const page = (...parts: (string | null | undefined | false | 0)[]) => `${parts.filter(Boolean).join('\n\n')}\n`;
const json = <T,>(text: unknown) => JSON.parse(String(text)) as T;

/** A project as files anyone can read without Atlas. The code stays in its Git folder. */
@Injectable()
export class Exports {
  private readonly logger = new Logger('Exports');
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(Reviews) private readonly reviews: Reviews,
    @Inject(DATABASE_FILE) private readonly file: string,
  ) {}

  private all = (sql: string, ...values: string[]) => this.db.sql.prepare(sql).all(...values) as Row[];

  export(id: string): ProjectExport {
    if (this.file === ':memory:') throw new ConflictException('Ces données ne sont pas dans un fichier.');
    const project = this.projects.get(id);
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const files = this.pages(project, now.toISOString());
    const root = path.join(path.dirname(this.file), 'exports');
    let n = 1;
    const target = () => path.join(root, `${slug(redactLog(project.name)) || 'projet'}-${day}${n > 1 ? `-${n}` : ''}`);
    while (existsSync(target())) n++;
    const folder = target();
    // It gets its name only once it is whole.
    const part = `${folder}.part`;
    try {
      rmSync(part, { recursive: true, force: true });
      for (const [name, text] of files) {
        mkdirSync(path.dirname(path.join(part, name)), { recursive: true });
        writeFileSync(path.join(part, name), text);
      }
      renameSync(part, folder);
    } catch (error) {
      this.logger.error(error);
      rmSync(part, { recursive: true, force: true });
      throw new ConflictException('L’export n’a pas pu être écrit. Vérifie la place libre sur le disque.');
    }
    this.audit.record({ action: 'project.exported', objectType: 'project', objectId: id, objectLabel: project.name, projectId: id, before: null, after: { path: folder } }, now.toISOString());
    return { folder, files: files.size };
  }

  private pages(p: Project, now: string): Map<string, string> {
    const files = new Map<string, string>();
    this.documents(p, files);
    this.decisions(p, files);
    this.tasks(p, files);
    this.conversations(p, files);
    this.history(p, files);
    const names = [...files.keys()].filter((f) => !/^(taches|documents\/versions)\//.test(f));
    files.set('LISEZ-MOI.md', page(
      `# ${p.name}`,
      p.description,
      list([
        `Exporté d’Atlas le ${at(now)}`, `État : ${PROJECT[p.status]}`, `Code : ${p.repositoryPath ? `\`${p.repositoryPath}\` (non copié ici)` : 'aucun dossier associé'}`,
        ...(p.setupCommand ? [`Préparation : \`${p.setupCommand}\``] : []), ...p.checks.map((c) => `Vérification « ${c.name} » : \`${c.command}\`${c.isolated ? '' : ' (sans isolation)'}`),
      ]),
      '## Contenu',
      list([...names.map((f) => `[${f}](${f})`), ...(files.has('taches.md') ? ['`taches/` : une page par tâche, avec ses tentatives, ses vérifications et ses revues'] : []), ...([...files.keys()].some((f) => f.startsWith('documents/versions/')) ? ['`documents/versions/` : toutes les versions des documents'] : [])]),
      '## Ce qui n’y est pas',
      list(['Le code et les branches : ils sont dans le dossier Git du projet.', 'Les fichiers joints aux messages et aux tâches : seuls leurs noms sont ici. Ils restent dans Atlas et dans ses sauvegardes.', 'Le journal détaillé des agents, ligne par ligne : il reste dans Atlas et dans ses sauvegardes.', 'Ce qui ressemble à une clé, ou suit « mot de passe : », « token : » et les mots de ce genre, est remplacé par [masqué]. Atlas peut masquer un mot en trop, ou ne pas reconnaître un secret : relis avant de partager.']),
      'Cet export se lit sans Atlas. Il ne sert pas à restaurer : pour cela, utilise une sauvegarde.',
    ));
    // Everything that is written goes through here: these files are made to leave Atlas.
    return new Map([...files].map(([name, text]) => [name, redactLog(text)]));
  }

  private documents(p: Project, files: Map<string, string>) {
    const versions = this.all('SELECT d.type, v.* FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.project_id = ? ORDER BY d.type, v.number', p.id);
    for (const type of new Set(versions.map((v) => v.type as string))) {
      const mine = versions.filter((v) => v.type === type);
      const approved = mine.find((v) => v.status === 'Approved');
      const current = approved ?? mine.at(-1)!;
      const about = (v: Row) => `> ${DOCUMENT_LABELS[type as DocumentType] ?? type}, version ${v.number}, ${DOCUMENT[v.status as string]}. ${WHO[v.source as string]}, le ${at(v.created_at)}${v.approved_at ? `, approuvée le ${at(v.approved_at)}` : ''}.${v.change_summary ? ` ${inline(v.change_summary as string)}` : ''}`;
      files.set(`documents/${slug(type)}.md`, page(about(current), !approved && '> Aucune version n’est approuvée : voici la dernière.', (current.content as string).trimEnd()));
      if (mine.length > 1) for (const v of mine) files.set(`documents/versions/${slug(type)}-v${v.number}.md`, page(about(v), (v.content as string).trimEnd()));
    }
  }

  private decisions(p: Project, files: Map<string, string>) {
    const items = this.all('SELECT * FROM discovery_items WHERE project_id = ? ORDER BY id', p.id);
    const recaps = this.all("SELECT * FROM recaps WHERE project_id = ? AND status = 'confirmed' ORDER BY id", p.id);
    if (!items.length && !recaps.length) return;
    files.set('decisions.md', page(
      '# Décisions',
      ...Object.entries(ITEM).flatMap(([kind, title]) => {
        const mine = items.filter((i) => i.kind === kind);
        return mine.length ? [`## ${title}`, list(mine.map((i) => `${inline(i.text as string)} *(${ITEM_STATUS[i.status as string]}${i.decided_at ? ` le ${at(i.decided_at)}` : ''})*`))] : [];
      }),
      ...recaps.flatMap((r) => [`## Récapitulatif confirmé le ${at(r.decided_at)}`, (r.content as string).trim()]),
    ));
  }

  private tasks(p: Project, files: Map<string, string>) {
    const tasks = this.all('SELECT t.*, e.title AS epic, m.title AS milestone FROM tasks t LEFT JOIN epics e ON e.id = t.epic_id LEFT JOIN milestones m ON m.id = t.milestone_id WHERE t.project_id = ? ORDER BY t.number', p.id);
    if (!tasks.length) return;
    const name = (t: Row) => `taches/T-${t.number}${slug(redactLog(t.title as string)) && `-${slug(redactLog(t.title as string))}`}.md`;
    const needs = (t: Row) => this.all('SELECT t.number, t.title FROM task_dependencies d JOIN tasks t ON t.id = d.depends_on_id WHERE d.task_id = ? ORDER BY t.number', t.id as string);
    const milestones = this.all('SELECT * FROM milestones WHERE project_id = ? ORDER BY position', p.id);
    const epics = this.all('SELECT * FROM epics WHERE project_id = ? ORDER BY position', p.id);
    const line = (t: Row) => `[T-${t.number} ${inline(t.title as string)}](${name(t)}) : ${TASK[t.status as string]}, ${t.priority}`;
    const loose = tasks.filter((t) => !t.epic_id);
    files.set('taches.md', page(
      '# Tâches',
      milestones.length > 0 && `## Jalons\n\n${list(milestones.map((m) => `**${inline(m.title as string)}**${m.target_date ? ` (${m.target_date})` : ''}${m.description ? ` : ${inline(m.description as string)}` : ''}`))}`,
      ...epics.flatMap((e) => [`## ${inline(e.title as string)}`, (e.objective as string).trim(), list(tasks.filter((t) => t.epic_id === e.id).map(line))]),
      loose.length > 0 && `## ${epics.length ? 'Sans épic' : 'Liste'}\n\n${list(loose.map(line))}`,
    ));
    for (const t of tasks) files.set(name(t), this.task(t, needs(t)));
  }

  private task(t: Row, needs: Row[]): string {
    const id = t.id as string;
    const attempts = this.all('SELECT e.*, EXISTS (SELECT 1 FROM conflicts c WHERE c.execution_id = e.id) AS conflict FROM executions e WHERE task_id = ? ORDER BY attempt', id);
    const checks = this.all('SELECT * FROM check_runs WHERE task_id = ? ORDER BY rowid', id);
    const commands = this.all('SELECT * FROM command_requests WHERE task_id = ? ORDER BY rowid', id);
    const moves = this.all('SELECT * FROM task_transitions WHERE task_id = ? ORDER BY id', id);
    const short = (hash: unknown) => (hash ? `\`${String(hash).slice(0, 12)}\`` : null);
    return page(
      `# T-${t.number} ${inline(t.title as string)}`,
      list([
        `État : ${TASK[t.status as string]}`, `Priorité : ${t.priority}`, ...(t.agent ? [`Confiée à : ${AGENT_LABELS[t.agent as 'claude']}${t.agent_reason ? ` (${inline(t.agent_reason as string)})` : ''}`] : []),
        ...(t.epic ? [`Épic : ${inline(t.epic as string)}`] : []), ...(t.milestone ? [`Jalon : ${inline(t.milestone as string)}`] : []), ...(needs.length ? [`Dépend de : ${needs.map((n) => `T-${n.number}`).join(', ')}`] : []),
        t.approved_at ? `Approuvée le ${at(t.approved_at)}` : 'Pas approuvée', ...(t.blocked_reason ? [`Bloquée : ${inline(t.blocked_reason as string)}`] : []),
      ]),
      t.description && (t.description as string).trim(),
      `## Critères d’acceptation\n\n${list(json<string[]>(t.acceptance_criteria).map((c) => inline(c)))}`,
      attempts.length > 0 && '## Tentatives',
      ...attempts.flatMap((e) => {
        const [files, refusals, notices] = [json<{ change: string; path: string }[]>(e.files), json<string[]>(e.refusals), json<string[]>(e.notices)];
        return [
          `### Tentative ${e.attempt}, ${ATTEMPT[e.status as string]}${e.conflict ? ' (conflit à régler)' : ''}`,
          list([
            `${AGENT_LABELS[e.agent as 'claude']}${e.model_used ?? e.model_requested ? `, modèle ${e.model_used ?? e.model_requested}` : ''}`, `Du ${at(e.started_at ?? e.created_at)}${e.ended_at ? ` au ${at(e.ended_at)}` : ''}`,
            ...(e.head_after ? [`Commit ${short(e.head_after)}`] : []), ...(e.error ? [`Problème : ${inline(e.error as string)}`] : []), ...(e.instructions ? [`Tes consignes : ${inline(e.instructions as string)}`] : []),
          ]),
          e.summary && `Compte rendu de l’agent, non vérifié :\n\n${quote(e.summary as string)}`,
          files.length > 0 && `Fichiers changés :\n\n${list(files.map((f) => `${f.change} \`${f.path}\``))}`,
          refusals.length > 0 && `Refusé :\n\n${list(refusals.map((r) => inline(r)))}`,
          notices.length > 0 && `À vérifier :\n\n${list(notices.map((r) => inline(r)))}`,
        ];
      }),
      commands.length > 0 && `## Commandes demandées\n\n${list(commands.map((c) => `\`${inline(c.command as string)}\` : ${ANSWER[c.status as string]}${c.remembered ? ', pour tout le projet' : ''}${c.note ? ` (${inline(c.note as string)})` : ''}, le ${at(c.created_at)}`))}`,
      checks.length > 0 && '## Vérifications',
      ...checks.flatMap((c) => [`### ${inline(c.name as string)}, ${CHECK[c.status as string]}`, list([`\`${inline(c.command as string)}\``, `Commit ${short(c.commit_hash)}, le ${at(c.created_at)}`, ...(c.error ? [inline(c.error as string)] : [])]), c.output && code(redactLog(c.output as string).slice(-5000))]),
      ...this.reviews.list(id).toSorted((a, b) => a.number - b.number).flatMap((r) => [
        `## Revue ${r.number} : ${REVIEW[r.result]}`,
        list([`Le ${at(r.createdAt)}, sur la tentative ${r.attempt}${r.commit ? `, commit ${short(r.commit)}` : ''}`, ...r.criteria.map((c) => `${inline(c.text)} : ${VERDICT[c.verdict]}${c.note ? ` (${inline(c.note)})` : ''}`), ...(r.exceptions.length ? [`Accepté malgré : ${r.exceptions.map(inline).join(' ')} Raison : ${inline(r.overrideReason ?? '')}`] : [])]),
        r.feedback && quote(r.feedback),
      ]),
      moves.length > 0 && `## Parcours\n\n${list(moves.map((m) => `${at(m.at)}, ${WHO[m.actor as string] ?? m.actor} : ${TASK[m.from_status as string]} → ${TASK[m.to_status as string]}${m.reason ? ` (${inline(m.reason as string)})` : ''}${m.evidence ? ` Preuve : ${inline(m.evidence as string)}` : ''}`))}`,
    );
  }

  private conversations(p: Project, files: Map<string, string>) {
    const messages = this.all(`SELECT m.*, c.title, ${FILE_NAMES} AS files FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.project_id = ? ORDER BY c.rowid, m.id`, p.id);
    if (!messages.length) return;
    const parts: string[] = ['# Conversations'];
    let last: unknown = null;
    for (const m of messages) {
      if (m.conversation_id !== last) parts.push(`## ${inline(m.title as string)}`);
      last = m.conversation_id;
      parts.push(`**${WHO[m.role as string]}**, ${at(m.created_at)}`, quote([m.content, m.files && `Fichiers joints : ${m.files}`].filter(Boolean).join('\n\n')));
    }
    files.set('conversations.md', page(...parts));
  }

  private history(p: Project, files: Map<string, string>) {
    const events = this.all('SELECT * FROM audit_events WHERE project_id = ? ORDER BY id', p.id);
    if (!events.length) return;
    files.set('historique.md', page('# Historique', list(events.map((e) => {
      const reason = e.after ? json<{ reason?: unknown }>(e.after).reason : null;
      return `${at(e.at)}, ${WHO[e.actor as string] ?? e.actor} : ${ACTIONS[e.action as AuditAction] ?? e.action}, ${inline(e.object_label as string)}${typeof reason === 'string' && reason ? ` (${inline(reason)})` : ''}`;
    }))));
  }
}

@Controller('api/projects/:id/export')
export class ExportsController {
  constructor(@Inject(Exports) private readonly exports: Exports) {}
  @Post()
  create(@Param('id', ParseUUIDPipe) id: string) {
    return this.exports.export(id);
  }
}
