-- What the owner asked Atlas to do with accepted work: into their branch, back out of it, or to GitHub.
CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  repository_path TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('merge', 'undo', 'pull')),
  -- The branch that moved: the owner's own, or the one sent to GitHub.
  branch TEXT NOT NULL,
  -- For a pull request: the remote, and the page to open.
  remote TEXT,
  url TEXT,
  -- Null when the branch is new on GitHub.
  from_commit TEXT,
  to_commit TEXT NOT NULL,
  -- Numbers of the tasks.
  tasks TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tasks)),
  -- Written before Git is asked: after a crash, Git says whether it was done.
  status TEXT NOT NULL DEFAULT 'Started' CHECK (status IN ('Started', 'Done', 'Failed')),
  error TEXT,
  -- For a pull request: the commit of the owner's branch where its work was first found, also squashed into one commit.
  landed TEXT CHECK (landed IS NULL OR kind = 'pull'),
  created_at TEXT NOT NULL,
  ended_at TEXT,
  CHECK ((status = 'Started') = (ended_at IS NULL)),
  CHECK ((kind = 'pull') = (remote IS NOT NULL)),
  CHECK (kind = 'pull' OR from_commit IS NOT NULL)
) STRICT;
CREATE INDEX integrations_by_project ON integrations (project_id, kind);
CREATE TRIGGER integrations_no_delete BEFORE DELETE ON integrations BEGIN SELECT RAISE(ABORT, 'integrations are kept'); END;
