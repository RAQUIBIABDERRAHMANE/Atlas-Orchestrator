-- Atlas may now write in the chat without a model: a message from it no longer needs a run.
CREATE TABLE messages_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'atlas')),
  content TEXT NOT NULL,
  run_id TEXT REFERENCES runs (id),
  suggested_document TEXT,
  created_at TEXT NOT NULL,
  CHECK (role = 'atlas' OR run_id IS NULL)
) STRICT;
INSERT INTO messages_new (id, conversation_id, role, content, run_id, suggested_document, created_at) SELECT id, conversation_id, role, content, run_id, suggested_document, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;
CREATE INDEX messages_by_conversation ON messages (conversation_id, id);
CREATE TRIGGER messages_no_update BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT, 'messages are immutable'); END;
CREATE TRIGGER messages_no_delete BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'messages are immutable'); END;
CREATE TRIGGER messages_index AFTER INSERT ON messages BEGIN INSERT INTO messages_fts (rowid, content) VALUES (new.id, new.content); END;

-- Atlas starts approved tasks by itself. Off for what exists already: nothing starts because of an update.
ALTER TABLE projects ADD COLUMN autopilot INTEGER NOT NULL DEFAULT 0 CHECK (autopilot IN (0, 1));

-- A command an agent wants to run. The agent waits until the owner answers.
CREATE TABLE command_requests (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  execution_id TEXT NOT NULL REFERENCES executions (id),
  -- As shown to the owner: what looks like a password is hidden.
  command TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '',
  warnings TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(warnings)),
  masked INTEGER NOT NULL DEFAULT 0 CHECK (masked IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'Waiting' CHECK (status IN ('Waiting', 'Allowed', 'Refused', 'Expired')),
  remembered INTEGER NOT NULL DEFAULT 0 CHECK (remembered IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  answered_at TEXT,
  CHECK ((status = 'Waiting') = (answered_at IS NULL))
) STRICT;
CREATE INDEX command_requests_by_project ON command_requests (project_id, status);
CREATE TRIGGER command_requests_answer_once BEFORE UPDATE ON command_requests WHEN old.status <> 'Waiting' BEGIN SELECT RAISE(ABORT, 'this request has its answer'); END;
CREATE TRIGGER command_requests_no_delete BEFORE DELETE ON command_requests BEGIN SELECT RAISE(ABORT, 'requests are kept'); END;

-- Exact commands the owner allows for good in one project.
CREATE TABLE allowed_commands (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  command TEXT NOT NULL,
  created_at TEXT NOT NULL,
  withdrawn_at TEXT
) STRICT;
CREATE UNIQUE INDEX one_allowance_per_command ON allowed_commands (project_id, command) WHERE withdrawn_at IS NULL;

-- Why Atlas started an attempt by itself: 'checks' means that a check had failed.
ALTER TABLE executions ADD COLUMN cause TEXT CHECK (cause IS NULL OR cause IN ('checks'));

-- Where the finished work of a project is combined, so that the next tasks continue from it. Never the owner's branch.
CREATE TABLE combined_branches (
  project_id TEXT PRIMARY KEY REFERENCES projects (id),
  repository_path TEXT NOT NULL,
  branch TEXT NOT NULL CHECK (branch GLOB 'atlas/*'),
  -- The owner's branch it follows; null when none was checked out.
  base_branch TEXT,
  -- What the branch must be when it can be rebuilt from the rows of combined_work.
  head TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE combined_work (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  commit_hash TEXT NOT NULL,
  -- Why it could not be combined; null when the work is in the branch.
  problem TEXT,
  created_at TEXT NOT NULL,
  removed_at TEXT,
  -- The owner refused it: nothing built on it may come back.
  refused INTEGER NOT NULL DEFAULT 0 CHECK (refused IN (0, 1))
) STRICT;
CREATE UNIQUE INDEX one_combined_work_per_task ON combined_work (task_id) WHERE removed_at IS NULL;

-- What Atlas understood of the project, confirmed or corrected as a whole.
CREATE TABLE recaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects (id),
  message_id INTEGER NOT NULL REFERENCES messages (id),
  content TEXT NOT NULL,
  -- Documents Atlas suggests for this project.
  documents TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(documents)),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'superseded')),
  created_at TEXT NOT NULL,
  decided_at TEXT
) STRICT;
CREATE UNIQUE INDEX one_open_recap ON recaps (project_id) WHERE status = 'proposed';

-- Documents asked for together: each one starts when the one before is written, so that it can build on it.
CREATE TABLE document_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects (id),
  types TEXT NOT NULL CHECK (json_valid(types)),
  instructions TEXT NOT NULL DEFAULT '',
  -- Runs with a higher rowid belong to this batch.
  after_run INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  ended_at TEXT
) STRICT;
CREATE UNIQUE INDEX one_open_batch ON document_batches (project_id) WHERE ended_at IS NULL;

-- Remarks on a passage of a document, kept until they are sent together.
CREATE TABLE document_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects (id),
  type TEXT NOT NULL,
  number INTEGER NOT NULL,
  quote TEXT NOT NULL,
  comment TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- The run that received it.
  run_id TEXT REFERENCES runs (id)
) STRICT;
CREATE INDEX comments_by_version ON document_comments (project_id, type, number);

-- Commands Atlas proposes to check the work with, together with a plan. They count only once the owner approves them.
CREATE TABLE proposed_checks (
  run_id TEXT PRIMARY KEY REFERENCES runs (id),
  project_id TEXT NOT NULL REFERENCES projects (id),
  setup_command TEXT,
  checks TEXT NOT NULL CHECK (json_valid(checks)),
  decided_at TEXT
) STRICT;

-- What Atlas already said in the chat about an event, so that a restart never says it twice.
CREATE TABLE chat_updates (
  event TEXT PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages (id),
  at TEXT NOT NULL
) STRICT;
