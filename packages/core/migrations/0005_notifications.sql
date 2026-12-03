-- When a draft was pushed to a chat for approval, so it is pushed once.
ALTER TABLE messages ADD COLUMN notified_at TEXT;
-- Small key-value store for cursors (e.g. the Telegram update offset).
CREATE TABLE kv (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL,
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
