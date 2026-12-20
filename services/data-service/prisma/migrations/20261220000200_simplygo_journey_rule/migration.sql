-- SimplyGo journeys labelled MRT/Bus by default (simplygo/journey-rule.ts).
--
-- While the add-on is on it keeps one import rule: description contains
-- "SimplyGo:" (case-sensitive), label MRT/Bus, category Transportation.
-- journey_rule_id remembers the rule it made, so an edited rule isn't made
-- again or overwritten, and a deleted one isn't brought back until the add-on
-- is switched off and on again.
--
-- Backfill, once: the SimplyGo journeys already in the ledger (the add-on's
-- simplygo:history:… and twee's notif:sg.com.transitlink:… entries; never an
-- EZ-Link top-up), whatever their review status. An empty label becomes
-- MRT/Bus; an Uncategorized one (no category, or the Uncategorized category)
-- that isn't Internal or a Reimbursement becomes the user's Transportation
-- category. A label or category already set is left as it is.

ALTER TABLE "simplygo_connections" ADD COLUMN "journey_rule_id" TEXT;

UPDATE "transactions"
SET "label" = 'MRT/Bus', "updated_at" = NOW()
WHERE ("external_id" LIKE 'simplygo:history:%' OR "external_id" LIKE 'notif:sg.com.transitlink:%')
  AND "description" LIKE 'SimplyGo:%'
  AND ("label" IS NULL OR BTRIM("label") = '');

UPDATE "transactions" t
SET "category_id" = transport."id", "updated_at" = NOW()
FROM "categories" transport
WHERE transport."user_id" = t."user_id"
  AND LOWER(transport."name") = 'transportation'
  AND (t."external_id" LIKE 'simplygo:history:%' OR t."external_id" LIKE 'notif:sg.com.transitlink:%')
  AND t."description" LIKE 'SimplyGo:%'
  AND COALESCE(t."linkage"->>'type', '') NOT IN ('internal', 'reimbursement')
  AND (
    t."category_id" IS NULL
    OR t."category_id" IN (SELECT c."id" FROM "categories" c WHERE c."user_id" = t."user_id" AND LOWER(c."name") = 'uncategorized')
  );
