-- Integrações: monitoramento das contas de anúncio pela API da Meta e alertas no Telegram.

-- Configurações simples (chave/valor). Tokens ficam criptografados.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_by TEXT,
  updated_at INTEGER
);

-- Um token da Meta por Business Manager.
CREATE TABLE meta_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  token_enc TEXT NOT NULL,
  meta_user_id TEXT,
  meta_user_name TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  last_sync_at INTEGER,
  last_ok_at INTEGER,
  last_error TEXT,
  error_alerted INTEGER NOT NULL DEFAULT 0,
  ad_count INTEGER NOT NULL DEFAULT 0
);

-- Contas de anúncio vistas pelos tokens. Valores em centavos (menor unidade da moeda).
CREATE TABLE ad_accounts (
  id TEXT PRIMARY KEY,
  connection_id INTEGER REFERENCES meta_connections(id) ON DELETE SET NULL,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  name TEXT,
  business_name TEXT,
  currency TEXT,
  account_status INTEGER,
  disable_reason INTEGER,
  amount_spent INTEGER,
  spend_cap INTEGER,
  balance INTEGER,
  spend_today INTEGER,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  status_changed_at INTEGER,
  missing INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_ad_accounts_account ON ad_accounts(account_id);
CREATE INDEX idx_ad_accounts_conn ON ad_accounts(connection_id);

-- Alertas gerados (enviados ou não).
CREATE TABLE alert_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  ad_account_id TEXT,
  message TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX idx_alert_log_at ON alert_log(at DESC);

-- Mudanças de configuração (quem conectou ou removeu tokens etc.), para a auditoria.
CREATE TABLE config_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  detail TEXT,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_config_log_at ON config_log(at DESC);
