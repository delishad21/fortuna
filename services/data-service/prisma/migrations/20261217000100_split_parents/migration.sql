-- Splitting a transaction keeps the original as a hidden split parent instead
-- of deleting it: it keeps its externalId and statement identity, so a resent
-- message or a statement row finds it and doesn't add the money again. Its
-- parts point at it; deleting it deletes them.
ALTER TABLE "transactions" ADD COLUMN "split_at" TIMESTAMP(3);
ALTER TABLE "transactions" ADD COLUMN "split_parent_id" TEXT;

CREATE INDEX "transactions_split_parent_id_idx" ON "transactions"("split_parent_id");

ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_split_parent_id_fkey"
  FOREIGN KEY ("split_parent_id") REFERENCES "transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
