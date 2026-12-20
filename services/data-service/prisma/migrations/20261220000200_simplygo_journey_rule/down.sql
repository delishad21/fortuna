-- Reverses 20261220000200_simplygo_journey_rule. Run by hand
-- (psql -v ON_ERROR_STOP=1 -1 -f down.sql), then remove the row for this
-- migration from _prisma_migrations and deploy the previous release. The
-- labels and categories the backfill filled in stay (they can't be told apart
-- from ones set by hand); the add-on's rule stays on the Rules page until
-- deleted there.

ALTER TABLE "simplygo_connections" DROP COLUMN IF EXISTS "journey_rule_id";
