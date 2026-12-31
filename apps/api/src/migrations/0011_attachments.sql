-- Files the owner shows to Atlas and to the agents. They live in the data, so every copy of the data has them.
CREATE TABLE attachment_contents (
  -- SHA-256: the same file, sent twice, is kept once.
  checksum TEXT PRIMARY KEY,
  content BLOB NOT NULL
) STRICT;
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  checksum TEXT NOT NULL REFERENCES attachment_contents (checksum),
  name TEXT NOT NULL,
  -- Read in the content itself, never from the name.
  type TEXT NOT NULL CHECK (type IN ('image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain')),
  size INTEGER NOT NULL,
  -- A text that seems to hold a password or a key.
  secret INTEGER NOT NULL DEFAULT 0 CHECK (secret IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX attachments_by_content ON attachments (checksum);
CREATE TABLE message_attachments (
  message_id INTEGER NOT NULL REFERENCES messages (id),
  attachment_id TEXT NOT NULL REFERENCES attachments (id),
  position INTEGER NOT NULL,
  PRIMARY KEY (message_id, attachment_id)
) STRICT;
CREATE INDEX message_attachments_by_file ON message_attachments (attachment_id);
CREATE TRIGGER message_attachments_no_update BEFORE UPDATE ON message_attachments BEGIN SELECT RAISE(ABORT, 'messages are immutable'); END;
CREATE TRIGGER message_attachments_no_delete BEFORE DELETE ON message_attachments BEGIN SELECT RAISE(ABORT, 'messages are immutable'); END;
CREATE TABLE task_attachments (
  task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
  attachment_id TEXT NOT NULL REFERENCES attachments (id),
  position INTEGER NOT NULL,
  PRIMARY KEY (task_id, attachment_id)
) STRICT;
CREATE INDEX task_attachments_by_file ON task_attachments (attachment_id);
