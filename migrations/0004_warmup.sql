-- Planos de aquecimento (1 por conta, controla todo o ciclo)
CREATE TABLE warmup_plans (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id      INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'running', 'paused', 'done', 'failed', 'cancelled')),
  phase           TEXT NOT NULL DEFAULT 'warm_profile'
                  CHECK (phase IN ('warm_profile', 'create_page', 'warm_page', 'create_bm', 'done')),
  day_current     INTEGER NOT NULL DEFAULT 0,
  day_total       INTEGER NOT NULL DEFAULT 7,
  sessions_per_day INTEGER NOT NULL DEFAULT 2,
  session_min_ms  INTEGER NOT NULL DEFAULT 1800000,
  session_max_ms  INTEGER NOT NULL DEFAULT 2700000,
  interval_hours  INTEGER NOT NULL DEFAULT 4,
  page_name       TEXT,
  page_category   TEXT,
  bm_name         TEXT,
  sessions_today  INTEGER NOT NULL DEFAULT 0,
  current_step    TEXT,
  error           TEXT,
  next_session_at INTEGER,
  started_at      INTEGER,
  finished_at     INTEGER,
  created_by      TEXT NOT NULL,
  created_at      INTEGER NOT NULL
);

CREATE INDEX idx_warmup_status ON warmup_plans(status);
CREATE INDEX idx_warmup_account ON warmup_plans(account_id);
CREATE INDEX idx_warmup_next ON warmup_plans(next_session_at);

-- Log de cada sessão executada
CREATE TABLE warmup_sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id     INTEGER NOT NULL REFERENCES warmup_plans(id) ON DELETE CASCADE,
  account_id  INTEGER NOT NULL,
  day         INTEGER NOT NULL,
  phase       TEXT NOT NULL,
  duration_ms INTEGER,
  activities  TEXT,
  error       TEXT,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE INDEX idx_wsess_plan ON warmup_sessions(plan_id);

-- Campos extras na conta para página e BM
ALTER TABLE accounts ADD COLUMN page_name TEXT;
ALTER TABLE accounts ADD COLUMN page_category TEXT;
ALTER TABLE accounts ADD COLUMN bm_name TEXT;
