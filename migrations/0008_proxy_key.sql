-- Perfis anteriores continuam legíveis até o Worker calcular a chave a partir da cifra.
ALTER TABLE accounts ADD COLUMN proxy_key TEXT;
CREATE UNIQUE INDEX accounts_proxy_key ON accounts(proxy_key) WHERE proxy_key IS NOT NULL;
CREATE INDEX accounts_proxy_pending ON accounts(id)
  WHERE proxy_key IS NULL AND (proxy_enc IS NOT NULL OR NULLIF(proxy,'') IS NOT NULL);
