-- Deliverability: DNS check result per sending inbox, and why an inbox was paused.
ALTER TABLE senders ADD COLUMN dns_ok INTEGER;
ALTER TABLE senders ADD COLUMN dns_report TEXT;
ALTER TABLE senders ADD COLUMN dns_checked_at TEXT;
ALTER TABLE senders ADD COLUMN paused_reason TEXT;
-- Bounces and complaints, so inbox health is computed from facts, not guesses.
CREATE TABLE deliverability_events (
  id            TEXT PRIMARY KEY,
  sender_id     TEXT REFERENCES senders(id) ON DELETE CASCADE,
  message_id    TEXT REFERENCES messages(id) ON DELETE SET NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('hard_bounce','soft_bounce','complaint')),
  recipient     TEXT NOT NULL,
  detail        TEXT,
  occurred_at   TEXT NOT NULL
);
