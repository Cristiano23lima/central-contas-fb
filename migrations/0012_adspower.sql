-- Perfil do AdsPower. Quando informado, o agente de aquecimento abre este
-- perfil no lugar do Dolphin. O ID do Dolphin continua guardado para consulta.
ALTER TABLE accounts ADD COLUMN adspower_profile_id TEXT;
-- Um perfil do AdsPower pertence a uma única conta.
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_adspower_profile
  ON accounts(adspower_profile_id) WHERE adspower_profile_id IS NOT NULL;
