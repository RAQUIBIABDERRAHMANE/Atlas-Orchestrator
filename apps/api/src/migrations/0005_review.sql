-- Commands that check a project's work (tests, types, build). Written by the owner only.
ALTER TABLE projects ADD COLUMN checks TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(checks));

-- One run of one command, tied to the exact commit it checked.
CREATE TABLE check_runs (
  id TEXT PRIMARY KEY,
  -- Checks started together run one after the other.
  batch TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  workspace_id TEXT NOT NULL REFERENCES workspaces (id),
  commit_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  command TEXT NOT NULL,
  isolated INTEGER NOT NULL CHECK (isolated IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'Queued' CHECK (status IN ('Queued', 'Running', 'Passed', 'Failed', 'Timed Out', 'Cancelled', 'Interrupted', 'Not Run')),
  stop_requested_at TEXT,
  pid INTEGER,
  process_started INTEGER,
  exit_code INTEGER,
  output TEXT NOT NULL DEFAULT '',
  error TEXT,
  -- What the command changed in the working copy.
  notices TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(notices)),
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  CHECK ((pid IS NULL) = (process_started IS NULL)),
  CHECK ((status IN ('Queued', 'Running')) = (ended_at IS NULL)),
  -- A success is a program that ran and ended with 0, nothing else.
  CHECK (status <> 'Passed' OR (exit_code = 0 AND pid IS NOT NULL))
) STRICT;
CREATE INDEX check_runs_by_task ON check_runs (task_id, commit_hash);
CREATE TRIGGER check_runs_end_once BEFORE UPDATE ON check_runs WHEN old.ended_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'this check has ended'); END;
CREATE TRIGGER check_runs_no_delete BEFORE DELETE ON check_runs BEGIN SELECT RAISE(ABORT, 'checks are kept'); END;

-- The owner's decisions on the work of an agent.
CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  execution_id TEXT NOT NULL REFERENCES executions (id),
  number INTEGER NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('Approved', 'Changes Requested', 'Rejected')),
  branch TEXT,
  base_commit TEXT,
  -- What was on the owner's screen. Null when the attempt left no commit to read.
  commit_hash TEXT,
  definition_checksum TEXT NOT NULL,
  criteria TEXT NOT NULL CHECK (json_valid(criteria)),
  feedback TEXT NOT NULL DEFAULT '',
  -- What was missing when the owner approved anyway.
  exceptions TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(exceptions)),
  override_reason TEXT,
  check_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(check_ids)),
  created_at TEXT NOT NULL,
  UNIQUE (task_id, number),
  CHECK (result = 'Approved' OR feedback <> ''),
  CHECK (result <> 'Approved' OR json_array_length(exceptions) = 0 OR coalesce(override_reason, '') <> '')
) STRICT;
CREATE TRIGGER reviews_no_update BEFORE UPDATE ON reviews BEGIN SELECT RAISE(ABORT, 'reviews are append-only'); END;
CREATE TRIGGER reviews_no_delete BEFORE DELETE ON reviews BEGIN SELECT RAISE(ABORT, 'reviews are append-only'); END;
