-- Turns back on the notification sources migration.sql turned off, and
-- removes its marker from their notes.
UPDATE "transaction_sources"
SET "enabled" = true,
    "notes" = NULLIF(BTRIM(REPLACE("notes", '[Turned off on 15 Dec 2026: phone notifications are no longer read]', ''), E'\n'), ''),
    "updated_at" = NOW()
WHERE "kind" = 'notification'
  AND "notes" LIKE '%[Turned off on 15 Dec 2026: phone notifications are no longer read]%';
