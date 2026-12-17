-- Reverses 20261217000300_user_timezone. Run by hand
-- (psql -v ON_ERROR_STOP=1 -1 -f down.sql), then remove the row for this
-- migration from _prisma_migrations and deploy the previous release. The
-- chosen zones are lost; everything goes back to Singapore.

ALTER TABLE "user_settings" DROP COLUMN IF EXISTS "use_device_timezone";
ALTER TABLE "user_settings" DROP COLUMN IF EXISTS "timezone";
