-- Statement cycles (modules/statements): one row per imported statement and
-- account, with the period it covers. Reconcile matches logged entries
-- against it, and each account's closing day, the next closing expected and
-- which entries are still waiting for a statement are worked out from it.
--
-- Backfilled from statements already imported: their rows (and the logged
-- entries a statement confirmed) carry the parser's statementDate, or a
-- printed statementPeriodStart/End; a SimplyGo Transit Statement covers a
-- calendar month. Statements without either fall back to their rows' dates.
--
-- Additive only. Reversible: down.sql next to this file.

-- CreateTable
CREATE TABLE "statement_periods" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "period_start" DATE,
    "period_end" DATE,
    "statement_date" DATE,
    "closing_date" DATE NOT NULL,
    "basis" TEXT NOT NULL,
    "first_row_date" DATE,
    "last_row_date" DATE,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "import_batch_id" TEXT,
    "draft_id" TEXT,
    "source_filename" TEXT,
    "parser_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "statement_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "statement_periods_user_id_account_id_closing_date_idx" ON "statement_periods"("user_id", "account_id", "closing_date");

-- CreateIndex
CREATE UNIQUE INDEX "statement_periods_account_id_closing_date_key" ON "statement_periods"("account_id", "closing_date");

-- AddForeignKey
ALTER TABLE "statement_periods" ADD CONSTRAINT "statement_periods_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_periods" ADD CONSTRAINT "statement_periods_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "financial_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill. Parsers write dates as "2026-12-06" or "22 Nov 2026"; anything else is left out.
CREATE FUNCTION pg_temp.statement_day(value TEXT) RETURNS DATE AS $$
BEGIN
  IF value ~ '^\d{4}-\d{2}-\d{2}$' THEN
    RETURN value::date;
  ELSIF value ~ '^\d{1,2}\s+[A-Za-z]{3}[A-Za-z]*\s+\d{4}$' THEN
    RETURN to_date(regexp_replace(value, '^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})$', '\1 \2 \3'), 'DD Mon YYYY');
  END IF;
  RETURN NULL;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

WITH statement_rows AS (
  SELECT
    t.user_id,
    t.account_id,
    t.date::date AS day,
    t.import_batch_id,
    t.metadata->>'sourceFilename' AS source_filename,
    t.metadata->>'parserId' AS parser_id,
    (t.metadata->>'statement') = 'SimplyGo Transit Statement' AS transit,
    pg_temp.statement_day(t.metadata->>'statementPeriodStart') AS period_start,
    pg_temp.statement_day(t.metadata->>'statementPeriodEnd') AS period_end,
    pg_temp.statement_day(t.metadata->>'statementDate') AS statement_date
  FROM "transactions" t
  WHERE t.account_id IS NOT NULL
    AND t.reconciled = true
    AND (t.entry_source = 'statement' OR t.metadata ? 'reconciledFrom')
),
keyed AS (
  SELECT
    r.*,
    CASE
      WHEN r.transit THEN 'transit:' || to_char(r.day, 'YYYY-MM')
      WHEN r.period_end IS NOT NULL THEN 'end:' || r.period_end::text
      WHEN r.statement_date IS NOT NULL THEN 'date:' || r.statement_date::text
      WHEN r.import_batch_id IS NOT NULL THEN 'batch:' || r.import_batch_id
    END AS statement_key
  FROM statement_rows r
),
grouped AS (
  SELECT
    k.user_id,
    k.account_id,
    bool_or(k.transit) AS transit,
    CASE WHEN bool_or(k.transit) THEN date_trunc('month', min(k.day))::date ELSE min(k.period_start) END AS period_start,
    CASE WHEN bool_or(k.transit) THEN (date_trunc('month', min(k.day)) + interval '1 month - 1 day')::date ELSE max(k.period_end) END AS period_end,
    max(k.statement_date) AS statement_date,
    min(k.day) AS first_row_date,
    max(k.day) AS last_row_date,
    count(*)::int AS row_count,
    (array_agg(k.import_batch_id ORDER BY k.day DESC) FILTER (WHERE k.import_batch_id IS NOT NULL))[1] AS import_batch_id,
    (array_agg(k.source_filename ORDER BY k.day DESC) FILTER (WHERE k.source_filename IS NOT NULL))[1] AS source_filename,
    (array_agg(k.parser_id ORDER BY k.day DESC) FILTER (WHERE k.parser_id IS NOT NULL))[1] AS parser_id
  FROM keyed k
  WHERE k.statement_key IS NOT NULL
  GROUP BY k.user_id, k.account_id, k.statement_key
)
INSERT INTO "statement_periods" (
  "id", "user_id", "account_id", "period_start", "period_end", "statement_date", "closing_date", "basis",
  "first_row_date", "last_row_date", "row_count", "import_batch_id", "source_filename", "parser_id", "updated_at"
)
SELECT
  gen_random_uuid()::text,
  g.user_id,
  g.account_id,
  g.period_start,
  g.period_end,
  g.statement_date,
  COALESCE(g.period_end, g.statement_date, g.last_row_date),
  CASE WHEN g.period_end IS NOT NULL THEN 'printed_period' WHEN g.statement_date IS NOT NULL THEN 'statement_date' ELSE 'rows' END,
  g.first_row_date,
  g.last_row_date,
  g.row_count,
  g.import_batch_id,
  COALESCE(g.source_filename, b.filename),
  COALESCE(g.parser_id, b.parser_id),
  CURRENT_TIMESTAMP
FROM grouped g
LEFT JOIN "import_batches" b ON b.id = g.import_batch_id
ON CONFLICT ("account_id", "closing_date") DO NOTHING;
