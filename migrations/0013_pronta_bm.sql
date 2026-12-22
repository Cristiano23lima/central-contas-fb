-- Status novo: “Pronta para criar BM”, dado à conta quando o aquecimento termina.
-- A regra antiga da coluna recusa outros valores. Troque só a coluna: recriar a
-- tabela apagaria em cascata o histórico, os planos e as sessões das contas.
DROP INDEX idx_accounts_status;
DROP INDEX accounts_platform;
ALTER TABLE accounts RENAME COLUMN status TO previous_status;
ALTER TABLE accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'config'
  CHECK (status IN ('config', 'aquecendo', 'pronta_bm', 'pronta', 'anunciando', 'bloqueada', 'inativa'));
UPDATE accounts SET status = previous_status;
ALTER TABLE accounts DROP COLUMN previous_status;
CREATE INDEX idx_accounts_status ON accounts (status);
CREATE INDEX accounts_platform ON accounts (platform, status);

-- Último "perfil:status" que o agente gravou no AdsPower, e a falha mais recente.
ALTER TABLE accounts ADD COLUMN adspower_synced TEXT;
ALTER TABLE accounts ADD COLUMN adspower_error TEXT;

-- O operador cria o BM. Os planos parados nessa etapa terminam só navegando.
UPDATE warmup_plans SET phase = 'warm_profile'
  WHERE phase = 'create_bm' AND status IN ('pending', 'running', 'paused', 'failed');
