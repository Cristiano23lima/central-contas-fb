-- Hora da última etapa informada pelo agente. Permite liberar sessões que
-- ficaram presas quando o agente caiu antes de enviar o relatório.
ALTER TABLE warmup_plans ADD COLUMN step_at INTEGER;
-- Sessões abertas agora contam a partir da migração, nunca como antigas.
UPDATE warmup_plans SET step_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE current_step IS NOT NULL;
-- Planos encerrados não têm sessão a acompanhar. A etapa antiga bloquearia
-- a conta para um plano novo.
UPDATE warmup_plans SET current_step = NULL WHERE status IN ('cancelled','done','failed') AND current_step IS NOT NULL;
