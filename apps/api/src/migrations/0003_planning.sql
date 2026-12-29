-- Runs may now also propose a plan. SQLite cannot change a CHECK, so the table is rebuilt (foreign keys are off during migrations).
CREATE TABLE runs_new (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  kind TEXT NOT NULL CHECK (kind IN ('chat', 'document', 'plan')),
  conversation_id TEXT REFERENCES conversations (id),
  message_id INTEGER REFERENCES messages (id),
  document_type TEXT,
  base_version INTEGER,
  instructions TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('Queued', 'Running', 'Completed', 'Failed', 'Cancelled', 'Timed Out', 'Interrupted', 'Unknown')),
  error TEXT,
  model_requested TEXT NOT NULL,
  effort_requested TEXT NOT NULL,
  model_used TEXT,
  sources TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sources)),
  notices TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(notices)),
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  CHECK ((kind = 'chat') = (conversation_id IS NOT NULL AND message_id IS NOT NULL)),
  CHECK ((kind = 'document') = (document_type IS NOT NULL AND base_version IS NOT NULL))
) STRICT;
INSERT INTO runs_new (rowid, id, project_id, kind, conversation_id, message_id, document_type, base_version, instructions, status, error, model_requested, effort_requested, model_used, sources, notices, created_at, started_at, ended_at)
  SELECT rowid, id, project_id, kind, conversation_id, message_id, document_type, base_version, instructions, status, error, model_requested, effort_requested, model_used, sources, notices, created_at, started_at, ended_at FROM runs;
DROP TABLE runs;
ALTER TABLE runs_new RENAME TO runs;
CREATE UNIQUE INDEX one_active_run_per_conversation ON runs (conversation_id) WHERE kind = 'chat' AND status IN ('Queued', 'Running');
CREATE UNIQUE INDEX one_active_run_per_document ON runs (project_id, document_type) WHERE kind = 'document' AND status IN ('Queued', 'Running');
CREATE UNIQUE INDEX one_active_plan_run ON runs (project_id) WHERE kind = 'plan' AND status IN ('Queued', 'Running');

-- Never reused, so "T-12" always means the same task in the audit log.
ALTER TABLE projects ADD COLUMN next_task_number INTEGER NOT NULL DEFAULT 1;

CREATE TABLE milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  target_date TEXT CHECK (target_date IS NULL OR target_date IS date(target_date)),
  position INTEGER NOT NULL,
  run_id TEXT REFERENCES runs (id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX milestones_by_project ON milestones (project_id, position);

CREATE TABLE epics (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  title TEXT NOT NULL,
  objective TEXT NOT NULL,
  position INTEGER NOT NULL,
  run_id TEXT REFERENCES runs (id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX epics_by_project ON epics (project_id, position);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  number INTEGER NOT NULL,
  epic_id TEXT REFERENCES epics (id),
  milestone_id TEXT REFERENCES milestones (id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  acceptance_criteria TEXT NOT NULL CHECK (json_valid(acceptance_criteria)),
  priority TEXT NOT NULL CHECK (priority IN ('P0', 'P1', 'P2')),
  agent TEXT CHECK (agent IN ('claude', 'codex', 'antigravity', 'owner')),
  agent_reason TEXT,
  size TEXT CHECK (size IN ('S', 'M', 'L')),
  risk TEXT CHECK (risk IN ('low', 'medium', 'high')),
  labels TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(labels)),
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'Backlog' CHECK (status IN ('Backlog', 'Todo', 'Ready', 'In Progress', 'Blocked', 'In Review', 'Testing', 'Done', 'Cancelled')),
  blocked_from TEXT,
  blocked_reason TEXT,
  unblock_condition TEXT,
  -- SHA-256 of the definition the owner approved; null means not approved.
  approved_checksum TEXT,
  approved_at TEXT,
  run_id TEXT REFERENCES runs (id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, number),
  CHECK ((approved_checksum IS NULL) = (approved_at IS NULL)),
  CHECK (approved_checksum IS NOT NULL OR status IN ('Backlog', 'Cancelled')),
  CHECK ((status = 'Blocked') = (blocked_from IS NOT NULL AND blocked_reason IS NOT NULL))
) STRICT;
CREATE INDEX tasks_by_project ON tasks (project_id, position);

CREATE TRIGGER tasks_transitions BEFORE UPDATE OF status ON tasks
WHEN old.status <> new.status AND NOT (
  (old.status = 'Backlog' AND new.status IN ('Todo', 'Cancelled'))
  OR (old.status = 'Todo' AND new.status IN ('Backlog', 'Ready', 'Cancelled'))
  OR (old.status = 'Ready' AND new.status IN ('Backlog', 'Todo', 'In Progress', 'Blocked', 'Cancelled'))
  OR (old.status = 'In Progress' AND new.status IN ('Todo', 'In Review', 'Testing', 'Blocked', 'Cancelled'))
  OR (old.status = 'In Review' AND new.status IN ('In Progress', 'Testing', 'Done', 'Blocked', 'Cancelled'))
  OR (old.status = 'Testing' AND new.status IN ('In Progress', 'In Review', 'Done', 'Blocked', 'Cancelled'))
  OR (old.status = 'Blocked' AND new.status = 'Cancelled')
  OR (old.status = 'Blocked' AND new.status = CASE old.blocked_from WHEN 'Ready' THEN 'Todo' ELSE old.blocked_from END)
  OR (old.status = 'Done' AND new.status = 'In Progress')
  OR (old.status = 'Cancelled' AND new.status = 'Backlog')
) BEGIN SELECT RAISE(ABORT, 'task status change not allowed'); END;

CREATE TABLE task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  depends_on_id TEXT NOT NULL REFERENCES tasks (id),
  PRIMARY KEY (task_id, depends_on_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX dependents ON task_dependencies (depends_on_id);
CREATE TRIGGER dependencies_valid BEFORE INSERT ON task_dependencies BEGIN
  SELECT RAISE(ABORT, 'dependency crosses projects')
    WHERE (SELECT project_id FROM tasks WHERE id = new.task_id) IS NOT (SELECT project_id FROM tasks WHERE id = new.depends_on_id);
  SELECT RAISE(ABORT, 'dependency cycle') WHERE new.task_id IN (
    WITH RECURSIVE needed (id) AS (
      SELECT new.depends_on_id
      UNION
      SELECT d.depends_on_id FROM task_dependencies d JOIN needed n ON d.task_id = n.id
    )
    SELECT id FROM needed
  );
END;
CREATE TRIGGER dependencies_no_update BEFORE UPDATE ON task_dependencies BEGIN SELECT RAISE(ABORT, 'replace a dependency instead of updating it'); END;

CREATE TABLE task_transitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks (id),
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT,
  evidence TEXT,
  overridden INTEGER NOT NULL DEFAULT 0 CHECK (overridden IN (0, 1)),
  at TEXT NOT NULL,
  -- Done needs evidence, or an explicit override with its reason (FR-TASK-004).
  CHECK (to_status <> 'Done' OR (overridden = 0 AND evidence IS NOT NULL) OR (overridden = 1 AND reason IS NOT NULL))
) STRICT;
CREATE INDEX transitions_by_task ON task_transitions (task_id, id);
CREATE TRIGGER transitions_no_update BEFORE UPDATE ON task_transitions BEGIN SELECT RAISE(ABORT, 'task history is append-only'); END;
CREATE TRIGGER transitions_no_delete BEFORE DELETE ON task_transitions BEGIN SELECT RAISE(ABORT, 'task history is append-only'); END;
