import { mkdirSync, renameSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ConflictException, Controller, Inject, Injectable, Logger, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ACTIONS, AGENT_LABELS, type AuditAction, dates, DOCUMENT_LABELS, type DocumentType, type Project, type ProjectExport, tr } from '@atlas/shared';
import { FILE_NAMES } from './attachments.js';
import { Audit } from './audit.js';
import { DATABASE_FILE } from './backups.js';
import { Database } from './database.js';
import { Projects } from './projects.js';
import { redactLog } from './redact.js';
import { Reviews } from './reviews.js';
import { slug } from './workspaces.js';

type Row = Record<string, string | number | null>;

const PROJECT: Record<string, string> = { get Idea() { return tr('Idée'); }, get Discovery() { return tr('Découverte'); }, get Planning() { return tr('Planification'); }, get Active() { return tr('Actif'); }, get Paused() { return tr('En pause'); }, get Completed() { return tr('Terminé'); }, get Archived() { return tr('Archivé'); } };
const DOCUMENT: Record<string, string> = { get Draft() { return tr('brouillon'); }, get 'In Review'() { return tr('en relecture'); }, get Approved() { return tr('approuvée'); }, get Superseded() { return tr('remplacée'); } };
const TASK: Record<string, string> = { get Backlog() { return tr('En réserve'); }, get Todo() { return tr('À faire'); }, get Ready() { return tr('Prête'); }, get 'In Progress'() { return tr('En cours'); }, get Blocked() { return tr('Bloquée'); }, get 'In Review'() { return tr('En revue'); }, get Testing() { return tr('En test'); }, get Done() { return tr('Terminée'); }, get Cancelled() { return tr('Annulée'); } };
const ATTEMPT: Record<string, string> = { get Queued() { return tr('en attente'); }, get Starting() { return tr('au démarrage'); }, get Running() { return tr('en cours'); }, get Completed() { return tr('terminée'); }, get Failed() { return tr('en échec'); }, get Cancelled() { return tr('arrêtée'); }, get 'Timed Out'() { return tr('délai dépassé'); }, Interrupted: 'interrompue', get Unknown() { return tr('résultat incertain'); } };
const CHECK: Record<string, string> = { get Queued() { return tr('en attente'); }, get Running() { return tr('en cours'); }, get Passed() { return tr('réussie'); }, get Failed() { return tr('en échec'); }, get 'Timed Out'() { return tr('délai dépassé'); }, get Cancelled() { return tr('arrêtée'); }, Interrupted: 'interrompue', get 'Not Run'() { return tr('non lancée'); } };
const REVIEW: Record<string, string> = { get Approved() { return tr('accepté'); }, get 'Changes Requested'() { return tr('à corriger'); }, get Rejected() { return tr('refusé'); } };
const VERDICT: Record<string, string> = { get unverified() { return tr('non vérifié'); }, get met() { return tr('rempli'); }, get unmet() { return tr('non rempli'); } };
const ITEM: Record<string, string> = { get decision() { return tr('Décisions'); }, get assumption() { return tr('Hypothèses'); }, get question() { return tr('Questions'); } };
const ITEM_STATUS: Record<string, string> = { get proposed() { return tr('proposé, pas confirmé'); }, get confirmed() { return tr('confirmé'); }, get dismissed() { return tr('écarté'); } };
const ANSWER: Record<string, string> = { get Waiting() { return tr('en attente'); }, get Allowed() { return tr('autorisée'); }, get Refused() { return tr('refusée'); }, get Expired() { return tr('sans réponse'); } };
const WHO: Record<string, string> = { get owner() { return tr('Toi'); }, atlas: 'Atlas' };

const dateTime = dates({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'shortOffset' });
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
    if (this.file === ':memory:') throw new ConflictException(tr('Ces données ne sont pas dans un fichier.'));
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
      throw new ConflictException(tr('L’export n’a pas pu être écrit. Vérifie la place libre sur le disque.'));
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
        tr`Exporté d’Atlas le ${at(now)}`, tr`État : ${PROJECT[p.status]}`, tr`Code : ${p.repositoryPath ? tr`\`${p.repositoryPath}\` (non copié ici)` : tr('aucun dossier associé')}`,
        ...(p.setupCommand ? [tr`Préparation : \`${p.setupCommand}\``] : []), ...p.checks.map((c) => tr`Vérification « ${c.name} » : \`${c.command}\`${c.isolated ? '' : tr(' (sans isolation)')}`),
      ]),
      tr('## Contenu'),
      list([...names.map((f) => `[${f}](${f})`), ...(files.has('taches.md') ? [tr('`taches/` : une page par tâche, avec ses tentatives, ses vérifications et ses revues')] : []), ...([...files.keys()].some((f) => f.startsWith('documents/versions/')) ? [tr('`documents/versions/` : toutes les versions des documents')] : [])]),
      tr('## Ce qui n’y est pas'),
      list([tr('Le code et les branches : ils sont dans le dossier Git du projet.'), tr('Les fichiers joints aux messages et aux tâches : seuls leurs noms sont ici. Ils restent dans Atlas et dans ses sauvegardes.'), tr('Le journal détaillé des agents, ligne par ligne : il reste dans Atlas et dans ses sauvegardes.'), tr('Ce qui ressemble à une clé, ou suit « mot de passe : », « token : » et les mots de ce genre, est remplacé par [masqué]. Atlas peut masquer un mot en trop, ou ne pas reconnaître un secret : relis avant de partager.')]),
      tr('Cet export se lit sans Atlas. Il ne sert pas à restaurer : pour cela, utilise une sauvegarde.'),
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
      const about = (v: Row) => tr`> ${DOCUMENT_LABELS[type as DocumentType] ?? type}, version ${v.number}, ${DOCUMENT[v.status as string]}. ${WHO[v.source as string]}, le ${at(v.created_at)}${v.approved_at ? tr`, approuvée le ${at(v.approved_at)}` : ''}.${v.change_summary ? ` ${inline(v.change_summary as string)}` : ''}`;
      files.set(`documents/${slug(type)}.md`, page(about(current), !approved && tr('> Aucune version n’est approuvée : voici la dernière.'), (current.content as string).trimEnd()));
      if (mine.length > 1) for (const v of mine) files.set(`documents/versions/${slug(type)}-v${v.number}.md`, page(about(v), (v.content as string).trimEnd()));
    }
  }

  private decisions(p: Project, files: Map<string, string>) {
    const items = this.all('SELECT * FROM discovery_items WHERE project_id = ? ORDER BY id', p.id);
    const recaps = this.all("SELECT * FROM recaps WHERE project_id = ? AND status = 'confirmed' ORDER BY id", p.id);
    if (!items.length && !recaps.length) return;
    files.set('decisions.md', page(
      tr('# Décisions'),
      ...Object.entries(ITEM).flatMap(([kind, title]) => {
        const mine = items.filter((i) => i.kind === kind);
        return mine.length ? [`## ${title}`, list(mine.map((i) => `${inline(i.text as string)} *(${ITEM_STATUS[i.status as string]}${i.decided_at ? tr` le ${at(i.decided_at)}` : ''})*`))] : [];
      }),
      ...recaps.flatMap((r) => [tr`## Récapitulatif confirmé le ${at(r.decided_at)}`, (r.content as string).trim()]),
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
      tr('# Tâches'),
      milestones.length > 0 && tr`## Jalons\n\n${list(milestones.map((m) => `**${inline(m.title as string)}**${m.target_date ? ` (${m.target_date})` : ''}${m.description ? ` : ${inline(m.description as string)}` : ''}`))}`,
      ...epics.flatMap((e) => [`## ${inline(e.title as string)}`, (e.objective as string).trim(), list(tasks.filter((t) => t.epic_id === e.id).map(line))]),
      loose.length > 0 && `## ${epics.length ? tr('Sans épic') : tr('Liste')}\n\n${list(loose.map(line))}`,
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
        tr`État : ${TASK[t.status as string]}`, tr`Priorité : ${t.priority}`, ...(t.agent ? [tr`Confiée à : ${AGENT_LABELS[t.agent as 'claude']}${t.agent_reason ? ` (${inline(t.agent_reason as string)})` : ''}`] : []),
        ...(t.epic ? [tr`Épic : ${inline(t.epic as string)}`] : []), ...(t.milestone ? [tr`Jalon : ${inline(t.milestone as string)}`] : []), ...(needs.length ? [tr`Dépend de : ${needs.map((n) => `T-${n.number}`).join(', ')}`] : []),
        t.approved_at ? tr`Approuvée le ${at(t.approved_at)}` : tr('Pas approuvée'), ...(t.blocked_reason ? [tr`Bloquée : ${inline(t.blocked_reason as string)}`] : []),
      ]),
      t.description && (t.description as string).trim(),
      tr`## Critères d’acceptation\n\n${list(json<string[]>(t.acceptance_criteria).map((c) => inline(c)))}`,
      attempts.length > 0 && tr('## Tentatives'),
      ...attempts.flatMap((e) => {
        const [files, refusals, notices] = [json<{ change: string; path: string }[]>(e.files), json<string[]>(e.refusals), json<string[]>(e.notices)];
        return [
          tr`### Tentative ${e.attempt}, ${ATTEMPT[e.status as string]}${e.conflict ? tr(' (conflit à régler)') : ''}`,
          list([
            `${AGENT_LABELS[e.agent as 'claude']}${e.model_used ?? e.model_requested ? tr`, modèle ${e.model_used ?? e.model_requested}` : ''}`, tr`Du ${at(e.started_at ?? e.created_at)}${e.ended_at ? tr` au ${at(e.ended_at)}` : ''}`,
            ...(e.head_after ? [tr`Commit ${short(e.head_after)}`] : []), ...(e.error ? [tr`Problème : ${inline(e.error as string)}`] : []), ...(e.instructions ? [tr`Tes consignes : ${inline(e.instructions as string)}`] : []),
          ]),
          e.summary && tr`Compte rendu de l’agent, non vérifié :\n\n${quote(e.summary as string)}`,
          files.length > 0 && tr`Fichiers changés :\n\n${list(files.map((f) => `${f.change} \`${f.path}\``))}`,
          refusals.length > 0 && tr`Refusé :\n\n${list(refusals.map((r) => inline(r)))}`,
          notices.length > 0 && tr`À vérifier :\n\n${list(notices.map((r) => inline(r)))}`,
        ];
      }),
      commands.length > 0 && tr`## Commandes demandées\n\n${list(commands.map((c) => tr`\`${inline(c.command as string)}\` : ${ANSWER[c.status as string]}${c.remembered ? tr(', pour tout le projet') : ''}${c.note ? ` (${inline(c.note as string)})` : ''}, le ${at(c.created_at)}`))}`,
      checks.length > 0 && tr('## Vérifications'),
      ...checks.flatMap((c) => [`### ${inline(c.name as string)}, ${CHECK[c.status as string]}`, list([`\`${inline(c.command as string)}\``, tr`Commit ${short(c.commit_hash)}, le ${at(c.created_at)}`, ...(c.error ? [inline(c.error as string)] : [])]), c.output && code(redactLog(c.output as string).slice(-5000))]),
      ...this.reviews.list(id).toSorted((a, b) => a.number - b.number).flatMap((r) => [
        tr`## Revue ${r.number} : ${REVIEW[r.result]}`,
        list([tr`Le ${at(r.createdAt)}, sur la tentative ${r.attempt}${r.commit ? tr`, commit ${short(r.commit)}` : ''}`, ...r.criteria.map((c) => `${inline(c.text)} : ${VERDICT[c.verdict]}${c.note ? ` (${inline(c.note)})` : ''}`), ...(r.exceptions.length ? [tr`Accepté malgré : ${r.exceptions.map(inline).join(' ')} Raison : ${inline(r.overrideReason ?? '')}`] : [])]),
        r.feedback && quote(r.feedback),
      ]),
      moves.length > 0 && tr`## Parcours\n\n${list(moves.map((m) => `${at(m.at)}, ${WHO[m.actor as string] ?? m.actor} : ${TASK[m.from_status as string]} → ${TASK[m.to_status as string]}${m.reason ? ` (${inline(m.reason as string)})` : ''}${m.evidence ? tr` Preuve : ${inline(m.evidence as string)}` : ''}`))}`,
    );
  }

  private conversations(p: Project, files: Map<string, string>) {
    const messages = this.all(`SELECT m.*, c.title, ${FILE_NAMES} AS files FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.project_id = ? ORDER BY c.rowid, m.id`, p.id);
    if (!messages.length) return;
    const parts: string[] = [tr('# Conversations')];
    let last: unknown = null;
    for (const m of messages) {
      if (m.conversation_id !== last) parts.push(`## ${inline(m.title as string)}`);
      last = m.conversation_id;
      parts.push(`**${WHO[m.role as string]}**, ${at(m.created_at)}`, quote([m.content, m.files && tr`Fichiers joints : ${m.files}`].filter(Boolean).join('\n\n')));
    }
    files.set('conversations.md', page(...parts));
  }

  private history(p: Project, files: Map<string, string>) {
    const events = this.all('SELECT * FROM audit_events WHERE project_id = ? ORDER BY id', p.id);
    if (!events.length) return;
    files.set('historique.md', page(tr('# Historique'), list(events.map((e) => {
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
