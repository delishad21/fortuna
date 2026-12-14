import type { CodexRuntime } from "../chat/providers/codex-runtime";
import { codexOneShot, openRouterOneShot } from "../chat/providers/one-shot";
import { GUESS_INSTRUCTIONS, guessMessage, parseGuesses, type GuessInput } from "./domain-guess";

/**
 * Runs in the chat worker, next to the user's chat connection. Kept apart from
 * the chat providers: its own instructions, no tools, no conversation, the
 * lowest reasoning effort on offer, and a short timeout (chat/providers/one-shot.ts).
 */

const TIMEOUT_MS = 120000;

export async function guessWithCodex(runtime: CodexRuntime, userId: string, merchants: GuessInput[]) {
  const { text } = await codexOneShot(runtime, userId, GUESS_INSTRUCTIONS, guessMessage(merchants), TIMEOUT_MS);
  return parseGuesses(text, merchants);
}

export async function guessWithOpenRouter(key: string, merchants: GuessInput[], request: typeof fetch = fetch) {
  const { text } = await openRouterOneShot(
    key,
    process.env.LOGO_GUESS_OPENROUTER_MODEL || "openai/gpt-6-luna-pro",
    GUESS_INSTRUCTIONS,
    guessMessage(merchants),
    { timeoutMs: TIMEOUT_MS, maxTokens: 2000 },
    request,
  );
  return text ? parseGuesses(text, merchants) : [];
}
