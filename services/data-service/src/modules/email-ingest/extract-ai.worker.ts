import type { CodexRuntime } from "../chat/providers/codex-runtime";
import { codexOneShot, ONE_SHOT_CODEX_MODEL, openRouterOneShot } from "../chat/providers/one-shot";
import { EXTRACT_INSTRUCTIONS, extractMessage, type AiUsage, type ExtractRequest } from "./extract-ai";

/**
 * Runs in the chat worker: one tool-less call through the user's chat
 * connection. The reply goes back to the data service as text, where it is
 * checked (extract-ai.ts); nothing from the email is logged here.
 */

const TIMEOUT_MS = 120000;

export async function extractWithCodex(runtime: CodexRuntime, userId: string, input: ExtractRequest) {
  const started = Date.now();
  const { text, usage } = await codexOneShot(runtime, userId, EXTRACT_INSTRUCTIONS, extractMessage(input), TIMEOUT_MS);
  const cost: AiUsage = { provider: "codex", model: ONE_SHOT_CODEX_MODEL, ...usage, costUsd: null, ms: Date.now() - started };
  return { reply: text, usage: cost };
}

export async function extractWithOpenRouter(key: string, input: ExtractRequest, request: typeof fetch = fetch) {
  const started = Date.now();
  const model = process.env.EMAIL_EXTRACT_OPENROUTER_MODEL || "openai/gpt-6-luna-pro";
  const { text, usage } = await openRouterOneShot(
    key,
    model,
    EXTRACT_INSTRUCTIONS,
    extractMessage(input),
    { timeoutMs: TIMEOUT_MS, maxTokens: 3000 },
    request,
  );
  const cost: AiUsage = { provider: "openrouter", model, ...usage, ms: Date.now() - started };
  return { reply: text, usage: cost };
}
