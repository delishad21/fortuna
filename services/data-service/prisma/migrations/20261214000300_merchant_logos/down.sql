-- Reverts 20261214000300_merchant_logos. Images attached automatically stay
-- attached; only the record of where they came from is dropped.
DROP TABLE IF EXISTS "merchant_logos";
DROP INDEX IF EXISTS "transactions_user_id_logo_merchant_key_idx";
ALTER TABLE "transactions"
  DROP COLUMN IF EXISTS "image_source",
  DROP COLUMN IF EXISTS "logo_merchant_key",
  DROP COLUMN IF EXISTS "logo_checked_at";
