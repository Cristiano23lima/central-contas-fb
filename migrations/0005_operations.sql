-- Existing profiles, browser sessions and Meta credentials stay on Facebook.
ALTER TABLE accounts ADD COLUMN platform TEXT NOT NULL DEFAULT 'facebook' CHECK(platform IN ('facebook','tiktok'));
ALTER TABLE accounts ADD COLUMN tt_data TEXT;
ALTER TABLE accounts ADD COLUMN tt_token_enc TEXT;
ALTER TABLE accounts ADD COLUMN tt_version TEXT;
CREATE INDEX accounts_platform ON accounts(platform, status);
CREATE UNIQUE INDEX tt_identity ON accounts(json_extract(tt_data,'$.handle') COLLATE NOCASE)
  WHERE platform='tiktok';

CREATE TABLE offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  facebook INTEGER REFERENCES accounts(id),
  tiktok INTEGER REFERENCES accounts(id),
  details TEXT NOT NULL,
  version TEXT NOT NULL UNIQUE
);
CREATE TABLE incidents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id INTEGER NOT NULL REFERENCES offers(id),
  channel TEXT NOT NULL CHECK(channel IN ('tiktok','facebook','shared')),
  kind TEXT NOT NULL,
  description TEXT NOT NULL,
  owner TEXT NOT NULL,
  ticket TEXT, deadline TEXT,
  opened_at INTEGER NOT NULL, acknowledged_at INTEGER, resolved_at INTEGER,
  version TEXT NOT NULL UNIQUE
);
CREATE UNIQUE INDEX one_open_incident ON incidents(offer_id, channel, kind) WHERE resolved_at IS NULL;
CREATE TABLE ops_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT NOT NULL CHECK(subject IN ('offer','tiktok')),
  ref INTEGER NOT NULL,
  actor TEXT NOT NULL,
  message TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX ops_timeline ON ops_events(subject,ref,id DESC);
-- Last observed signal for transitions, independent from operator-entered incidents.
CREATE TABLE ops_signals (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL
);
