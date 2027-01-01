import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import { Body, ConflictException, Controller, Get, Inject, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { createProjectSchema, type Overview, type Project, PROJECT_STATUSES, type ProjectStatus, type RepositoryState, tr, updateProjectSchema, versionSchema } from '@atlas/shared';
import type { z } from 'zod';
import { Audit, changes } from './audit.js';
import { Database } from './database.js';
import { ZodPipe } from './http.js';

type Row = Record<string, string | number | null>;

/** Looks at the disk only; never runs Git. In a worktree `.git` is a file, so both kinds count. */
function repositoryState(repo: string | null): RepositoryState {
  if (!repo) return 'none';
  if (!statSync(repo, { throwIfNoEntry: false })?.isDirectory()) return 'missing';
  return statSync(path.join(repo, '.git'), { throwIfNoEntry: false }) ? 'git' : 'not-git';
}

function safeRepositoryState(repo: string | null): RepositoryState {
  try {
    return repositoryState(repo);
  } catch {
    return 'missing'; // unreadable drive or folder
  }
}

const toProject = (r: Row): Project => ({
  id: r.id as string,
  name: r.name as string,
  description: r.description as string,
  status: r.status as ProjectStatus,
  repositoryPath: r.repository_path as string | null,
  repositoryState: safeRepositoryState(r.repository_path as string | null),
  protectedBranches: r.protected_branches ? JSON.parse(r.protected_branches as string) : null,
  setupCommand: r.setup_command as string | null,
  checks: JSON.parse(r.checks as string),
  preview: r.preview ? JSON.parse(r.preview as string) : { command: null, folder: null, isolated: true },
  autopilot: r.autopilot === 1,
  version: r.version as number,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
  archivedAt: r.archived_at as string | null,
});

const audited = (p: Pick<Project, 'name' | 'description' | 'status' | 'repositoryPath' | 'protectedBranches' | 'setupCommand' | 'checks' | 'preview'>) => ({
  name: p.name,
  description: p.description,
  status: p.status,
  repositoryPath: p.repositoryPath,
  protectedBranches: p.protectedBranches,
  setupCommand: p.setupCommand,
  checks: p.checks.map((c) => `${c.name} : ${c.command}${c.isolated ? '' : tr(' (sans isolation)')}`),
  previewCommand: p.preview.command,
  previewFolder: p.preview.folder,
  previewIsolated: p.preview.isolated,
});

@Injectable()
export class Projects {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Audit) private readonly audit: Audit,
  ) {}

  list(): Project[] {
    return (this.db.sql.prepare('SELECT * FROM projects ORDER BY updated_at DESC, rowid DESC').all() as Row[]).map(toProject);
  }

  get(id: string): Project {
    return toProject(this.row(id));
  }

  /** For anything that changes a project's content. */
  getOpen(id: string): Project {
    const project = this.get(id);
    if (project.status === 'Archived') throw new ConflictException(tr('Ce projet est archivé. Rouvre-le avant de le modifier.'));
    return project;
  }

  overview(): Overview {
    const projectsByStatus = Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0])) as Overview['projectsByStatus'];
    for (const r of this.db.sql.prepare('SELECT status, count(*) AS n FROM projects GROUP BY status').all()) projectsByStatus[r.status as ProjectStatus] = r.n as number;
    const recent = this.db.sql.prepare("SELECT * FROM projects WHERE status <> 'Archived' ORDER BY updated_at DESC, rowid DESC LIMIT 5").all() as Row[];
    return { projectsByStatus, recentProjects: recent.map(toProject) };
  }

  create(input: z.output<typeof createProjectSchema>): Project {
    const id = randomUUID();
    const now = new Date().toISOString();
    return this.db.transaction(() => {
      this.db.sql
        .prepare('INSERT INTO projects (id, name, description, status, repository_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, input.name, input.description, input.status, input.repositoryPath, now, now);
      this.audit.record({ action: 'project.created', objectType: 'project', objectId: id, objectLabel: input.name, projectId: id, before: null, after: { ...input } }, now);
      return this.get(id);
    });
  }

  update(id: string, { version, ...patch }: z.output<typeof updateProjectSchema>): Project {
    return this.db.transaction(() => {
      const current = this.expect(id, version);
      if (current.status === 'Archived') throw new ConflictException(tr('Ce projet est archivé. Rouvre-le avant de le modifier.'));
      const next = { ...current, ...patch };
      const diff = changes(audited(current), audited(next));
      if (!diff) return current;
      const now = new Date().toISOString();
      this.db.sql
        .prepare('UPDATE projects SET name = ?, description = ?, status = ?, repository_path = ?, protected_branches = ?, setup_command = ?, checks = ?, preview = ?, version = version + 1, updated_at = ? WHERE id = ?')
        .run(next.name, next.description, next.status, next.repositoryPath, next.protectedBranches && JSON.stringify(next.protectedBranches), next.setupCommand, JSON.stringify(next.checks), JSON.stringify(next.preview), now, id);
      this.audit.record({ action: 'project.updated', objectType: 'project', objectId: id, objectLabel: next.name, projectId: id, ...diff }, now);
      return this.get(id);
    });
  }

  /** Commands that Atlas proposed and the owner approved. Inside a transaction. */
  setChecks(id: string, setupCommand: string | null, checks: Project['checks']) {
    const current = this.getOpen(id);
    const next = { ...current, setupCommand: current.setupCommand ?? setupCommand, checks };
    const diff = changes(audited(current), audited(next));
    if (!diff) return;
    const now = new Date().toISOString();
    this.db.sql.prepare('UPDATE projects SET setup_command = ?, checks = ?, version = version + 1, updated_at = ? WHERE id = ?').run(next.setupCommand, JSON.stringify(checks), now, id);
    this.audit.record({ action: 'project.updated', objectType: 'project', objectId: id, objectLabel: current.name, projectId: id, ...diff }, now);
  }

  /** Not a setting of the project's content, so its version does not change. Inside a transaction. */
  setAutopilot(id: string, on: boolean, actor: 'owner' | 'atlas' = 'owner') {
    const project = this.getOpen(id);
    if (project.autopilot === on) return;
    this.db.sql.prepare('UPDATE projects SET autopilot = ? WHERE id = ?').run(on ? 1 : 0, id);
    this.audit.record({ actor, action: on ? 'autopilot.on' : 'autopilot.off', objectType: 'project', objectId: id, objectLabel: project.name, projectId: id, before: null, after: null }, new Date().toISOString());
  }

  archive(id: string, version: number): Project {
    return this.db.transaction(() => {
      const current = this.expect(id, version);
      if (current.status === 'Archived') throw new ConflictException(tr('Ce projet est déjà archivé.'));
      const running = this.db.sql.prepare("SELECT 1 FROM runs WHERE project_id = ? AND status IN ('Queued', 'Running') LIMIT 1").get(id);
      const working = this.db.sql.prepare('SELECT 1 FROM executions WHERE project_id = ? AND ended_at IS NULL LIMIT 1').get(id);
      const checking = this.db.sql.prepare('SELECT 1 FROM check_runs WHERE project_id = ? AND ended_at IS NULL LIMIT 1').get(id);
      if (checking) throw new ConflictException(tr('Des vérifications sont en cours sur ce projet. Attends leur fin ou arrête-les avant d’archiver.'));
      if (working) throw new ConflictException(tr('Un agent travaille ou attend sur ce projet. Arrête-le avant d’archiver.'));
      if (running) throw new ConflictException(tr('Atlas travaille encore sur ce projet. Attends la fin ou arrête-le avant d’archiver.'));
      return this.move(current, 'Archived', 'project.archived');
    });
  }

  reopen(id: string, version: number): Project {
    return this.db.transaction(() => {
      const current = this.expect(id, version);
      if (current.status !== 'Archived') throw new ConflictException(tr("Ce projet n'est pas archivé."));
      return this.move(current, this.row(id).status_before_archive as ProjectStatus, 'project.reopened');
    });
  }

  private move(current: Project, status: ProjectStatus, action: 'project.archived' | 'project.reopened'): Project {
    const now = new Date().toISOString();
    const archiving = status === 'Archived';
    this.db.sql
      .prepare('UPDATE projects SET status = ?, status_before_archive = ?, archived_at = ?, version = version + 1, updated_at = ? WHERE id = ?')
      .run(status, archiving ? current.status : null, archiving ? now : null, now, current.id);
    this.audit.record({ action, objectType: 'project', objectId: current.id, objectLabel: current.name, projectId: current.id, before: { status: current.status }, after: { status } }, now);
    return this.get(current.id);
  }

  private row(id: string): Row {
    const row = this.db.sql.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined;
    if (!row) throw new NotFoundException(tr("Ce projet n'existe pas."));
    return row;
  }

  private expect(id: string, version: number): Project {
    const current = this.get(id);
    if (current.version !== version) throw new ConflictException(tr('Ce projet a été modifié entre-temps. Recharge la page pour voir la dernière version.'));
    return current;
  }
}

const Id = () => Param('id', ParseUUIDPipe);

@Controller('api')
export class ProjectsController {
  constructor(@Inject(Projects) private readonly projects: Projects) {}

  @Get('overview')
  overview() {
    return this.projects.overview();
  }
  @Get('projects')
  list() {
    return this.projects.list();
  }
  @Post('projects')
  create(@Body(new ZodPipe(createProjectSchema)) body: z.output<typeof createProjectSchema>) {
    return this.projects.create(body);
  }
  @Get('projects/:id')
  get(@Id() id: string) {
    return this.projects.get(id);
  }
  @Patch('projects/:id')
  update(@Id() id: string, @Body(new ZodPipe(updateProjectSchema)) body: z.output<typeof updateProjectSchema>) {
    return this.projects.update(id, body);
  }
  @Post('projects/:id/archive')
  archive(@Id() id: string, @Body(new ZodPipe(versionSchema)) body: { version: number }) {
    return this.projects.archive(id, body.version);
  }
  @Post('projects/:id/reopen')
  reopen(@Id() id: string, @Body(new ZodPipe(versionSchema)) body: { version: number }) {
    return this.projects.reopen(id, body.version);
  }
}
