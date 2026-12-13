ALTER TABLE "categories" ADD COLUMN "trip_only" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "trip_categories_seeded" BOOLEAN NOT NULL DEFAULT false;

UPDATE "categories" SET "trip_only" = true
WHERE lower(trim("name")) IN ('flights', 'accommodation', 'attractions', 'fees');
