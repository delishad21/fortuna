-- The model and reasoning effort each chat connection uses for its next messages.
-- NULL keeps the provider's default (Codex: gpt-6-luna with max reasoning;
-- OpenRouter: openai/gpt-6-luna-pro). Runs keep their own copy in chat_runs.
ALTER TABLE "chat_connections" ADD COLUMN "model" TEXT;
ALTER TABLE "chat_connections" ADD COLUMN "effort" TEXT;
