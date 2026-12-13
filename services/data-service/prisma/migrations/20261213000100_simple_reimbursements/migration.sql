-- Simpler reimbursements. An expense is Reimbursable (with what is owed, the
-- whole amount unless less, and a free-text note such as who owes it); money in
-- is a Reimbursement (linkage type). Links between them stay optional. Either
-- side can be marked resolved, which takes it off the Reimbursements tab
-- whatever its amounts. This replaces the people list, shares and the
-- leftover category of a reimbursement.
--
-- Reversible: down.sql (next to this file) restores the people, shares, notes
-- and leftover fields from the *_legacy tables written here. A later migration
-- drops those tables once the new model has settled.

DROP TRIGGER IF EXISTS "transactions_keep_reimbursable" ON "transactions";
DROP FUNCTION IF EXISTS "transactions_keep_reimbursable"();

-- What down.sql needs to put the old model back.
CREATE TABLE "reimbursables_legacy" (
  "transaction_id" TEXT NOT NULL PRIMARY KEY,
  "person_id" TEXT NOT NULL,
  "amount" DECIMAL(12,2),
  "share" DECIMAL(7,6),
  "note" TEXT
);
INSERT INTO "reimbursables_legacy" ("transaction_id", "person_id", "amount", "share", "note")
SELECT "id", "reimbursable_person_id", "reimbursable_amount", "reimbursable_share", "reimbursable_note"
FROM "transactions"
WHERE "reimbursable_person_id" IS NOT NULL;

CREATE TABLE "reimbursement_leftovers_legacy" (
  "transaction_id" TEXT NOT NULL PRIMARY KEY,
  "leftover_category_id" TEXT
);
INSERT INTO "reimbursement_leftovers_legacy" ("transaction_id", "leftover_category_id")
SELECT "id", "linkage"->>'leftoverCategoryId'
FROM "transactions"
WHERE "linkage"->>'type' = 'reimbursement' AND "linkage" ? 'leftoverCategoryId';

ALTER TABLE "transactions"
  ADD COLUMN "reimbursable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reimbursement_resolved_at" TIMESTAMP(3);

-- A reimbursable keeps what it owed; its person becomes the note.
UPDATE "transactions" t
SET "reimbursable" = true,
    "reimbursable_note" = CASE
      WHEN NULLIF(btrim(t."reimbursable_note"), '') IS NULL THEN p."name"
      ELSE p."name" || ': ' || btrim(t."reimbursable_note")
    END
FROM "reimbursement_people" p
WHERE p."id" = t."reimbursable_person_id";

-- Resolved where the old model meant it:
-- a reimbursement whose leftover was given a category was dealt with;
UPDATE "transactions"
SET "reimbursement_resolved_at" = NOW()
WHERE "linkage"->>'type' = 'reimbursement'
  AND NULLIF("linkage"->>'leftoverCategoryId', '') IS NOT NULL;
-- and money in left unlinked (wholly or partly) before the old tab's 120-day
-- window was never offered for linking again: the app counted the rest as
-- "Reimbursement Leftover" income. Fully linked ones and every reimbursable
-- the old tab still showed as owed stay as they are (open or covered).
UPDATE "transactions" t
SET "reimbursement_resolved_at" = NOW()
WHERE t."linkage"->>'type' = 'reimbursement'
  AND t."reimbursement_resolved_at" IS NULL
  AND t."date" < NOW() - INTERVAL '120 days'
  AND COALESCE(t."amount_in", 0) - COALESCE((
    SELECT SUM(l."amount") FROM "reimbursement_links" l
    WHERE l."reimbursement_transaction_id" = t."id" AND l."expense_transaction_id" IS NOT NULL
  ), 0) > 0.005;

-- The leftover fields leave the linkage cache (saved rows and open staged rows).
UPDATE "transactions"
SET "linkage" = "linkage" - 'leftoverAmount' - 'leftoverCategoryId'
WHERE jsonb_typeof("linkage") = 'object' AND "linkage" ?| ARRAY['leftoverAmount', 'leftoverCategoryId'];

UPDATE "import_draft_rows" r
SET "current_payload" = jsonb_set(r."current_payload", '{linkage}', (r."current_payload"->'linkage') - 'leftoverAmount' - 'leftoverCategoryId')
FROM "import_drafts" d
WHERE d."id" = r."draft_id"
  AND d."mode" = 'main'
  AND d."status" NOT IN ('committed', 'discarded', 'expired')
  AND jsonb_typeof(r."current_payload"->'linkage') = 'object'
  AND (r."current_payload"->'linkage') ?| ARRAY['leftoverAmount', 'leftoverCategoryId'];

-- The people list and shares go.
ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "transactions_reimbursable_person_id_fkey";
ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "transactions_reimbursable_share_check";
DROP INDEX IF EXISTS "transactions_user_id_reimbursable_person_id_idx";
ALTER TABLE "transactions" DROP COLUMN "reimbursable_person_id", DROP COLUMN "reimbursable_share";
ALTER TABLE "reimbursement_people" RENAME TO "reimbursement_people_legacy";
ALTER TABLE "reimbursement_people_legacy" RENAME CONSTRAINT "reimbursement_people_pkey" TO "reimbursement_people_legacy_pkey";
ALTER TABLE "reimbursement_people_legacy" RENAME CONSTRAINT "reimbursement_people_user_id_fkey" TO "reimbursement_people_legacy_user_id_fkey";
ALTER INDEX "reimbursement_people_user_id_name_key" RENAME TO "reimbursement_people_legacy_user_id_name_key";

CREATE INDEX "transactions_user_id_reimbursable_idx" ON "transactions"("user_id", "reimbursable");

-- Keeps the flag consistent with the row, whoever writes it: only money out
-- that is not an internal transfer or a reimbursement can be reimbursable.
-- What is owed defaults to the whole amount, follows amount_out while it is
-- the whole amount, and never exceeds it. Resolved is cleared once the row is
-- neither reimbursable nor a reimbursement.
CREATE FUNCTION "transactions_keep_reimbursable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."reimbursable" AND (
    COALESCE(NEW."amount_out", 0) <= 0
    OR COALESCE(NEW."linkage"->>'type', '') IN ('internal', 'reimbursement')
  ) THEN
    NEW."reimbursable" := false;
  END IF;
  IF NOT NEW."reimbursable" THEN
    NEW."reimbursable_amount" := NULL;
    NEW."reimbursable_note" := NULL;
    IF COALESCE(NEW."linkage"->>'type', '') <> 'reimbursement' THEN
      NEW."reimbursement_resolved_at" := NULL;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."reimbursable_amount" IS NULL OR NEW."reimbursable_amount" <= 0 THEN
    NEW."reimbursable_amount" := NEW."amount_out";
  ELSIF TG_OP = 'UPDATE'
    AND OLD."reimbursable"
    AND NEW."amount_out" IS DISTINCT FROM OLD."amount_out"
    AND NEW."reimbursable_amount" = OLD."reimbursable_amount"
    AND OLD."reimbursable_amount" = OLD."amount_out" THEN
    NEW."reimbursable_amount" := NEW."amount_out";
  END IF;
  IF NEW."reimbursable_amount" > NEW."amount_out" THEN
    NEW."reimbursable_amount" := NEW."amount_out";
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "transactions_keep_reimbursable"
BEFORE INSERT OR UPDATE ON "transactions"
FOR EACH ROW EXECUTE FUNCTION "transactions_keep_reimbursable"();
