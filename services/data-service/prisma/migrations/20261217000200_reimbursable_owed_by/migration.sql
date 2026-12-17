-- Who owes a reimbursable expense, by name: optional, beside the free-text
-- note. The Reimbursements tab groups what is owed by it (items without one
-- are "Not assigned"); names match without regard to case.
--
-- The trigger clears it with the flag, like the amount and the note.
--
-- Backfill: only where the note names someone confidently. The note starts
-- with a name followed by ":", ",", "(", a dash or a new line, or is just a
-- name. A name is one to four words, each capitalised (lower-case particles
-- such as "bin" or "van" allowed after the first), not a common word such as
-- "Dinner" or a month. Everything else stays empty. The same rule is
-- owedByFromNote in src/modules/reimbursements/reimbursables.core.ts, and
-- reimbursables.test.ts runs this block to check the two agree.
--
-- Reversible: down.sql next to this file.

ALTER TABLE "transactions" ADD COLUMN "reimbursable_owed_by" VARCHAR(80);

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
    NEW."reimbursable_owed_by" := NULL;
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

-- backfill:start
WITH "words" AS (
  SELECT
    ARRAY[
      'the','a','an','and','or','for','from','with','to','of','on','in','at','by','i','it','this','that',
      'me','my','mine','her','his','their','our','your','its','she','he','him','them','you','we','us','they',
      'half','full','all','share','shared','part','split','owes','owed','paid','pay','payment','back','refund',
      'reimbursement','reimbursable','transfer','money','cash','paynow','paylah',
      'dinner','lunch','breakfast','brunch','supper','food','meal','meals','drink','drinks','coffee','tea','snacks','dessert',
      'groceries','grocery','taxi','grab','gojek','uber','cab','bus','mrt','train','flight','flights','hotel','airbnb',
      'ticket','tickets','movie','movies','cinema','concert','gift','gifts','present','rent','bill','bills','utilities',
      'electricity','internet','phone','subscription','netflix','spotify','shopping','clothes','shoes','trip','holiday',
      'travel','parking','petrol','fuel','toll','fare','fee','fees','deposit','loan','birthday','party','wedding','christmas',
      'order','delivery','misc','other','others','stuff','things','items','today','yesterday','tomorrow',
      'january','february','march','july','september','october','november','december',
      'jan','feb','mar','apr','jun','jul','aug','sep','sept','oct','nov','dec',
      'monday','tuesday','wednesday','thursday','friday','saturday','sunday'
    ]::text[] AS "stop",
    ARRAY['bin','binte','binti','bte','van','von','de','der','den','da','del','della','di','du','al','el','la','le','s/o','d/o']::text[] AS "particles"
),
"heads" AS (
  SELECT "id",
    btrim(regexp_replace(
      regexp_replace(btrim("reimbursable_note"), '\s*(\n|[:,(]|\s-\s|[–—]).*$', ''),
      '\s+', ' ', 'g')) AS "head"
  FROM "transactions"
  WHERE "reimbursable" AND "reimbursable_owed_by" IS NULL AND "reimbursable_note" IS NOT NULL
),
"names" AS (
  SELECT "heads"."id", "heads"."head"
  FROM "heads", "words"
  WHERE "heads"."head" <> ''
    AND length("heads"."head") <= 40
    AND cardinality(string_to_array("heads"."head", ' ')) <= 4
    AND NOT EXISTS (
      SELECT 1
      FROM unnest(string_to_array("heads"."head", ' ')) WITH ORDINALITY AS "w"("word", "n")
      WHERE lower("w"."word") = ANY("words"."stop")
        OR NOT (
          ("w"."word" ~ '^[[:upper:]][[:alpha:]''’.-]*$' AND ("w"."word" ~ '[[:lower:]]' OR length("w"."word") <= 2))
          OR ("w"."n" > 1 AND lower("w"."word") = ANY("words"."particles"))
        )
    )
)
UPDATE "transactions" AS "t"
SET "reimbursable_owed_by" = "names"."head"
FROM "names"
WHERE "t"."id" = "names"."id";
-- backfill:end
