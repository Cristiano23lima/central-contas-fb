-- Contas do Facebook usadas nos anúncios
CREATE TABLE accounts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  code            TEXT UNIQUE,                 -- ex.: FB-042 (gerado se não informado)
  name            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'config'
                  CHECK (status IN ('config', 'aquecendo', 'pronta', 'anunciando', 'bloqueada', 'inativa')),

  -- Acesso. As senhas ficam criptografadas (AES-256-GCM) com a chave ENCRYPTION_KEY.
  fb_email        TEXT,
  fb_pass_enc     TEXT,
  mail_provider   TEXT,
  mail_address    TEXT,
  mail_pass_enc   TEXT,
  phone           TEXT,
  twofa           INTEGER NOT NULL DEFAULT 0,

  -- Fornecedor
  supplier_url    TEXT,
  supplier        TEXT,                        -- domínio extraído do link, usado na análise
  price_cents     INTEGER,

  -- Operação
  bm              TEXT,
  proxy           TEXT,
  browser_profile TEXT,
  owner           TEXT,
  page            TEXT,
  ad_accounts     INTEGER NOT NULL DEFAULT 0,
  spend_limit     TEXT,
  notes           TEXT,

  warm_start      INTEGER,                     -- epoch ms do início do aquecimento
  last_check      INTEGER,                     -- epoch ms da última verificação
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX idx_accounts_status   ON accounts (status);
CREATE INDEX idx_accounts_supplier ON accounts (supplier);

-- Cada mudança de status, com quem fez e por quê
CREATE TABLE status_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  reason      TEXT,
  actor       TEXT NOT NULL,
  at          INTEGER NOT NULL
);

CREATE INDEX idx_history_account ON status_history (account_id, at DESC);
CREATE INDEX idx_history_at      ON status_history (at DESC);

-- Cada vez que alguém mostra ou copia uma senha
CREATE TABLE access_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  action      TEXT NOT NULL CHECK (action IN ('copy', 'reveal')),
  field       TEXT NOT NULL CHECK (field IN ('fb_pass', 'mail_pass')),
  actor       TEXT NOT NULL,
  at          INTEGER NOT NULL
);

CREATE INDEX idx_access_account ON access_log (account_id, at DESC);
CREATE INDEX idx_access_at      ON access_log (at DESC);
