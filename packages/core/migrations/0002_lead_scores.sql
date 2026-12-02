-- The intent score a lead had when it was queued, so the review queue can show why.
ALTER TABLE leads ADD COLUMN intent_score INTEGER;
ALTER TABLE leads ADD COLUMN intent_tier TEXT CHECK (intent_tier IN ('hot','warm','watching'));
ALTER TABLE leads ADD COLUMN score_reasons TEXT;
-- Which writer produced a message (llm or template) and the rule problems left on it, if any.
ALTER TABLE messages ADD COLUMN writer TEXT;
ALTER TABLE messages ADD COLUMN lint_issues TEXT;
ALTER TABLE messages ADD COLUMN skip_reason TEXT;
