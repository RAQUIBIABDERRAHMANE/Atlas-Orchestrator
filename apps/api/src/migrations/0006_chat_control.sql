-- Answers Atlas suggests with a question, so that the owner can pick one in the chat.
ALTER TABLE discovery_items ADD COLUMN options TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(options));

-- A plan run that rewrites an earlier proposal: what that one added is removed when the new one is ready, never before.
ALTER TABLE runs ADD COLUMN replaces_run_id TEXT REFERENCES runs (id);
