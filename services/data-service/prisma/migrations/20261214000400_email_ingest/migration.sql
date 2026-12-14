-- Live bank email reading (modules/email-ingest).
--
-- email_ingest_states: per user, where the 5-minute poller is in the mailbox
-- (UIDVALIDITY and last UID of Gmail's All Mail), pause, the mailbox check and
-- the senders the user chose to ignore.
-- email_templates: email layouts as data (seeded from twee's bank_alerts.py, or
-- proposed by the AI), one row per version; replaces_id keeps the history.
-- email_messages: each email that passed the transaction filter and what became
-- of it (never the body), with the AI call's tokens and cost.
--
-- Additive only. Reversible: down.sql next to this file.

-- CreateTable
CREATE TABLE "email_ingest_states" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "mailbox" TEXT,
    "uid_validity" TEXT,
    "last_uid" INTEGER,
    "last_check_at" TIMESTAMP(3),
    "last_success_at" TIMESTAMP(3),
    "last_error" TEXT,
    "last_error_at" TIMESTAMP(3),
    "mailbox_check" JSONB,
    "last_run" JSONB,
    "ignored_senders" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "seeded_at" TIMESTAMP(3),
    "lease_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_ingest_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_templates" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "key" TEXT,
    "senders" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bank" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'candidate',
    "origin" TEXT NOT NULL,
    "spec" JSONB NOT NULL,
    "spec_hash" TEXT NOT NULL,
    "samples" INTEGER NOT NULL DEFAULT 1,
    "disagreements" INTEGER NOT NULL DEFAULT 0,
    "matches" INTEGER NOT NULL DEFAULT 0,
    "trusted" BOOLEAN NOT NULL DEFAULT false,
    "last_matched_at" TIMESTAMP(3),
    "promoted_at" TIMESTAMP(3),
    "broken_at" TIMESTAMP(3),
    "retired_at" TIMESTAMP(3),
    "replaces_id" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_messages" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "gmail_id" TEXT NOT NULL,
    "uid" INTEGER,
    "external_id" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "subject" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT,
    "extracted_by" TEXT,
    "template_id" TEXT,
    "transaction_id" TEXT,
    "facts" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "ai_provider" TEXT,
    "ai_model" TEXT,
    "ai_input_tokens" INTEGER,
    "ai_output_tokens" INTEGER,
    "ai_cost_usd" DECIMAL(12,6),
    "ai_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_ingest_states_user_id_key" ON "email_ingest_states"("user_id");

-- CreateIndex
CREATE INDEX "email_templates_user_id_status_idx" ON "email_templates"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "email_templates_user_id_spec_hash_key" ON "email_templates"("user_id", "spec_hash");

-- CreateIndex
CREATE INDEX "email_messages_user_id_created_at_idx" ON "email_messages"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "email_messages_user_id_status_idx" ON "email_messages"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "email_messages_user_id_gmail_id_key" ON "email_messages"("user_id", "gmail_id");

-- AddForeignKey
ALTER TABLE "email_ingest_states" ADD CONSTRAINT "email_ingest_states_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_templates" ADD CONSTRAINT "email_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_messages" ADD CONSTRAINT "email_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
