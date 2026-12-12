-- Foreign-currency transactions. amount_in/amount_out stay in the local
-- currency (the user's settings currency, SGD); a purchase made in another
-- currency also keeps what was charged there. The local amount is known,
-- estimated (from the user's own recent transactions in that currency) or
-- missing (both amounts empty), and where it came from is recorded.
ALTER TABLE "transactions"
  ADD COLUMN "original_currency" TEXT,
  ADD COLUMN "original_amount" DECIMAL(14,2),
  ADD COLUMN "sgd_amount_status" TEXT NOT NULL DEFAULT 'known',
  ADD COLUMN "sgd_amount_source" TEXT;

ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_sgd_amount_status_check"
    CHECK ("sgd_amount_status" IN ('known', 'estimated', 'missing')),
  ADD CONSTRAINT "transactions_sgd_amount_source_check"
    CHECK ("sgd_amount_source" IS NULL OR "sgd_amount_source" IN ('message', 'user', 'app', 'statement', 'estimate')),
  ADD CONSTRAINT "transactions_original_amount_check"
    CHECK (("original_currency" IS NULL) = ("original_amount" IS NULL) AND ("original_amount" IS NULL OR "original_amount" > 0)),
  -- Only a foreign purchase can have an estimated or missing local amount.
  ADD CONSTRAINT "transactions_sgd_amount_foreign_check"
    CHECK ("sgd_amount_status" = 'known' OR "original_currency" IS NOT NULL);

CREATE INDEX "transactions_user_id_sgd_amount_status_idx" ON "transactions"("user_id", "sgd_amount_status");

-- Move what is already recorded into the columns:
-- 1. metadata.originalCurrency/originalAmount, at the top level or in the
--    assistant's metadata (metadata.assistant, as update_transaction writes it),
--    with metadata(.assistant).sgdAmount and sgdSource when the SGD amount was given;
-- 2. rows saved with a foreign currency, whose amount is the foreign amount.
-- When the row's own amount isn't in the local currency and no SGD amount was
-- given, the local amount is missing: the amounts are emptied and the entry is
-- queued with an "SGD amount?" question (the app estimates it from then on).
CREATE TEMP TABLE "foreign_moves" AS
WITH rows AS (
  SELECT
    t."id",
    t."amount_in",
    t."amount_out",
    upper(t."currency") AS "currency",
    upper(COALESCE(us."currency", 'SGD')) AS "local",
    CASE WHEN jsonb_typeof(t."metadata") = 'object' THEN t."metadata" ELSE '{}'::jsonb END AS "meta"
  FROM "transactions" t
  LEFT JOIN "user_settings" us ON us."user_id" = t."user_id"
),
facts AS (
  SELECT
    r.*,
    upper(COALESCE(r."meta"->>'originalCurrency', r."meta"->'assistant'->>'originalCurrency')) AS "meta_currency",
    COALESCE(r."meta"->>'originalAmount', r."meta"->'assistant'->>'originalAmount') AS "meta_amount",
    COALESCE(r."meta"->>'sgdAmount', r."meta"->'assistant'->>'sgdAmount') AS "meta_sgd",
    lower(COALESCE(r."meta"->>'sgdSource', r."meta"->'assistant'->>'sgdSource', r."meta"->>'sgdAmountSource', r."meta"->'assistant'->>'sgdAmountSource', '')) AS "meta_source"
  FROM rows r
),
picked AS (
  SELECT
    f.*,
    (f."meta_currency" ~ '^[A-Z]{3}$' AND f."meta_currency" <> f."local"
      AND f."meta_amount" ~ '^[0-9]+(\.[0-9]+)?$' AND f."meta_amount"::numeric > 0) AS "from_meta",
    (f."currency" ~ '^[A-Z]{3}$' AND f."currency" <> f."local"
      AND COALESCE(f."amount_out", f."amount_in") > 0) AS "from_currency"
  FROM facts f
)
SELECT
  p."id",
  p."local",
  CASE WHEN p."from_meta" THEN p."meta_currency" ELSE p."currency" END AS "original_currency",
  round(CASE WHEN p."from_meta" THEN p."meta_amount"::numeric ELSE COALESCE(p."amount_out", p."amount_in") END, 2) AS "original_amount",
  CASE WHEN COALESCE(p."amount_in", 0) > 0 THEN 'in' ELSE 'out' END AS "direction",
  -- The row's amount is the local one unless it was saved in the foreign currency.
  CASE
    WHEN p."currency" = p."local" OR p."currency" !~ '^[A-Z]{3}$' THEN COALESCE(p."amount_out", p."amount_in")
    WHEN p."meta_sgd" ~ '^[0-9]+(\.[0-9]+)?$' AND p."meta_sgd"::numeric > 0 THEN round(p."meta_sgd"::numeric, 2)
    ELSE NULL
  END AS "local_amount",
  CASE
    WHEN p."meta_source" LIKE '%statement%' THEN 'statement'
    WHEN p."meta_source" LIKE '%app%' THEN 'app'
    WHEN p."meta_source" LIKE '%user%' THEN 'user'
    ELSE 'message'
  END AS "source"
FROM picked p
WHERE p."from_meta" OR p."from_currency";

UPDATE "transactions" t
SET
  "original_currency" = m."original_currency",
  "original_amount" = m."original_amount",
  "currency" = m."local",
  "amount_in" = CASE WHEN m."direction" = 'in' THEN m."local_amount" ELSE NULL END,
  "amount_out" = CASE WHEN m."direction" = 'out' THEN m."local_amount" ELSE NULL END,
  "sgd_amount_status" = CASE WHEN m."local_amount" IS NULL THEN 'missing' ELSE 'known' END,
  "sgd_amount_source" = CASE WHEN m."local_amount" IS NULL THEN NULL ELSE m."source" END,
  "metadata" = (
    CASE WHEN jsonb_typeof(t."metadata") = 'object' THEN t."metadata" ELSE '{}'::jsonb END
      - 'originalCurrency' - 'originalAmount' - 'sgdAmount' - 'sgdSource' - 'sgdAmountSource'
  )
  || CASE
       WHEN jsonb_typeof(t."metadata"->'assistant') = 'object' THEN jsonb_build_object(
         'assistant',
         (t."metadata"->'assistant') - 'originalCurrency' - 'originalAmount' - 'sgdAmount' - 'sgdSource' - 'sgdAmountSource'
       )
       ELSE '{}'::jsonb
     END
  || CASE WHEN m."local_amount" IS NULL THEN jsonb_build_object('direction', m."direction") ELSE '{}'::jsonb END
  || jsonb_build_object('foreignAmountMigrated', jsonb_build_object(
       'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
       'currency', t."currency",
       'amountIn', t."amount_in",
       'amountOut', t."amount_out"
     ))
FROM "foreign_moves" m
WHERE t."id" = m."id";

-- Entries whose SGD amount is missing wait for review with the question that asks for it.
UPDATE "transactions" t
SET
  "questions" = (CASE WHEN jsonb_typeof(t."questions") = 'array' THEN t."questions" ELSE '[]'::jsonb END)
    || jsonb_build_array(jsonb_build_object(
      'id', substr(md5(t."id" || 'sgd_amount'), 1, 8),
      'field', 'sgdAmount',
      'prompt', m."local" || ' amount?',
      'options', '[]'::jsonb,
      'allowOther', true,
      'source', 'sgd_amount',
      'context', jsonb_build_object(
        'originalCurrency', t."original_currency",
        'originalAmount', t."original_amount",
        'localCurrency', m."local",
        'estimate', NULL
      ),
      'createdAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    )),
  "review_reasons" = ARRAY(SELECT DISTINCT unnest(t."review_reasons" || ARRAY['sgd_amount', 'question'])),
  "review_status" = 'to_review',
  "reviewed_at" = NULL
FROM "foreign_moves" m
WHERE t."id" = m."id" AND m."local_amount" IS NULL;

DROP TABLE "foreign_moves";
