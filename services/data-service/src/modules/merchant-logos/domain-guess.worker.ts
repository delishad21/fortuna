import { lockCodexCatalog, type CodexRuntime } from "../chat/providers/codex-runtime";
import { restrictedThreadParams } from "../chat/providers/codex";
import { GUESS_INSTRUCTIONS, guessMessage, parseGuesses, type GuessInput } from "./domain-guess";

/**
 * Runs in the chat worker, next to the user's chat connection. Kept apart from
 * the chat providers: its own instructions, no tools, no conversation, the
 * lowest reasoning effort on offer, and a short timeout.
 */

const TIMEOUT_MS = 120000;
const CODEX_MODEL = "gpt-6-luna";

let codexEffort: Promise<string | undefined> | null = null;

async function lowestEffort(rpc: { call: (method: string, params: unknown) => Promise<any> }) {
  const result = await rpc.call("model/list", { limit: 100, includeHidden: true });
  const model = (result?.data || []).find((entry: any) => entry.model === CODEX_MODEL);
  const efforts: string[] = (model?.supportedReasoningEfforts || []).map((entry: any) => entry.reasoningEffort);
  return ["none", "minimal", "low", "medium"].find((effort) => efforts.includes(effort));
}

export async function guessWithCodex(runtime: CodexRuntime, userId: string, merchants: GuessInput[]) {
  const session = await runtime.getClient(userId);
  runtime.acquire(session);
  let threadId = "";
  let turnId = "";
  let failed = false;
  const listeners: Array<() => void> = [];
  try {
    codexEffort ??= lowestEffort(session.rpc).catch(() => {
      codexEffort = null;
      return undefined;
    });
    const effort = await codexEffort;
    const reply = await new Promise<string>((resolve, reject) => {
      let text = "";
      const timer = setTimeout(() => reject(new Error("Domain guess timed out")), TIMEOUT_MS);
      const notification = (method: string, params: any) => {
        if (!threadId || params?.threadId !== threadId) return;
        if (method === "item/agentMessage/delta" && typeof params.delta === "string") text += params.delta;
        if (method === "turn/completed") {
          clearTimeout(timer);
          if (params.turn?.status === "completed") resolve(text);
          else reject(new Error("Domain guess did not complete"));
        }
      };
      const closed = () => reject(new Error("Codex disconnected"));
      session.rpc.on("notification", notification);
      session.rpc.on("closed", closed);
      listeners.push(() => {
        clearTimeout(timer);
        session.rpc.off("notification", notification);
        session.rpc.off("closed", closed);
      });
      void (async () => {
        const started = await session.rpc.call("thread/start", {
          ...restrictedThreadParams(
            [],
            await lockCodexCatalog(session.home, CODEX_MODEL),
            CODEX_MODEL,
          ),
          baseInstructions: GUESS_INSTRUCTIONS,
        });
        threadId = started.thread.id;
        const turn = await session.rpc.call("turn/start", {
          threadId,
          model: CODEX_MODEL,
          ...(effort ? { effort } : {}),
          environments: [],
          runtimeWorkspaceRoots: [],
          input: [{ type: "text", text: guessMessage(merchants), text_elements: [] }],
        });
        turnId = turn.turn.id;
      })().catch(reject);
    });
    return parseGuesses(reply, merchants);
  } catch (error) {
    failed = true;
    if (threadId && turnId)
      void session.rpc.call("turn/interrupt", { threadId, turnId }).catch(() => {});
    throw error;
  } finally {
    for (const remove of listeners) remove();
    runtime.release(userId, session, failed);
  }
}

export async function guessWithOpenRouter(key: string, merchants: GuessInput[], request: typeof fetch = fetch) {
  const response = await request("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      "X-OpenRouter-Title": "Fortuna",
    },
    body: JSON.stringify({
      model: process.env.LOGO_GUESS_OPENROUTER_MODEL || "openai/gpt-6-luna-pro",
      messages: [
        { role: "system", content: GUESS_INSTRUCTIONS },
        { role: "user", content: guessMessage(merchants) },
      ],
      max_tokens: 2000,
      reasoning: { effort: "low" },
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`OpenRouter answered ${response.status}`);
  const body = (await response.json()) as any;
  const text = body?.choices?.[0]?.message?.content;
  return typeof text === "string" ? parseGuesses(text, merchants) : [];
}
