-- Repayment suggestions the user can act on.
--
-- repayment_suggestion_dismissed_at: "Not a repayment" on money in. Fortuna
-- stops suggesting links for it, even when it is classified again.
--
-- reimbursement_remainder_category_id: what the rest of a Reimbursement is
-- when its links cover only part of it (Income, Transfer, Internal…). The rest
-- then isn't unused reimbursement money, and analytics count it in that
-- category. Cleared (by the trigger) once the row is no longer a Reimbursement.
--
-- Reversible: down.sql next to this file.

ALTER TABLE "transactions"
  ADD COLUMN "repayment_suggestion_dismissed_at" TIMESTAMP(3),
  ADD COLUMN "reimbursement_remainder_category_id" TEXT;

ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_reimbursement_remainder_category_id_fkey"
  FOREIGN KEY ("reimbursement_remainder_category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
