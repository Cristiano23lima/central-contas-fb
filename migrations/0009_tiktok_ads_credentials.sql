-- Login do anunciante, independente do @ público, do token de API e da caixa de e-mail.
ALTER TABLE accounts ADD COLUMN tt_ads_login TEXT;
ALTER TABLE accounts ADD COLUMN tt_ads_pass_enc TEXT;

-- O SQLite exige recriar a tabela para ampliar o CHECK de field.
-- Preserve os eventos, inclusive seus IDs, e os índices originais.
CREATE TABLE access_log_next (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id  INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  action      TEXT NOT NULL CHECK (action IN ('copy', 'reveal')),
  field       TEXT NOT NULL CHECK (field IN ('fb_pass', 'mail_pass', 'tt_ads_pass')),
  actor       TEXT NOT NULL,
  at          INTEGER NOT NULL
);
INSERT INTO access_log_next (id, account_id, action, field, actor, at)
  SELECT id, account_id, action, field, actor, at FROM access_log;
DROP TABLE access_log;
ALTER TABLE access_log_next RENAME TO access_log;
CREATE INDEX idx_access_account ON access_log (account_id, at DESC);
CREATE INDEX idx_access_at ON access_log (at DESC);
