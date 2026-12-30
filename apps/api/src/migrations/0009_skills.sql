-- Ways of working that the owner installed for the coding agents. Kept here whole, so that a copy of the data holds them too.
CREATE TABLE skills (
  id TEXT PRIMARY KEY,
  -- The name of its folder in a working copy.
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('pc', 'github', 'own')),
  -- The folder or the address it comes from; null when the owner wrote it.
  origin TEXT,
  checksum TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE skill_files (
  skill_id TEXT NOT NULL REFERENCES skills (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  content BLOB NOT NULL,
  PRIMARY KEY (skill_id, path)
) STRICT;
