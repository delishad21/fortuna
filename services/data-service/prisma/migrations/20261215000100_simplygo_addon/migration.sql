-- The SimplyGo add-on (modules/simplygo): Fortuna reads each user's SimplyGo
-- journey history itself, in place of twee's phone notifications and history.
--
-- simplygo_connections: per user, the add-on switch, the kill switch, the
-- sealed password and session, the one-time code waited for, the backoff and
-- pause, the schedule, and the BUS/MRT answer.
-- simplygo_cards: the account's cards and the Fortuna account or card each is
-- booked to (or excluded).
-- simplygo_legs: legs read from the history, kept 60 days.
-- simplygo_entries: the entry written per journey or EZ-Link top-up.
--
-- Additive only. Reversible: down.sql next to this file.

-- CreateTable
-- CreateTable
CREATE TABLE "simplygo_connections" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "stopped" BOOLEAN NOT NULL DEFAULT false,
    "email" TEXT,
    "secret" JSONB,
    "session" JSONB,
    "device_id" TEXT NOT NULL,
    "otp" JSONB,
    "pause" JSONB,
    "errors" INTEGER NOT NULL DEFAULT 0,
    "not_before" TIMESTAMP(3),
    "next_run_at" TIMESTAMP(3),
    "cards_at" TIMESTAMP(3),
    "last_check_at" TIMESTAMP(3),
    "last_success_at" TIMESTAMP(3),
    "last_error" JSONB,
    "last_run" JSONB,
    "bus_mrt_prompted" BOOLEAN NOT NULL DEFAULT false,
    "bus_mrt_internal" BOOLEAN NOT NULL DEFAULT false,
    "enabled_at" TIMESTAMP(3),
    "lease_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "simplygo_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simplygo_cards" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "masked_pan" TEXT,
    "last4" VARCHAR(4),
    "dates" JSONB,
    "account_id" TEXT,
    "card_id" TEXT,
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "present" BOOLEAN NOT NULL DEFAULT true,
    "seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "linked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "simplygo_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simplygo_legs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "card_ref" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "start" TIMESTAMP(3),
    "end" TIMESTAMP(3),
    "mode" TEXT NOT NULL,
    "line" TEXT,
    "from_stop" TEXT NOT NULL,
    "to_stop" TEXT NOT NULL,
    "fare_cents" INTEGER NOT NULL,
    "card" JSONB NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'leg',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "simplygo_legs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simplygo_entries" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "first_leg_key" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "transaction_id" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'journey',
    "hash" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "simplygo_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "simplygo_connections_user_id_key" ON "simplygo_connections"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "simplygo_cards_user_id_ref_key" ON "simplygo_cards"("user_id", "ref");

-- CreateIndex
CREATE INDEX "simplygo_legs_user_id_day_idx" ON "simplygo_legs"("user_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "simplygo_legs_user_id_key_key" ON "simplygo_legs"("user_id", "key");

-- CreateIndex
CREATE INDEX "simplygo_entries_user_id_external_id_idx" ON "simplygo_entries"("user_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "simplygo_entries_user_id_first_leg_key_key" ON "simplygo_entries"("user_id", "first_leg_key");

-- AddForeignKey
ALTER TABLE "simplygo_connections" ADD CONSTRAINT "simplygo_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simplygo_cards" ADD CONSTRAINT "simplygo_cards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simplygo_legs" ADD CONSTRAINT "simplygo_legs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simplygo_entries" ADD CONSTRAINT "simplygo_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
