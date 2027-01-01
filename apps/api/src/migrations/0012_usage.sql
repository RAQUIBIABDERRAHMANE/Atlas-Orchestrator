-- What Claude Code declares for Atlas's own calls: the chat, the documents and the plans.
-- Nothing is known for the calls made before.
ALTER TABLE runs ADD COLUMN usage TEXT CHECK (usage IS NULL OR json_valid(usage));
