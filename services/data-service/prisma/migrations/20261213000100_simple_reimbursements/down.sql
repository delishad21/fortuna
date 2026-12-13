-- Reverses 20261213000100_simple_reimbursements: puts back the people list,
-- shares, the old trigger and the leftover fields of the linkage cache.
-- Run by hand (psql -v ON_ERROR_STOP=1 -1 -f down.sql), then remove the row
-- for this migration from _prisma_migrations and deploy the previous release.
--
-- Rows marked reimbursable since the migration get a person named after their
-- note (or "Someone"); resolved marks have no old equivalent and are dropped.

DROP TRIGGER IF EXISTS "transactions_keep_reimbursable" ON "transactions";
DROP FUNCTION IF EXISTS "transactions_keep_reimbursable"();
DROP INDEX IF EXISTS "transactions_user_id_reimbursable_idx";

ALTER INDEX "reimbursement_people_legacy_user_id_name_key" RENAME TO "reimbursement_people_user_id_name_key";
ALTER TABLE "reimbursement_people_legacy" RENAME CONSTRAINT "reimbursement_people_legacy_user_id_fkey" TO "reimbursement_people_user_id_fkey";
ALTER TABLE "reimbursement_people_legacy" RENAME CONSTRAINT "reimbursement_people_legacy_pkey" TO "reimbursement_people_pkey";
ALTER TABLE "reimbursement_people_legacy" RENAME TO "reimbursement_people";

ALTER TABLE "transactions"
  ADD COLUMN "reimbursable_person_id" TEXT,
  ADD COLUMN "reimbursable_share" DECIMAL(7,6);

-- Rows from before the migration that are still reimbursable get their person, share and note back.
UPDATE "transactions" t
SET "reimbursable_person_id" = l."person_id",
    "reimbursable_share" = l."share",
    "reimbursable_note" = l."note",
    "reimbursable_amount" = CASE WHEN l."share" IS NULL THEN t."reimbursable_amount" ELSE ROUND(t."amount_out" * l."share", 2) END
FROM "reimbursables_legacy" l
WHERE l."transaction_id" = t."id" AND t."reimbursable";

-- Rows marked since: a person named by the note.
INSERT INTO "reimbursement_people" ("id", "user_id", "name", "aliases", "created_at", "updated_at")
SELECT 'rp' || substr(md5(t."user_id" || ':' || n."name"), 1, 23), t."user_id", n."name", ARRAY[]::TEXT[], NOW(), NOW()
FROM "transactions" t
CROSS JOIN LATERAL (SELECT left(COALESCE(NULLIF(btrim(t."reimbursable_note"), ''), 'Someone'), 80) AS "name") n
WHERE t."reimbursable" AND t."reimbursable_person_id" IS NULL
GROUP BY t."user_id", n."name"
ON CONFLICT ("user_id", "name") DO NOTHING;

UPDATE "transactions" t
SET "reimbursable_person_id" = p."id",
    "reimbursable_share" = CASE WHEN t."reimbursable_amount" >= t."amount_out" THEN 1 ELSE NULL END,
    "reimbursable_note" = NULL
FROM "reimbursement_people" p
WHERE t."reimbursable" AND t."reimbursable_person_id" IS NULL
  AND p."user_id" = t."user_id"
  AND p."name" = left(COALESCE(NULLIF(btrim(t."reimbursable_note"), ''), 'Someone'), 80);

UPDATE "import_draft_rows" r
SET "current_payload" = jsonb_set(r."current_payload", '{linkage}', old.linkage)
FROM "reimbursement_draft_leftovers_legacy" old
WHERE old."id" = r."id" AND r."current_payload"->'linkage' = old.linkage - 'leftoverAmount' - 'leftoverCategoryId';
DROP TABLE "reimbursement_draft_leftovers_legacy";

-- The leftover fields of reimbursements, as the old links service wrote them.
UPDATE "transactions" t
SET "linkage" = t."linkage" || jsonb_build_object(
  'leftoverAmount', ROUND(GREATEST(COALESCE(t."amount_in", 0) - COALESCE((
      SELECT SUM(l."amount") FROM "reimbursement_links" l
      WHERE l."reimbursement_transaction_id" = t."id" AND l."expense_transaction_id" IS NOT NULL
    ), 0), 0), 2)::double precision,
  'leftoverCategoryId', (SELECT o."leftover_category_id" FROM "reimbursement_leftovers_legacy" o WHERE o."transaction_id" = t."id")
)
WHERE t."linkage"->>'type' = 'reimbursement';

CREATE INDEX "transactions_user_id_reimbursable_person_id_idx" ON "transactions"("user_id", "reimbursable_person_id");
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_reimbursable_person_id_fkey" FOREIGN KEY ("reimbursable_person_id") REFERENCES "reimbursement_people"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_reimbursable_share_check" CHECK ("reimbursable_share" IS NULL OR ("reimbursable_share" > 0 AND "reimbursable_share" <= 1));
ALTER TABLE "transactions" DROP COLUMN "reimbursable", DROP COLUMN "reimbursement_resolved_at";

CREATE FUNCTION "transactions_keep_reimbursable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."reimbursable_person_id" IS NOT NULL AND (
    COALESCE(NEW."amount_out", 0) <= 0
    OR COALESCE(NEW."linkage"->>'type', '') IN ('internal', 'reimbursement')
  ) THEN
    NEW."reimbursable_person_id" := NULL;
  END IF;
  IF NEW."reimbursable_person_id" IS NULL THEN
    NEW."reimbursable_amount" := NULL;
    NEW."reimbursable_share" := NULL;
    NEW."reimbursable_note" := NULL;
    RETURN NEW;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW."reimbursable_person_id" IS DISTINCT FROM OLD."reimbursable_person_id")
    AND NOT EXISTS (
      SELECT 1 FROM "reimbursement_people"
      WHERE "id" = NEW."reimbursable_person_id" AND "user_id" = NEW."user_id"
    ) THEN
    RAISE EXCEPTION 'reimbursement person % does not belong to this user', NEW."reimbursable_person_id";
  END IF;
  IF NEW."reimbursable_share" IS NOT NULL THEN
    NEW."reimbursable_amount" := round(NEW."amount_out" * NEW."reimbursable_share", 2);
  ELSIF NEW."reimbursable_amount" IS NULL THEN
    NEW."reimbursable_share" := 1;
    NEW."reimbursable_amount" := NEW."amount_out";
  ELSIF NEW."reimbursable_amount" > NEW."amount_out" THEN
    NEW."reimbursable_amount" := NEW."amount_out";
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "transactions_keep_reimbursable"
BEFORE INSERT OR UPDATE ON "transactions"
FOR EACH ROW EXECUTE FUNCTION "transactions_keep_reimbursable"();

DROP TABLE "reimbursables_legacy";
DROP TABLE "reimbursement_leftovers_legacy";
