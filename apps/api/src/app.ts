import 'reflect-metadata';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { MAX_FILE_BYTES, type Runner } from '@atlas/shared';
import { claudeAdapter } from './adapters/claude.js';
import { codexAdapter, codexCommand, codexSandbox } from './adapters/codex.js';
import { ADAPTERS, Agents, AgentsController } from './agents.js';
import { Attachments, AttachmentsController } from './attachments.js';
import { Audit, AuditController } from './audit.js';
import { Autopilot, AutopilotController } from './autopilot.js';
import { Conflicts } from './conflicts.js';
import { applyRestore, Backups, BackupsController, DATABASE_FILE, RESTART } from './backups.js';
import { Checks, ChecksController, SANDBOX } from './checks.js';
import { Chat, ChatController } from './chat.js';
import { ATLAS_PORTS, Commands, CommandsController } from './commands.js';
import { Claude, claudeCommand } from './claude.js';
import { Combined } from './combined.js';
import type { Command } from './processes.js';
import { ProjectContext } from './context.js';
import { Database } from './database.js';
import { Documents, DocumentsController } from './documents.js';
import { Executions, ExecutionsController } from './executions.js';
import { Exports, ExportsController } from './exports.js';
import { ErrorFilter, localOnly } from './http.js';
import { Integrations, IntegrationsController } from './integrations.js';
import { Live, LiveController } from './live.js';
import { MetricsController, MetricsService } from './metrics.js';
import { PlanProposals } from './plan-proposals.js';
import { Planning, PlanningController } from './planning.js';
import { Previews, PreviewsController } from './previews.js';
import { Projects, ProjectsController } from './projects.js';
import { RELEASE_REPOSITORY } from './release-source.js';
import { RELEASE_SOURCE, type ReleaseSource, ReleasesController, ReleasesService } from './releases.js';
import { Reviews, ReviewsController } from './reviews.js';
import { Runs, RunsController } from './runs.js';
import { SettingsController, SettingsService } from './settings.js';
import { defaultPlaces, SKILL_PLACES, type SkillPlaces, Skills, SkillsController } from './skills.js';
import { Slots } from './slots.js';
import { Supervisor, SupervisorController } from './supervisor.js';
import { UsageController, UsageService } from './usage.js';
import { Updates } from './updates.js';
import { defaultWorktrees, Workspaces, WorkspacesController, WORKTREES_DIR } from './workspaces.js';

@Controller('api/health')
class HealthController {
  @Get()
  get() {
    // The desktop application joins an Atlas that already runs, and nothing else that would answer here.
    return { status: 'ok', app: 'atlas' };
  }
}

@Module({})
class AppModule {}

export interface AppOptions {
  databaseFile: string;
  /** Ports the browser or the web server may use to reach the API. */
  allowedPorts: number[];
  quiet?: boolean;
  /** Stand-ins for the real programs, in tests. */
  claude?: Command;
  codex?: Command;
  /** Used when the owner chose no folder in the settings. */
  worktrees?: string;
  skillPlaces?: SkillPlaces;
  releases?: ReleaseSource;
  /** Closes this application and opens a new one. Without it, a restored copy waits for the next start. */
  restart?: () => void;
}

/** After `listen`, call `start(app)`: it resumes work this process now owns. */
export async function createApp({ databaseFile, allowedPorts, quiet, claude = claudeCommand(), codex = codexCommand(), worktrees = process.env.ATLAS_WORKTREES_PATH ?? defaultWorktrees(), skillPlaces = defaultPlaces(), releases = { repository: RELEASE_REPOSITORY }, restart = () => {} }: AppOptions) {
  applyRestore(databaseFile);
  const db = new Database(databaseFile);
  // An empty folder of its own, so Claude Code never starts inside a project.
  const cwd = path.join(databaseFile === ':memory:' ? path.join(tmpdir(), 'atlas') : path.dirname(databaseFile), 'claude-empty');
  const app = await NestFactory.create<NestExpressApplication>(
    {
      module: AppModule,
      controllers: [HealthController, PreviewsController, UsageController, ReleasesController, AttachmentsController, IntegrationsController, ProjectsController, SettingsController, AuditController, RunsController, ChatController, DocumentsController, PlanningController, AgentsController, ExecutionsController, WorkspacesController, LiveController, ChecksController, ReviewsController, SupervisorController, MetricsController, CommandsController, AutopilotController, BackupsController, ExportsController, SkillsController],
      providers: [
        { provide: Database, useValue: db },
        { provide: Claude, useValue: new Claude(claude, cwd) },
        { provide: ADAPTERS, useValue: { claude: claudeAdapter(claude, allowedPorts), codex: codexAdapter(codex) } satisfies Record<Runner, unknown> },
        { provide: SANDBOX, useValue: codexSandbox(codex) },
        { provide: WORKTREES_DIR, useValue: worktrees },
        { provide: ATLAS_PORTS, useValue: allowedPorts },
        { provide: SKILL_PLACES, useValue: skillPlaces },
        { provide: RELEASE_SOURCE, useValue: releases },
        { provide: DATABASE_FILE, useValue: databaseFile },
        { provide: RESTART, useValue: restart },
        Audit, UsageService, ReleasesService, Attachments, Slots, Live, Updates, Checks, Previews, Commands, Combined, Integrations, Conflicts, Autopilot, Reviews, Supervisor, Agents, Workspaces, Executions, Projects, SettingsService, ProjectContext, Runs, Chat, Documents, Planning, PlanProposals, MetricsService, Backups, Exports, Skills,
      ],
    },
    { bodyParser: false, ...(quiet && { logger: false as const }) },
  );
  app.use(localOnly(allowedPorts));
  app.useBodyParser('json', { limit: '3mb' });
  app.useBodyParser('raw', { type: 'application/octet-stream', limit: MAX_FILE_BYTES });
  // Whatever the owner changes shows in every open page, and lets Atlas go on at once.
  const live = app.get(Live);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET') res.on('finish', () => res.statusCode < 400 && live.changed(true));
    next();
  });
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
  // The website keeps its connections to use them again. One that closes just as it is used gives an error: only the website closes them.
  app.getHttpServer().keepAliveTimeout = 0;
  return app;
}

export async function start(app: NestExpressApplication) {
  // First: a copy of the data as the last Atlas left them.
  app.get(Backups).start();
  app.get(Attachments).start();
  app.get(Runs).start();
  await app.get(Checks).start();
  await app.get(Executions).start();
  app.get(Autopilot).start();
  app.get(ReleasesService).start();
  app.get(Slots).open();
}
