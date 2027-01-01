import { randomUUID } from 'node:crypto';
import { Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Injectable, NotFoundException, Param, ParseEnumPipe, ParseIntPipe, ParseUUIDPipe, Post } from '@nestjs/common';
import { type AuditAction, batchSchema, DOCUMENT_LABELS, DOCUMENT_TYPES, type DocumentBatch, type DocumentComment, documentCommentSchema, type DocumentContent, type DocumentDetail, type DocumentStatus, type DocumentSummary, type DocumentType, type DocumentVersion, draftDocumentSchema, isActive, type Run, saveDocumentSchema, type Source, tr } from '@atlas/shared';
import { z } from 'zod';
import { FILE_NAMES } from './attachments.js';
import { Audit } from './audit.js';
import { block, DATA_RULE, ProjectContext, sha256 } from './context.js';
import { Database } from './database.js';
import { ZodPipe } from './http.js';
import { Planning } from './planning.js';
import { Projects } from './projects.js';
import { type RunHandler, Runs } from './runs.js';
import { Slots } from './slots.js';

const draftSchema = z.object({
  content: z.string().trim().min(1).max(400_000).describe('Le document complet, en Markdown, titre compris.'),
  changeSummary: z.string().trim().min(1).describe('Une phrase : ce que contient cette version ou ce qui change par rapport à la précédente.'),
});

const PURPOSE: Record<DocumentType, string> = {
  prd: 'objectif, utilisateurs, périmètre et hors périmètre, parcours, exigences numérotées avec priorité, exigences non fonctionnelles, risques, critères d’acceptation',
  architecture: 'composants et responsabilités, choix techniques et leurs raisons, flux principaux, limites, risques',
  'data-model': 'entités, champs, relations, règles d’intégrité, conservation des données',
  api: 'points d’entrée, entrées et sorties, erreurs, droits',
  security: 'éléments à protéger, menaces, mesures, points à vérifier',
  test: 'niveaux de test, scénarios reliés aux critères d’acceptation, données de test, critères de sortie',
  deployment: 'environnements, étapes d’installation, configuration, sauvegarde, retour arrière, surveillance',
};

const system = (type: DocumentType) => `Tu es Atlas. Tu rédiges le document « ${DOCUMENT_LABELS[type]} » d’un projet logiciel, en Markdown, dans la langue du projet.
Contenu attendu : ${PURPOSE[type]}. Adapte la longueur à la taille du projet ; n’ajoute pas de section vide.
<documents_en_attente> contient des brouillons pas encore approuvés : reste cohérent avec eux, sans les traiter comme approuvés.
Seuls <recapitulatif_confirme>, <decisions_confirmees>, <hypotheses_confirmees>, <reponses_du_proprietaire> et <documents_approuves> font foi. Ce qui vient d’ailleurs, ou que tu proposes toi-même, porte la mention « à confirmer ». N’invente ni chiffre, ni date, ni nom.
Termine par les hypothèses, puis les questions ouvertes.
Si <version_actuelle> est présente, améliore-la, en appliquant chaque remarque numérotée des consignes et sans changer le reste sans raison : garde ce que le propriétaire a écrit, sauf si ses consignes ou une décision confirmée demandent autre chose.
${DATA_RULE}`;

type Row = Record<string, unknown>;
const toVersion = (r: Row): DocumentVersion => ({
  number: r.number as number,
  status: r.status as DocumentStatus,
  source: r.source as DocumentVersion['source'],
  changeSummary: r.change_summary as string,
  checksum: r.checksum as string,
  createdAt: r.created_at as string,
  approvedAt: r.approved_at as string | null,
});

@Injectable()
export class Documents {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
    @Inject(Projects) private readonly projects: Projects,
    @Inject(ProjectContext) private readonly context: ProjectContext,
    @Inject(Runs) private readonly runs: Runs,
    @Inject(Planning) private readonly planning: Planning,
    @Inject(Slots) slots: Slots,
  ) {
    runs.handle('document', this.handler);
    // Before the queue itself, so that the next document takes the place of the one just written.
    slots.serve(-1, () => this.continueBatches());
  }

  list(projectId: string): DocumentSummary[] {
    this.projects.get(projectId);
    const prd = this.detail(projectId, 'prd').versions.find((v) => v.status !== 'Superseded');
    return DOCUMENT_TYPES.map((type) => {
      const { versions, run } = this.detail(projectId, type);
      return { type, latest: versions[0] ?? null, approvedNumber: versions.find((v) => v.status === 'Approved')?.number ?? null, run, outdated: type !== 'prd' && versions[0] && prd ? this.outdated(projectId, type, versions[0], prd) : null };
    });
  }

  private outdated(projectId: string, type: DocumentType, latest: DocumentVersion, prd: DocumentVersion): string | null {
    if (latest.status === 'Superseded') return null;
    const row = this.db.sql.prepare('SELECT r.sources FROM document_versions v JOIN documents d ON d.id = v.document_id JOIN runs r ON r.id = v.run_id WHERE d.project_id = ? AND d.type = ? AND v.number = ?').get(projectId, type, latest.number);
    const seen = row && (JSON.parse(row.sources as string) as Source[]).find((s) => s.origin === 'document' && s.label.startsWith(`${DOCUMENT_LABELS.prd} v`));
    return seen && seen.checksum !== prd.checksum ? tr`Écrit à partir du ${seen.label.replace(/ \(.*/, '')}. Le PRD est maintenant en version ${prd.number}.` : null;
  }

  detail(projectId: string, type: DocumentType): DocumentDetail {
    this.projects.get(projectId);
    const versions = this.db.sql
      .prepare('SELECT v.number, v.status, v.source, v.change_summary, v.checksum, v.created_at, v.approved_at FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.project_id = ? AND d.type = ? ORDER BY v.number DESC')
      .all(projectId, type)
      .map(toVersion);
    return { type, versions, run: this.runs.latest({ projectId, documentType: type }) };
  }

  version(projectId: string, type: DocumentType, number: number): DocumentContent {
    const row = this.db.sql.prepare('SELECT v.* FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE d.project_id = ? AND d.type = ? AND v.number = ?').get(projectId, type, number);
    if (!row) throw new NotFoundException(tr("Cette version n'existe pas."));
    return { ...toVersion(row), content: row.content as string, run: row.run_id ? this.runs.get(row.run_id as string) : null };
  }

  save(projectId: string, type: DocumentType, input: z.output<typeof saveDocumentSchema>): DocumentContent {
    return this.db.transaction(() => {
      this.projects.getOpen(projectId);
      const { versions, run } = this.detail(projectId, type);
      this.refuseWhileWriting(run);
      const latest = versions[0];
      if ((latest?.number ?? 0) !== input.baseNumber) throw new ConflictException(tr('Une version plus récente existe. Copie ton texte, puis recharge la page.'));
      if (latest?.checksum === sha256(input.content)) throw new ConflictException(tr('Le texte est identique à la dernière version.'));
      const number = this.append(projectId, type, { content: input.content, changeSummary: input.changeSummary || (latest ? tr('Modification manuelle') : tr('Première version')), run: null }, new Date().toISOString());
      return this.version(projectId, type, number);
    });
  }

  move(projectId: string, type: DocumentType, number: number, to: 'In Review' | 'Draft' | 'Approved' | 'Superseded'): DocumentDetail {
    const [from, action, refusal]: [DocumentStatus[], AuditAction, string] = (
      {
        'In Review': [['Draft'], 'document.submitted', tr('Seul un brouillon peut être envoyé en relecture.')],
        Draft: [['In Review'], 'document.returned', tr('Cette version n’est pas en relecture.')],
        Approved: [['In Review'], 'document.approved', tr('Envoie d’abord cette version en relecture.')],
        Superseded: [['Draft', 'In Review'], 'document.rejected', tr('Cette version n’attend plus de décision.')],
      } satisfies Record<typeof to, [DocumentStatus[], AuditAction, string]>
    )[to];
    const moved = this.db.transaction(() => {
      this.projects.getOpen(projectId);
      const { versions, run } = this.detail(projectId, type);
      this.refuseWhileWriting(run);
      const version = versions.find((v) => v.number === number);
      if (!version) throw new NotFoundException(tr("Cette version n'existe pas."));
      if (!from.includes(version.status)) throw new ConflictException(refusal);
      const now = new Date().toISOString();
      const id = this.db.sql.prepare('SELECT id FROM documents WHERE project_id = ? AND type = ?').get(projectId, type)!.id as string;
      if (to === 'Approved') this.db.sql.prepare("UPDATE document_versions SET status = 'Superseded' WHERE document_id = ? AND status = 'Approved'").run(id);
      this.db.sql.prepare('UPDATE document_versions SET status = ?, approved_at = ? WHERE document_id = ? AND number = ?').run(to, to === 'Approved' ? now : null, id, number);
      this.audit.record(
        { action, objectType: 'document', objectId: id, objectLabel: `${DOCUMENT_LABELS[type]} v${number}`, projectId, before: { documentStatus: version.status }, after: { documentStatus: to, ...(to === 'Approved' && { checksum: version.checksum }) } },
        now,
      );
      return this.detail(projectId, type);
    });
    if (to === 'Approved' || to === 'Superseded') this.planWhenReady(projectId);
    return moved;
  }

  // Several documents at once

  batch(projectId: string): DocumentBatch | null {
    const b = this.openBatch(projectId);
    return b && { types: b.types, left: b.types.filter((t) => this.runOf(b, projectId, t)?.status !== 'Completed') };
  }
  private openBatch(projectId: string) {
    const r = this.db.sql.prepare('SELECT * FROM document_batches WHERE project_id = ? AND ended_at IS NULL').get(projectId);
    return r ? { id: r.id as number, types: JSON.parse(r.types as string) as DocumentType[], instructions: r.instructions as string, after: r.after_run as number } : null;
  }
  private runOf = (b: { after: number }, projectId: string, type: DocumentType) =>
    this.db.sql.prepare("SELECT status FROM runs WHERE project_id = ? AND kind = 'document' AND document_type = ? AND rowid > ? ORDER BY rowid DESC LIMIT 1").get(projectId, type, b.after) as { status: Run['status'] } | undefined;

  startBatch(projectId: string, { types, instructions }: z.output<typeof batchSchema>): DocumentBatch {
    this.db.transaction(() => {
      this.projects.getOpen(projectId);
      if (this.openBatch(projectId)) throw new ConflictException(tr('Atlas rédige déjà une série de documents.'));
      this.refuseWithoutFacts(projectId);
      for (const t of types) this.refuseWhileWriting(this.detail(projectId, t).run);
      const after = this.db.sql.prepare('SELECT coalesce(max(rowid), 0) AS n FROM runs').get()!.n as number;
      this.db.sql.prepare('INSERT INTO document_batches (project_id, types, instructions, after_run, created_at) VALUES (?, ?, ?, ?, ?)').run(projectId, JSON.stringify(DOCUMENT_TYPES.filter((t) => types.includes(t))), instructions, after, new Date().toISOString());
    });
    this.continueBatches();
    this.runs.pump();
    return this.batch(projectId) ?? { types, left: [] };
  }

  /** What is being written goes on; nothing follows it. */
  stopBatch(projectId: string) {
    this.projects.getOpen(projectId);
    this.db.sql.prepare('UPDATE document_batches SET ended_at = ? WHERE project_id = ? AND ended_at IS NULL').run(new Date().toISOString(), projectId);
    return this.list(projectId);
  }

  /** Starts the next document of each batch once the one before is written. Everything is read from the database, so it can run at any time. */
  private continueBatches() {
    for (const { project_id } of this.db.sql.prepare("SELECT b.project_id FROM document_batches b JOIN projects p ON p.id = b.project_id WHERE b.ended_at IS NULL AND p.status <> 'Archived'").all()) {
      const projectId = project_id as string;
      this.db.transaction(() => {
        const b = this.openBatch(projectId)!;
        const end = () => this.db.sql.prepare('UPDATE document_batches SET ended_at = ? WHERE id = ?').run(new Date().toISOString(), b.id);
        for (const type of b.types) {
          const run = this.runOf(b, projectId, type);
          if (run?.status === 'Completed') continue;
          if (run?.status === 'Cancelled') return void end(); // the owner stopped it
          // A failure waits for the owner, who can start it again from its card.
          if (!run) this.runs.enqueue({ kind: 'document', projectId, documentType: type, baseVersion: this.detail(projectId, type).versions[0]?.number ?? 0, instructions: b.instructions }, new Date().toISOString());
          return;
        }
        end();
      });
    }
  }

  /** Once every document asked for together has its answer, the plan is prepared, one time only. */
  private planWhenReady(projectId: string) {
    const last = this.db.sql.prepare('SELECT types, ended_at FROM document_batches WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId);
    if (!last?.ended_at) return;
    const waiting = (JSON.parse(last.types as string) as DocumentType[]).some((t) => ['Draft', 'In Review'].includes(this.detail(projectId, t).versions[0]?.status ?? 'Draft'));
    const { tasks, run, proposalBlocker } = this.planning.plan(projectId);
    if (!waiting && !tasks.length && !run && !proposalBlocker) this.planning.propose(projectId, { instructions: '', replaceRunId: null });
  }

  // Remarks

  comments(projectId: string, type: DocumentType, number: number): DocumentComment[] {
    this.version(projectId, type, number);
    return this.db.sql.prepare('SELECT id, quote, comment FROM document_comments WHERE project_id = ? AND type = ? AND number = ? AND run_id IS NULL ORDER BY id').all(projectId, type, number).map((r) => ({ id: r.id as number, quote: r.quote as string, comment: r.comment as string }));
  }
  comment(projectId: string, type: DocumentType, number: number, { quote, comment }: z.output<typeof documentCommentSchema>): DocumentComment[] {
    this.projects.getOpen(projectId);
    if (this.comments(projectId, type, number).length >= 50) throw new ConflictException(tr('50 remarques au maximum. Envoie d’abord celles-ci.'));
    this.db.sql.prepare('INSERT INTO document_comments (project_id, type, number, quote, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(projectId, type, number, quote, comment, new Date().toISOString());
    return this.comments(projectId, type, number);
  }
  removeComment(projectId: string, type: DocumentType, number: number, id: number): DocumentComment[] {
    this.projects.getOpen(projectId);
    this.db.sql.prepare('DELETE FROM document_comments WHERE id = ? AND project_id = ? AND type = ? AND number = ? AND run_id IS NULL').run(id, projectId, type, number);
    return this.comments(projectId, type, number);
  }
  /** All of them go together, on the version they were written on. */
  sendComments(projectId: string, type: DocumentType, number: number): DocumentDetail {
    const remarks = this.comments(projectId, type, number);
    if (!remarks.length) throw new ConflictException(tr('Aucune remarque à envoyer.'));
    if (this.detail(projectId, type).versions[0]!.number !== number) throw new ConflictException(tr('Une version plus récente existe. Relis-la avant d’envoyer tes remarques.'));
    const text = remarks.map((c, i) => `${i + 1}. Passage : « ${c.quote} »\n   Remarque : ${c.comment}`).join('\n\n');
    return this.draft(projectId, type, tr`Remarques sur la version ${number}, à appliquer toutes :\n\n${text}`, remarks.map((c) => c.id));
  }

  private refuseWithoutFacts(projectId: string) {
    const confirmed = this.context.items(projectId).some((i) => i.status === 'confirmed' && i.kind !== 'question') || !!this.db.sql.prepare("SELECT 1 FROM recaps WHERE project_id = ? AND status = 'confirmed'").get(projectId);
    const prdApproved = this.detail(projectId, 'prd').versions.some((v) => v.status === 'Approved');
    if (!confirmed && !prdApproved) throw new ConflictException(tr('Atlas rédige à partir de ce que tu as validé. Confirme d’abord au moins une décision dans le chat.'));
  }

  draft(projectId: string, type: DocumentType, instructions: string, comments: number[] = []): DocumentDetail {
    this.db.transaction(() => {
      this.projects.getOpen(projectId);
      const { versions, run } = this.detail(projectId, type);
      this.refuseWhileWriting(run);
      this.refuseWithoutFacts(projectId);
      const id = this.runs.enqueue({ kind: 'document', projectId, documentType: type, baseVersion: versions[0]?.number ?? 0, instructions }, new Date().toISOString());
      for (const c of comments) this.db.sql.prepare('UPDATE document_comments SET run_id = ? WHERE id = ?').run(id, c);
    });
    this.runs.pump();
    return this.detail(projectId, type);
  }

  private readonly handler: RunHandler<typeof draftSchema> = {
    output: draftSchema,
    timeoutMs: 15 * 60_000,
    prepare: async (run: Run) => {
      const project = this.projects.get(run.projectId);
      const type = run.documentType!;
      // A refused version is not a starting point: go back to the approved one, if any.
      const { versions } = this.detail(run.projectId, type);
      const base = versions.find((v) => v.number === run.baseVersion);
      const from = base?.status === 'Superseded' ? versions.find((v) => v.status === 'Approved') : base;
      const current = from ? this.version(run.projectId, type, from.number).content : '';
      const { text, sources, notices } = await this.context.gather(project, type);
      // Not approved yet, but documents written together must agree.
      const waiting = DOCUMENT_TYPES.filter((t) => t !== type).flatMap((t) => {
        const v = this.detail(run.projectId, t).versions[0];
        return v && (v.status === 'Draft' || v.status === 'In Review') ? [{ label: `${DOCUMENT_LABELS[t]} v${v.number} (brouillon)`, checksum: v.checksum, content: this.version(run.projectId, t, v.number).content }] : [];
      });
      // The draft of the PRD counts more than the version it replaces.
      const all: Source[] = [...waiting.map(({ label, checksum }) => ({ origin: 'document' as const, label, checksum })), ...sources];
      const messages = this.db.sql.prepare(`SELECT m.role, m.content, ${FILE_NAMES} AS files FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.project_id = ? ORDER BY m.id`).all(run.projectId) as { role: 'owner' | 'atlas'; content: string; files: string | null }[];
      const history = this.context.transcript(messages);
      const prompt = [text, block('documents_en_attente', waiting.map((w) => `## ${w.label}\n${w.content}`).join('\n\n')), history.text, block('version_actuelle', current), block('consignes_du_proprietaire', run.instructions), `Rédige le document « ${DOCUMENT_LABELS[type]} ».`].filter(Boolean).join('\n\n');
      return { system: system(type), prompt, sources: all, notices: history.notice ? [...notices, history.notice] : notices };
    },
    complete: (run, output, at) => {
      this.append(run.projectId, run.documentType!, { content: output.content, changeSummary: output.changeSummary.slice(0, 500), run }, at);
    },
    retry: (run) => ({ baseVersion: this.detail(run.projectId, run.documentType!).versions[0]?.number ?? 0 }),
  };

  private refuseWhileWriting(run: Run | null) {
    if (run && isActive(run.status)) throw new ConflictException(tr('Atlas rédige ce document. Attends la fin ou arrête la rédaction.'));
  }

  /** Adds a draft; the version that was still open becomes Superseded, the approved one stays in force. */
  private append(projectId: string, type: DocumentType, input: { content: string; changeSummary: string; run: Run | null }, at: string): number {
    const { sql } = this.db;
    sql.prepare('INSERT INTO documents VALUES (?, ?, ?, ?) ON CONFLICT (project_id, type) DO NOTHING').run(randomUUID(), projectId, type, at);
    const id = sql.prepare('SELECT id FROM documents WHERE project_id = ? AND type = ?').get(projectId, type)!.id as string;
    const number = (sql.prepare('SELECT coalesce(max(number), 0) AS n FROM document_versions WHERE document_id = ?').get(id)!.n as number) + 1;
    // Edits are refused while Atlas writes, so this only fires if that rule is broken: better to fail than to bury an edit.
    if (input.run && input.run.baseVersion !== number - 1) throw new Error(`Document ${type} changed while Atlas was writing it`);
    const checksum = sha256(input.content);
    const source = input.run ? 'atlas' : 'owner';
    sql.prepare("UPDATE document_versions SET status = 'Superseded' WHERE document_id = ? AND status IN ('Draft', 'In Review')").run(id);
    sql
      .prepare("INSERT INTO document_versions (document_id, number, status, content, checksum, source, run_id, change_summary, created_at) VALUES (?, ?, 'Draft', ?, ?, ?, ?, ?, ?)")
      .run(id, number, input.content, checksum, source, input.run?.id ?? null, input.changeSummary, at);
    this.audit.record(
      { actor: source, action: 'document.saved', objectType: 'document', objectId: id, objectLabel: `${DOCUMENT_LABELS[type]} v${number}`, projectId, before: null, after: { changeSummary: input.changeSummary, checksum } },
      at,
    );
    return number;
  }
}

const Project = () => Param('projectId', ParseUUIDPipe);
const Type = () => Param('type', new ParseEnumPipe(Object.fromEntries(DOCUMENT_TYPES.map((t) => [t, t]))));
const Number_ = () => Param('number', ParseIntPipe);

@Controller('api/projects/:projectId/documents')
export class DocumentsController {
  constructor(@Inject(Documents) private readonly documents: Documents) {}

  @Get()
  list(@Project() id: string) {
    return this.documents.list(id);
  }
  @Post('batch')
  startBatch(@Project() id: string, @Body(new ZodPipe(batchSchema)) body: z.output<typeof batchSchema>) {
    return this.documents.startBatch(id, body);
  }
  @Post('batch/stop')
  @HttpCode(200)
  stopBatch(@Project() id: string) {
    return this.documents.stopBatch(id);
  }
  @Get(':type/versions/:number/comments')
  comments(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.comments(id, type, number);
  }
  @Post(':type/versions/:number/comments')
  comment(@Project() id: string, @Type() type: DocumentType, @Number_() number: number, @Body(new ZodPipe(documentCommentSchema)) body: z.output<typeof documentCommentSchema>) {
    return this.documents.comment(id, type, number, body);
  }
  @Delete(':type/versions/:number/comments/:comment')
  removeComment(@Project() id: string, @Type() type: DocumentType, @Number_() number: number, @Param('comment', ParseIntPipe) comment: number) {
    return this.documents.removeComment(id, type, number, comment);
  }
  @Post(':type/versions/:number/comments/send')
  sendComments(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.sendComments(id, type, number);
  }
  @Get(':type')
  detail(@Project() id: string, @Type() type: DocumentType) {
    return this.documents.detail(id, type);
  }
  @Post(':type/draft')
  draft(@Project() id: string, @Type() type: DocumentType, @Body(new ZodPipe(draftDocumentSchema)) body: { instructions: string }) {
    return this.documents.draft(id, type, body.instructions);
  }
  @Post(':type/versions')
  save(@Project() id: string, @Type() type: DocumentType, @Body(new ZodPipe(saveDocumentSchema)) body: z.output<typeof saveDocumentSchema>) {
    return this.documents.save(id, type, body);
  }
  @Get(':type/versions/:number')
  version(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.version(id, type, number);
  }
  @Post(':type/versions/:number/submit')
  @HttpCode(200)
  submit(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.move(id, type, number, 'In Review');
  }
  @Post(':type/versions/:number/return')
  @HttpCode(200)
  return(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.move(id, type, number, 'Draft');
  }
  @Post(':type/versions/:number/approve')
  @HttpCode(200)
  approve(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.move(id, type, number, 'Approved');
  }
  @Post(':type/versions/:number/reject')
  @HttpCode(200)
  reject(@Project() id: string, @Type() type: DocumentType, @Number_() number: number) {
    return this.documents.move(id, type, number, 'Superseded');
  }
}
