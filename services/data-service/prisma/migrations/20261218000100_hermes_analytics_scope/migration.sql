-- Hermes's token was made from the Hermes defaults, which had no analytics:read,
-- so finance-mcp's spending_summary and find_transactions were refused ("API token
-- does not grant the required scope") and "how much did I spend on food" failed.
-- The defaults now include it; this gives it to the tokens already made from them:
-- live tokens that upload statements and stage imports (statements:write and
-- drafts:write, which only an assistant importing statements holds). analytics:read
-- only reads totals and the ledger. Phone sign-ins hold mobile:session alone and are
-- left out, as are revoked and expired tokens.
UPDATE "api_tokens"
SET "scopes" = array_append("scopes", 'analytics:read')
WHERE "revoked_at" IS NULL
  AND ("expires_at" IS NULL OR "expires_at" > NOW())
  AND "scopes" @> ARRAY['statements:write', 'drafts:write']::text[]
  AND NOT ('analytics:read' = ANY("scopes"));
