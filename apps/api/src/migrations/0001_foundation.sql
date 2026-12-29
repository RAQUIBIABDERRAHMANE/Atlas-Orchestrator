CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('Idea', 'Discovery', 'Planning', 'Active', 'Paused', 'Completed', 'Archived')),
  status_before_archive TEXT,
  repository_path TEXT,
  protected_branches TEXT CHECK (protected_branches IS NULL OR json_valid(protected_branches)),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  CHECK ((status = 'Archived') = (archived_at IS NOT NULL)),
  CHECK ((status = 'Archived') = (status_before_archive IS NOT NULL))
) STRICT;

CREATE INDEX projects_by_update ON projects (updated_at DESC);

-- One row: the owner's global settings.
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  "values" TEXT NOT NULL CHECK (json_valid("values")),
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  object_label TEXT NOT NULL,
  project_id TEXT REFERENCES projects (id),
  "before" TEXT CHECK ("before" IS NULL OR json_valid("before")),
  "after" TEXT CHECK ("after" IS NULL OR json_valid("after"))
) STRICT;

CREATE INDEX audit_by_project ON audit_events (project_id, id DESC);

-- The audit trail is append-only, whatever the application code does.
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
