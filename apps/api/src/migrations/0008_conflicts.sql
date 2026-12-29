-- Attempts whose only job is to join a task's work with what contradicts it. They run in the task's own copy.
CREATE TABLE conflicts (
  execution_id TEXT PRIMARY KEY REFERENCES executions (id),
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  -- The owner settled it in the copy: no agent.
  by_owner INTEGER NOT NULL DEFAULT 0 CHECK (by_owner IN (0, 1)),
  -- The task's work and what it is joined with; null until the attempt really starts.
  ours TEXT,
  theirs TEXT,
  files TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files)),
  result TEXT CHECK (result IS NULL OR result IN ('solved', 'question', 'failed', 'stopped')),
  -- The agent's own words, when both sides cannot be kept.
  question TEXT,
  solution TEXT,
  -- Null while the copy may still hold an unfinished merge.
  settled_at TEXT
) STRICT;
CREATE INDEX conflicts_by_task ON conflicts (task_id);

-- Which files disagree and with whom; null when the work is apart for another reason, or is combined.
ALTER TABLE combined_work ADD COLUMN conflict TEXT CHECK (conflict IS NULL OR json_valid(conflict));
UPDATE combined_work SET conflict = '{"files":[],"others":[],"owner":false}' WHERE removed_at IS NULL AND problem LIKE 'Il contredit un autre travail%';
