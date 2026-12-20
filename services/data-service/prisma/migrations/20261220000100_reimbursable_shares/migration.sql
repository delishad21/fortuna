-- A reimbursable expense owed back by several people, each with their own
-- amount: reimbursable_shares holds one row per person (name null when no one
-- is named). Every reimbursable has at least one share.
--
-- The transaction keeps its fields, so totals, analytics and older clients
-- work as before: reimbursable_amount is the shares' sum and
-- reimbursable_owed_by their names joined with ", " in order ("Alice, Bob";
-- null when none is named). It becomes TEXT, since several names can pass 80
-- characters; one name stays at most 80.
--
-- The app writes the shares first and then the transaction's sum and names,
-- so the trigger below finds them in step and leaves them. A write that only
-- knows the transaction's fields (an older client, a split part, a committed
-- staged row, the amount out changing, the flag cleared) is brought into the
-- shares by the trigger:
--   * not reimbursable: the shares go;
--   * no shares yet: one share with the transaction's name and amount;
--   * one share, or the names changed: one share with the transaction's name
--     and amount (an older client sees one person and saved one person);
--   * the same names with a new total (the amount out changed and the trigger
--     before it followed or capped what is owed): each keeps their
--     proportion, the last taking the rounding.
--
-- Backfill: each existing reimbursable becomes one share with its owed-by and
-- amount. Reversible: down.sql next to this file.

ALTER TABLE "transactions" ALTER COLUMN "reimbursable_owed_by" TYPE TEXT;

CREATE TABLE "reimbursable_shares" (
  "id" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
  "user_id" TEXT NOT NULL,
  "transaction_id" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "name" VARCHAR(80),
  "amount" DECIMAL(12,2) NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "reimbursable_shares_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reimbursable_shares_amount_check" CHECK ("amount" >= 0)
);
CREATE INDEX "reimbursable_shares_transaction_id_position_idx" ON "reimbursable_shares"("transaction_id", "position");
CREATE INDEX "reimbursable_shares_user_id_idx" ON "reimbursable_shares"("user_id");
ALTER TABLE "reimbursable_shares"
  ADD CONSTRAINT "reimbursable_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reimbursable_shares"
  ADD CONSTRAINT "reimbursable_shares_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- backfill:start
INSERT INTO "reimbursable_shares" ("id", "user_id", "transaction_id", "position", "name", "amount", "created_at", "updated_at")
SELECT gen_random_uuid()::text, "user_id", "id", 0, left("reimbursable_owed_by", 80),
  COALESCE("reimbursable_amount", "amount_out", 0), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "transactions"
WHERE "reimbursable"
  AND NOT EXISTS (SELECT 1 FROM "reimbursable_shares" AS "s" WHERE "s"."transaction_id" = "transactions"."id");
-- backfill:end

CREATE OR REPLACE FUNCTION "transactions_sync_reimbursable_shares"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  share_count INTEGER;
  share_sum DECIMAL(12,2);
  share_names TEXT;
  first_id TEXT;
  target DECIMAL(12,2) := COALESCE(NEW."reimbursable_amount", 0);
  running DECIMAL(12,2) := 0;
  part DECIMAL(12,2);
  seen INTEGER := 0;
  share RECORD;
BEGIN
  IF NOT NEW."reimbursable" THEN
    DELETE FROM "reimbursable_shares" WHERE "transaction_id" = NEW."id";
    RETURN NULL;
  END IF;
  SELECT count(*), COALESCE(sum("amount"), 0), string_agg("name", ', ' ORDER BY "position", "id")
    INTO share_count, share_sum, share_names
    FROM "reimbursable_shares" WHERE "transaction_id" = NEW."id";
  IF share_count = 0 THEN
    INSERT INTO "reimbursable_shares" ("user_id", "transaction_id", "position", "name", "amount")
    VALUES (NEW."user_id", NEW."id", 0, left(NULLIF(btrim(NEW."reimbursable_owed_by"), ''), 80), target);
    RETURN NULL;
  END IF;
  IF share_sum = target AND share_names IS NOT DISTINCT FROM NEW."reimbursable_owed_by" THEN
    RETURN NULL;
  END IF;
  IF share_count = 1 OR share_names IS DISTINCT FROM NEW."reimbursable_owed_by" THEN
    SELECT "id" INTO first_id FROM "reimbursable_shares" WHERE "transaction_id" = NEW."id" ORDER BY "position", "id" LIMIT 1;
    DELETE FROM "reimbursable_shares" WHERE "transaction_id" = NEW."id" AND "id" <> first_id;
    UPDATE "reimbursable_shares"
      SET "name" = left(NULLIF(btrim(NEW."reimbursable_owed_by"), ''), 80), "amount" = target, "position" = 0, "updated_at" = CURRENT_TIMESTAMP
      WHERE "id" = first_id;
    RETURN NULL;
  END IF;
  FOR share IN SELECT "id", "amount" FROM "reimbursable_shares" WHERE "transaction_id" = NEW."id" ORDER BY "position", "id" LOOP
    seen := seen + 1;
    IF seen = share_count THEN
      part := GREATEST(target - running, 0);
    ELSIF share_sum > 0 THEN
      part := round(share."amount" * target / share_sum, 2);
    ELSE
      part := 0;
    END IF;
    running := running + part;
    UPDATE "reimbursable_shares" SET "amount" = part, "updated_at" = CURRENT_TIMESTAMP WHERE "id" = share."id";
  END LOOP;
  RETURN NULL;
END $$;

CREATE TRIGGER "transactions_sync_reimbursable_shares_insert"
  AFTER INSERT ON "transactions"
  FOR EACH ROW WHEN (NEW."reimbursable")
  EXECUTE FUNCTION "transactions_sync_reimbursable_shares"();
CREATE TRIGGER "transactions_sync_reimbursable_shares_update"
  AFTER UPDATE ON "transactions"
  FOR EACH ROW WHEN (
    OLD."reimbursable" IS DISTINCT FROM NEW."reimbursable"
    OR OLD."reimbursable_amount" IS DISTINCT FROM NEW."reimbursable_amount"
    OR OLD."reimbursable_owed_by" IS DISTINCT FROM NEW."reimbursable_owed_by"
  )
  EXECUTE FUNCTION "transactions_sync_reimbursable_shares"();
