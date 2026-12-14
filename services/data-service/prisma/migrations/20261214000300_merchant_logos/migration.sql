-- Merchant logos found automatically (modules/merchant-logos).
--
-- merchant_logos: one row per normalised merchant per user, with the website
-- it resolved to and the stored logo, or why there is none ("no logo" is
-- remembered so the merchant isn't looked up again).
--
-- transactions.image_source: auto (the merchant's logo) or manual (set or
-- cleared by hand; never replaced automatically). Images that already exist
-- were all set by hand or by the assistant, so they become manual.
-- transactions.logo_merchant_key / logo_checked_at: the merchant the lookup
-- filed the row under, and when; rows not yet looked at are picked up by the job.
--
-- Reversible: down.sql next to this file.

ALTER TABLE "transactions"
  ADD COLUMN "image_source" TEXT,
  ADD COLUMN "logo_merchant_key" TEXT,
  ADD COLUMN "logo_checked_at" TIMESTAMP(3);

UPDATE "transactions" SET "image_source" = 'manual' WHERE "image_id" IS NOT NULL;

CREATE INDEX "transactions_user_id_logo_merchant_key_idx" ON "transactions"("user_id", "logo_merchant_key");

CREATE TABLE "merchant_logos" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "merchant_key" TEXT NOT NULL,
    "sample_text" TEXT,
    "sample_label" TEXT,
    "domain" TEXT,
    "domain_source" TEXT,
    "confidence" DOUBLE PRECISION,
    "image_id" TEXT,
    "logo_source" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "note" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3),
    "checked_at" TIMESTAMP(3),
    "logo_dev_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "merchant_logos_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "merchant_logos_user_id_merchant_key_key" ON "merchant_logos"("user_id", "merchant_key");
CREATE INDEX "merchant_logos_user_id_domain_idx" ON "merchant_logos"("user_id", "domain");
CREATE INDEX "merchant_logos_status_next_attempt_at_idx" ON "merchant_logos"("status", "next_attempt_at");

ALTER TABLE "merchant_logos" ADD CONSTRAINT "merchant_logos_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "merchant_logos" ADD CONSTRAINT "merchant_logos_image_id_fkey" FOREIGN KEY ("image_id") REFERENCES "images"("id") ON DELETE SET NULL ON UPDATE CASCADE;
