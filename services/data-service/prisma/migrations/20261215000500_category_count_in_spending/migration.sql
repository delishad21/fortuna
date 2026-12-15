-- Whether a category's spending counts in totals and analytics, set on the
-- category itself instead of the user's list of excluded categories.
ALTER TABLE "categories" ADD COLUMN "count_in_spending" BOOLEAN NOT NULL DEFAULT true;

-- Carry over the categories each user had left out of analytics. The old
-- column stays (unused) so this can be rolled back.
UPDATE "categories" c
SET "count_in_spending" = false
FROM "user_settings" s
WHERE s."user_id" = c."user_id"
  AND jsonb_typeof(s."analytics_excluded_category_ids") = 'array'
  AND s."analytics_excluded_category_ids" ? c."id";
