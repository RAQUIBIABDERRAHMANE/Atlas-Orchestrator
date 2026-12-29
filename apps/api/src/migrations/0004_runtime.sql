-- Run once in a fresh working copy, before any agent touches it (for example "npm ci"). Written by the owner only.
ALTER TABLE projects ADD COLUMN setup_command TEXT;

-- Last health check of each agent, and a hold while its quota is exhausted.
CREATE TABLE agent_states (
  agent TEXT PRIMARY KEY CHECK (agent IN ('claude', 'codex')),
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
  version TEXT,
  executable TEXT,
  diagnostics TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(diagnostics)),
  models TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(models)),
  checked_at TEXT,
  held_until TEXT,
  held_reason TEXT,
  CHECK ((held_until IS NULL) = (held_reason IS NULL))
) STRICT;

-- A row means: start nothing new. scope is 'global' or a project id.
CREATE TABLE pauses (
  scope TEXT PRIMARY KEY,
  reason TEXT,
  at TEXT NOT NULL
) STRICT;

-- One isolated copy (Git worktree) per task.
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  repository_path TEXT NOT NULL,
  path TEXT NOT NULL,
  git_dir TEXT NOT NULL,
  branch TEXT NOT NULL CHECK (branch GLOB 'atlas/*'),
  base_branch TEXT,
  base_commit TEXT NOT NULL,
  -- Everything the branch changes since base_commit, refreshed after each attempt.
  files TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files)),
  prepared_at TEXT,
  created_at TEXT NOT NULL,
  removed_at TEXT
) STRICT;
CREATE UNIQUE INDEX one_workspace_per_task ON workspaces (task_id) WHERE removed_at IS NULL;

CREATE TABLE executions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  workspace_id TEXT REFERENCES workspaces (id),
  attempt INTEGER NOT NULL,
  automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0, 1)),
  agent TEXT NOT NULL CHECK (agent IN ('claude', 'codex')),
  model_requested TEXT,
  effort_requested TEXT,
  model_used TEXT,
  timeout_minutes INTEGER NOT NULL CHECK (timeout_minutes > 0),
  instructions TEXT NOT NULL DEFAULT '',
  allow_unmerged INTEGER NOT NULL DEFAULT 0 CHECK (allow_unmerged IN (0, 1)),
  -- What the owner had approved when this attempt was requested.
  definition_checksum TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Queued' CHECK (status IN ('Queued', 'Starting', 'Running', 'Completed', 'Failed', 'Cancelled', 'Timed Out', 'Interrupted', 'Unknown')),
  error TEXT,
  stop_requested_at TEXT,
  cli_version TEXT,
  command TEXT CHECK (command IS NULL OR json_valid(command)),
  prompt TEXT,
  sources TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sources)),
  -- Identify the process after a restart: a bare PID may have been reused.
  pid INTEGER,
  process_started INTEGER,
  exit_code INTEGER,
  summary TEXT,
  refusals TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(refusals)),
  notices TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(notices)),
  usage TEXT CHECK (usage IS NULL OR json_valid(usage)),
  head_before TEXT,
  head_after TEXT,
  git_before TEXT CHECK (git_before IS NULL OR json_valid(git_before)),
  commits TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(commits)),
  -- Files changed by this attempt.
  files TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files)),
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  UNIQUE (task_id, attempt),
  CHECK ((pid IS NULL) = (process_started IS NULL)),
  CHECK ((status IN ('Queued', 'Starting', 'Running')) = (ended_at IS NULL))
) STRICT;
CREATE UNIQUE INDEX one_active_execution_per_task ON executions (task_id) WHERE ended_at IS NULL;
CREATE INDEX executions_by_project ON executions (project_id, created_at DESC);

-- The first outcome wins, and an attempt is never deleted.
CREATE TRIGGER executions_end_once BEFORE UPDATE OF status ON executions WHEN old.ended_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'this execution has ended'); END;
CREATE TRIGGER executions_no_delete BEFORE DELETE ON executions BEGIN SELECT RAISE(ABORT, 'executions are kept'); END;

CREATE TABLE execution_events (
  execution_id TEXT NOT NULL REFERENCES executions (id),
  seq INTEGER NOT NULL,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (execution_id, seq)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER events_no_update BEFORE UPDATE ON execution_events BEGIN SELECT RAISE(ABORT, 'execution logs are append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON execution_events BEGIN SELECT RAISE(ABORT, 'execution logs are append-only'); END;
