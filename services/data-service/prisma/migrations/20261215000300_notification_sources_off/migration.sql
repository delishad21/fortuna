-- Phone-notification sources are dropped: notifications kept missing
-- purchases, and SimplyGo journeys now come from the SimplyGo add-on's
-- journey history. Every notification source is turned off (twee's listener
-- gets no packages to allow) and kept, with the entries it reported.
--
-- The ones that were on get a marker in their notes, so down.sql can turn
-- exactly those back on. No rows are deleted.

UPDATE "transaction_sources"
SET "enabled" = false,
    "notes" = CONCAT_WS(E'\n', NULLIF("notes", ''), '[Turned off on 15 Dec 2026: phone notifications are no longer read]'),
    "updated_at" = NOW()
WHERE "kind" = 'notification' AND "enabled" = true;
