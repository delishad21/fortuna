-- Takes analytics:read back from the tokens migration.sql gave it to. Tokens of the
-- same kind that held it before lose it too: migration.sql kept no list of them.
UPDATE "api_tokens"
SET "scopes" = array_remove("scopes", 'analytics:read')
WHERE "revoked_at" IS NULL
  AND "scopes" @> ARRAY['statements:write', 'drafts:write', 'analytics:read']::text[];
