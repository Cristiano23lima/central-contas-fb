-- Optional inventory metadata. Existing TikTok profiles already have this value.
ALTER TABLE accounts ADD COLUMN registration_country TEXT;
UPDATE accounts
   SET registration_country = NULLIF(TRIM(json_extract(tt_data, '$.region')), '')
 WHERE platform = 'tiktok' AND json_valid(tt_data);
