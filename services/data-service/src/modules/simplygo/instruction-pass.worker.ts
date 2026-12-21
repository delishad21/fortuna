import type { CodexRuntime } from "../chat/providers/codex-runtime";
import type { ModelChoice } from "../chat/providers/models";
import { codexOneShot, openRouterOneShot } from "../chat/providers/one-shot";
import { PASS_INSTRUCTIONS, passMessage, type PassRequest } from "./instruction-pass.core";

/**
 * Runs in the chat worker: the instruction pass's one tool-less call through
 * the user's chat connection, at the model and effort chosen in Settings ›
 * Rules & AI. The reply goes back to the data service as text, where it is
 * checked and applied (instruction-pass.ts).
 */

const TIMEOUT_MS = 120_000;

export async function passWithCodex(runtime: CodexRuntime, userId: string, choice: ModelChoice, input: PassRequest) {
  const { text } = await codexOneShot(runtime, userId, PASS_INSTRUCTIONS, passMessage(input), TIMEOUT_MS, choice);
  return { reply: text, model: choice.model };
}

export async function passWithOpenRouter(key: string, choice: ModelChoice, input: PassRequest, request: typeof fetch = fetch) {
  const { text } = await openRouterOneShot(
    key,
    choice.model,
    PASS_INSTRUCTIONS,
    passMessage(input),
    { timeoutMs: TIMEOUT_MS, maxTokens: 4000, effort: choice.effort },
    request,
  );
  return { reply: text, model: choice.model };
}
