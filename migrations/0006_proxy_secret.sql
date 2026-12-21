-- Existing proxy strings are read by the Worker until migrated by a scheduled pass.
ALTER TABLE accounts ADD COLUMN proxy_enc TEXT;
