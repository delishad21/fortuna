-- Reverses 20261217000100_split_parents. Run by hand (psql -v ON_ERROR_STOP=1
-- -1 -f down.sql), then remove the row for this migration from
-- _prisma_migrations and deploy the previous release. Split parents become
-- visible again beside their parts, so undo the splits first.
ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "transactions_split_parent_id_fkey";
DROP INDEX IF EXISTS "transactions_split_parent_id_idx";
ALTER TABLE "transactions" DROP COLUMN IF EXISTS "split_parent_id";
ALTER TABLE "transactions" DROP COLUMN IF EXISTS "split_at";
