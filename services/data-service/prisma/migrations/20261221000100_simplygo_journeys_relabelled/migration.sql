-- SimplyGo journeys decided by the user's classification instructions after
-- each sync (simplygo/instruction-pass.ts). Once, the first pass also takes
-- the journeys from 2026-12-15 that the 20261220000200 backfill labelled plain
-- MRT/Bus (and whose label the user didn't set); this remembers it ran.

ALTER TABLE "simplygo_connections" ADD COLUMN "journeys_relabelled_at" TIMESTAMP(3);
