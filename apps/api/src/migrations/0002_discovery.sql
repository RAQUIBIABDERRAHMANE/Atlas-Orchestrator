CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX conversations_by_project ON conversations (project_id, updated_at DESC);

-- One call to a CLI made by Atlas itself (chat reply or document draft), not by a task.
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  kind TEXT NOT NULL CHECK (kind IN ('chat', 'document')),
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
CREATE UNIQUE INDEX one_active_run_per_conversation ON runs (conversation_id) WHERE kind = 'chat' AND status IN ('Queued', 'Running');
CREATE UNIQUE INDEX one_active_run_per_document ON runs (project_id, document_type) WHERE kind = 'document' AND status IN ('Queued', 'Running');

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  role TEXT NOT NULL CHECK (role IN ('owner', 'atlas')),
  content TEXT NOT NULL,
  run_id TEXT REFERENCES runs (id),
  suggested_document TEXT,
  created_at TEXT NOT NULL,
  CHECK ((role = 'atlas') = (run_id IS NOT NULL))
) STRICT;
CREATE INDEX messages_by_conversation ON messages (conversation_id, id);
CREATE TRIGGER messages_no_update BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT, 'messages are immutable'); END;
CREATE TRIGGER messages_no_delete BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'messages are immutable'); END;

CREATE VIRTUAL TABLE messages_fts USING fts5 (content, content = 'messages', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER messages_index AFTER INSERT ON messages BEGIN INSERT INTO messages_fts (rowid, content) VALUES (new.id, new.content); END;

-- What Atlas noticed in the conversation. Only the owner turns a proposal into a fact.
CREATE TABLE discovery_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects (id),
  message_id INTEGER NOT NULL REFERENCES messages (id),
  kind TEXT NOT NULL CHECK (kind IN ('decision', 'assumption', 'question')),
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'dismissed')),
  created_at TEXT NOT NULL,
  decided_at TEXT,
  CHECK ((status = 'proposed') = (decided_at IS NULL))
) STRICT;
CREATE INDEX items_by_project ON discovery_items (project_id, id);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (project_id, type)
) STRICT;

-- Every save is a new version, so nothing is ever overwritten.
CREATE TABLE document_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES documents (id),
  number INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Draft', 'In Review', 'Approved', 'Superseded')),
  content TEXT NOT NULL,
  checksum TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('owner', 'atlas')),
  run_id TEXT REFERENCES runs (id),
  change_summary TEXT NOT NULL,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  UNIQUE (document_id, number),
  CHECK ((source = 'atlas') = (run_id IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX one_approved_version ON document_versions (document_id) WHERE status = 'Approved';
CREATE UNIQUE INDEX one_open_version ON document_versions (document_id) WHERE status IN ('Draft', 'In Review');
CREATE TRIGGER versions_no_delete BEFORE DELETE ON document_versions BEGIN SELECT RAISE(ABORT, 'document versions are kept'); END;
CREATE TRIGGER versions_immutable BEFORE UPDATE OF id, document_id, number, content, checksum, source, run_id, change_summary, created_at ON document_versions
BEGIN SELECT RAISE(ABORT, 'document versions are immutable'); END;
CREATE TRIGGER versions_transitions BEFORE UPDATE ON document_versions
WHEN NOT (
  (old.status = 'Draft' AND new.status IN ('In Review', 'Superseded'))
  OR (old.status = 'In Review' AND new.status IN ('Draft', 'Approved', 'Superseded'))
  OR (old.status = 'Approved' AND new.status = 'Superseded' AND new.approved_at IS old.approved_at)
) BEGIN SELECT RAISE(ABORT, 'document status change not allowed'); END;
