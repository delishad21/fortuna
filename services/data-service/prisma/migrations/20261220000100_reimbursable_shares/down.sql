-- Reverses 20261220000100_reimbursable_shares. Run by hand
-- (psql -v ON_ERROR_STOP=1 -1 -f down.sql), then remove the row for this
-- migration from _prisma_migrations and deploy the previous release. Each
-- reimbursable keeps its total and its first named person; the other people
-- and their amounts are lost.

DROP TRIGGER IF EXISTS "transactions_sync_reimbursable_shares_insert" ON "transactions";
DROP TRIGGER IF EXISTS "transactions_sync_reimbursable_shares_update" ON "transactions";
DROP FUNCTION IF EXISTS "transactions_sync_reimbursable_shares"();

UPDATE "transactions" AS "t"
SET "reimbursable_owed_by" = (
  SELECT "s"."name" FROM "reimbursable_shares" AS "s"
  WHERE "s"."transaction_id" = "t"."id" AND "s"."name" IS NOT NULL
  ORDER BY "s"."position", "s"."id" LIMIT 1
)
WHERE "t"."reimbursable" AND "t"."reimbursable_owed_by" IS NOT NULL;

DROP TABLE IF EXISTS "reimbursable_shares";
ALTER TABLE "transactions" ALTER COLUMN "reimbursable_owed_by" TYPE VARCHAR(80);
