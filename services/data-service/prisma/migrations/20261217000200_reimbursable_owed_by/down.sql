-- Reverses 20261217000200_reimbursable_owed_by. Run by hand
-- (psql -v ON_ERROR_STOP=1 -1 -f down.sql), then remove the row for this
-- migration from _prisma_migrations and deploy the previous release. The
-- names are lost; the notes they were read from stay.

CREATE OR REPLACE FUNCTION "transactions_keep_reimbursable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(NEW."linkage"->>'type', '') <> 'reimbursement' THEN
    NEW."reimbursement_remainder_category_id" := NULL;
  END IF;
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

ALTER TABLE "transactions" DROP COLUMN IF EXISTS "reimbursable_owed_by";
