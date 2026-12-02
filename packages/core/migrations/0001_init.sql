-- huntgtm core schema. One SQLite file per workspace, so tenants never share a table.
-- Conventions: ids are TEXT (uuid), times are ISO 8601 UTC TEXT, money is integer minor units + currency.
-- Every row a person can edit carries `revision`; writes must pass the revision they read.

-- Companies. lifecycle is your assessment, never proof of payment.
CREATE TABLE accounts (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  domain        TEXT,
  linkedin_url  TEXT,
  country       TEXT,
  headcount     INTEGER,
  industry      TEXT,
  lifecycle     TEXT NOT NULL DEFAULT 'prospect'
                CHECK (lifecycle IN ('prospect','engaged','opportunity','customer','churned','lost')),
  success_plan  TEXT,
  next_review_on TEXT,
  owner         TEXT,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX accounts_domain ON accounts(domain) WHERE domain IS NOT NULL;

-- People at accounts. Email and LinkedIn URL are each unique when present.
CREATE TABLE people (
  id            TEXT PRIMARY KEY,
  account_id    TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  full_name     TEXT NOT NULL,
  title         TEXT,
  email         TEXT,
  email_status  TEXT CHECK (email_status IN ('verified','guessed','invalid','unknown')),
  linkedin_url  TEXT,
  x_handle      TEXT,
  phone         TEXT,
  location      TEXT,
  language      TEXT,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX people_email ON people(email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX people_linkedin ON people(linkedin_url) WHERE linkedin_url IS NOT NULL;

-- Source-dated facts about a person or account (employment, posts, follows). Never overwritten.
CREATE TABLE observations (
  id            TEXT PRIMARY KEY,
  person_id     TEXT REFERENCES people(id) ON DELETE CASCADE,
  account_id    TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  value         TEXT NOT NULL,
  source        TEXT NOT NULL,
  source_url    TEXT,
  observed_at   TEXT NOT NULL,
  CHECK (person_id IS NOT NULL OR account_id IS NOT NULL)
);

-- A reason to talk now. evidence_url + observed_at are required: no evidence, no signal.
CREATE TABLE signals (
  id            TEXT PRIMARY KEY,
  dedup_key     TEXT NOT NULL UNIQUE,
  type          TEXT NOT NULL,
  account_id    TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  person_id     TEXT REFERENCES people(id) ON DELETE CASCADE,
  summary       TEXT NOT NULL,
  evidence_url  TEXT NOT NULL,
  excerpt       TEXT,
  strength      REAL NOT NULL CHECK (strength BETWEEN 0 AND 1),
  payload       TEXT,
  observed_at   TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX signals_account ON signals(account_id, observed_at);

-- Play = targeting + signal source + default sequence.
CREATE TABLE plays (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  pack          TEXT,
  kind          TEXT NOT NULL,
  criteria      TEXT NOT NULL,
  sequence_id   TEXT REFERENCES sequences(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','archived')),
  autopilot     INTEGER NOT NULL DEFAULT 0,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Candidates a Play found, waiting for a fit decision.
CREATE TABLE candidates (
  id            TEXT PRIMARY KEY,
  play_id       TEXT NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
  person_id     TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  intent_score  INTEGER NOT NULL CHECK (intent_score BETWEEN 0 AND 100),
  intent_tier   TEXT NOT NULL CHECK (intent_tier IN ('hot','warm','watching')),
  score_breakdown TEXT NOT NULL,
  decision      TEXT CHECK (decision IN ('good_fit','not_a_fit')),
  decision_note TEXT,
  judged_at     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (play_id, person_id)
);

-- Sequence steps are a graph: each step names its next step and optional condition.
CREATE TABLE sequences (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','active','paused','archived')),
  steps         TEXT NOT NULL,
  approved_revision INTEGER,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Your sending accounts: inboxes and LinkedIn profiles, each with hours, cap, warm-up and health.
CREATE TABLE senders (
  id            TEXT PRIMARY KEY,
  channel       TEXT NOT NULL CHECK (channel IN ('email','linkedin','x','instagram')),
  label         TEXT NOT NULL,
  address       TEXT NOT NULL,
  provider      TEXT NOT NULL,
  timezone      TEXT NOT NULL,
  active_hours  TEXT NOT NULL DEFAULT '08:30-18:00',
  daily_limit   INTEGER NOT NULL,
  warmup_started_on TEXT,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','limited','disconnected')),
  health        REAL NOT NULL DEFAULT 1,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (channel, address)
);

-- A lead is one person enrolled in one sequence. stage is cumulative.
CREATE TABLE leads (
  id            TEXT PRIMARY KEY,
  person_id     TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  sequence_id   TEXT NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  play_id       TEXT REFERENCES plays(id) ON DELETE SET NULL,
  sender_id     TEXT REFERENCES senders(id) ON DELETE SET NULL,
  stage         TEXT NOT NULL DEFAULT 'queued'
                CHECK (stage IN ('queued','invited','accepted','messaged','followed_up','replied','meeting_booked','skipped','failed')),
  current_step  TEXT,
  next_action_at TEXT,
  frozen        INTEGER NOT NULL DEFAULT 0,
  variant       TEXT,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (person_id, sequence_id)
);
CREATE INDEX leads_due ON leads(next_action_at) WHERE frozen = 0;

-- Values a step waits for (e.g. video_url) before it can send.
CREATE TABLE lead_inputs (
  lead_id       TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  token         TEXT NOT NULL,
  value         TEXT NOT NULL,
  PRIMARY KEY (lead_id, token)
);

-- Every outbound draft and send. Nothing leaves without status = approved first.
CREATE TABLE messages (
  id            TEXT PRIMARY KEY,
  lead_id       TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  step_id       TEXT NOT NULL,
  channel       TEXT NOT NULL CHECK (channel IN ('email','linkedin','x','instagram')),
  kind          TEXT NOT NULL,
  subject       TEXT,
  body          TEXT NOT NULL,
  why_now       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','sent','failed','skipped')),
  provider_id   TEXT,
  approved_at   TEXT,
  sent_at       TEXT,
  error         TEXT,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX messages_status ON messages(status);

-- Inbound answers, classified, with a drafted response and your decision.
CREATE TABLE replies (
  id            TEXT PRIMARY KEY,
  lead_id       TEXT REFERENCES leads(id) ON DELETE SET NULL,
  person_id     TEXT REFERENCES people(id) ON DELETE SET NULL,
  channel       TEXT NOT NULL,
  provider_id   TEXT NOT NULL,
  body          TEXT NOT NULL,
  received_at   TEXT NOT NULL,
  class         TEXT CHECK (class IN ('meeting_intent','question','objection','relevant_later','referral','rejection','interview','out_of_office','other')),
  draft_answer  TEXT,
  decision      TEXT CHECK (decision IN ('send','invite','booking_link','snooze','start_sequence','meeting_booked','dismiss','opt_out')),
  decided_at    TEXT,
  UNIQUE (channel, provider_id)
);

-- Deals on an account. Amounts in minor units per currency, never summed across currencies.
CREATE TABLE opportunities (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  stage         TEXT NOT NULL,
  amount_minor  INTEGER,
  currency      TEXT,
  probability_override REAL,
  expected_close_on TEXT,
  next_step     TEXT,
  next_step_due_on TEXT,
  revision      INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Account timeline: note, meeting, reply, product_engagement, risk, milestone.
CREATE TABLE events (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('note','meeting','reply','product_engagement','risk','milestone')),
  title         TEXT NOT NULL,
  body          TEXT,
  source        TEXT NOT NULL,
  source_url    TEXT,
  occurred_at   TEXT NOT NULL
);

-- Next steps for an account or person.
CREATE TABLE tasks (
  id            TEXT PRIMARY KEY,
  account_id    TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  person_id     TEXT REFERENCES people(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  due_on        TEXT,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting','done','skipped')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Do-not-contact by email, linkedin, domain or company. Checked before every send and enrollment.
CREATE TABLE suppressions (
  kind          TEXT NOT NULL CHECK (kind IN ('email','linkedin','domain','company')),
  value         TEXT NOT NULL,
  reason        TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (kind, value)
);

-- Real money per action, replaces opaque credits.
CREATE TABLE cost_ledger (
  id            TEXT PRIMARY KEY,
  provider      TEXT NOT NULL,
  action        TEXT NOT NULL,
  units         REAL NOT NULL,
  cost_minor    INTEGER NOT NULL,
  currency      TEXT NOT NULL,
  ref           TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Write idempotency: same request_id with a different body is refused.
CREATE TABLE idempotency (
  request_id    TEXT PRIMARY KEY,
  body_hash     TEXT NOT NULL,
  result        TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Outbound webhook attempts, kept so failures can be inspected and replayed.
CREATE TABLE webhook_deliveries (
  id            TEXT PRIMARY KEY,
  endpoint      TEXT NOT NULL,
  event         TEXT NOT NULL,
  payload       TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_status   INTEGER,
  last_error    TEXT,
  delivered_at  TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
