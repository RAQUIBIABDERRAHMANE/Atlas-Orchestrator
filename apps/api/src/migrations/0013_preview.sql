-- How to show the website of a project before accepting a task. Null: Atlas looks by itself.
ALTER TABLE projects ADD COLUMN preview TEXT CHECK (preview IS NULL OR json_valid(preview));
-- A build made to look at the website is not a check: it proves nothing about the work.
ALTER TABLE check_runs ADD COLUMN preview INTEGER NOT NULL DEFAULT 0 CHECK (preview IN (0, 1));
