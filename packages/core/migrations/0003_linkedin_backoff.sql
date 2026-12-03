-- LinkedIn back-off: when LinkedIn refuses invites for a limit, stop until limited_until,
-- then send one test invite. backoff_step counts consecutive limits (24h, 48h, 72h).
ALTER TABLE senders ADD COLUMN limited_until TEXT;
ALTER TABLE senders ADD COLUMN backoff_step INTEGER NOT NULL DEFAULT 0;
-- LinkedIn's own id for a person, resolved once from their profile URL.
ALTER TABLE people ADD COLUMN linkedin_provider_id TEXT;
