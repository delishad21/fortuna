import { lockCodexCatalog, type CodexRuntime } from "./codex-runtime";
import { restrictedThreadParams } from "./codex";

/**
 * One small, tool-less model call through the user's own chat connection,
 * apart from the chat itself: its own instructions, no tools, no history, the
 * lowest reasoning effort on offer, and a timeout. Used by the merchant-logo
 * guess and the email reader's extraction; the classification pass after a
 * SimplyGo sync passes the connection's own model and effort instead. Runs in
 * the chat worker.
 */

export const ONE_SHOT_CODEX_MODEL = "gpt-6.2-sol";

export type OneShotUsage = { inputTokens: number | null; outputTokens: number | null };

let codexEffort: Promise<string | undefined> | null = null;

async function lowestEffort(rpc: { call: (method: string, params: unknown) => Promise<any> }) {
  const result = await rpc.call("model/list", { limit: 100, includeHidden: true });
  const model = (result?.data || []).find((entry: any) => entry.model === ONE_SHOT_CODEX_MODEL);
  const efforts: string[] = (model?.supportedReasoningEfforts || []).map((entry: any) => entry.reasoningEffort);
  return ["none", "minimal", "low", "medium"].find((effort) => efforts.includes(effort));
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

export async function codexOneShot(
  runtime: CodexRuntime,
  userId: string,
  instructions: string,
  input: string,
  timeoutMs: number,
  /** The model and effort to use; left out, ONE_SHOT_CODEX_MODEL at its lowest effort. */
  choice?: { model: string; effort: string | null },
): Promise<{ text: string; usage: OneShotUsage }> {
  const model = choice?.model ?? ONE_SHOT_CODEX_MODEL;
  const session = await runtime.getClient(userId);
  runtime.acquire(session);
  let threadId = "";
  let turnId = "";
  let failed = false;
  const usage: OneShotUsage = { inputTokens: null, outputTokens: null };
  const listeners: Array<() => void> = [];
  try {
    if (!choice)
      codexEffort ??= lowestEffort(session.rpc).catch(() => {
        codexEffort = null;
        return undefined;
      });
    const effort = choice ? (choice.effort ?? undefined) : await codexEffort;
    const text = await new Promise<string>((resolve, reject) => {
      let reply = "";
      const timer = setTimeout(() => reject(new Error("The model call timed out")), timeoutMs);
      const notification = (method: string, params: any) => {
        if (!threadId || params?.threadId !== threadId) return;
        if (method === "item/agentMessage/delta" && typeof params.delta === "string") reply += params.delta;
        if (method === "thread/tokenUsage/updated") {
          const total = params?.tokenUsage?.total ?? params?.tokenUsage?.last ?? {};
          usage.inputTokens = count(total.inputTokens) ?? usage.inputTokens;
          usage.outputTokens = count(total.outputTokens) ?? usage.outputTokens;
        }
        if (method === "turn/completed") {
          clearTimeout(timer);
          if (params.turn?.status === "completed") resolve(reply);
          else reject(new Error("The model call did not complete"));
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
          ...restrictedThreadParams([], await lockCodexCatalog(session.home, model), model),
          baseInstructions: instructions,
        });
        threadId = started.thread.id;
        const turn = await session.rpc.call("turn/start", {
          threadId,
          model,
          ...(effort ? { effort } : {}),
          environments: [],
          runtimeWorkspaceRoots: [],
          input: [{ type: "text", text: input, text_elements: [] }],
        });
        turnId = turn.turn.id;
      })().catch(reject);
    });
    return { text, usage };
  } catch (error) {
    failed = true;
    if (threadId && turnId) void session.rpc.call("turn/interrupt", { threadId, turnId }).catch(() => {});
    throw error;
  } finally {
    for (const remove of listeners) remove();
    runtime.release(userId, session, failed);
  }
}

export async function openRouterOneShot(
  key: string,
  model: string,
  instructions: string,
  input: string,
  options: { timeoutMs: number; maxTokens: number; effort?: string | null },
  request: typeof fetch = fetch,
): Promise<{ text: string; usage: OneShotUsage & { costUsd: number | null } }> {
  const response = await request("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
      "X-OpenRouter-Title": "Fortuna",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: input },
      ],
      max_tokens: options.maxTokens,
      reasoning: { effort: options.effort || "low" },
      response_format: { type: "json_object" },
      usage: { include: true },
    }),
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  if (!response.ok) throw new Error(`OpenRouter answered ${response.status}`);
  const body = (await response.json()) as any;
  const text = body?.choices?.[0]?.message?.content;
  return {
    text: typeof text === "string" ? text : "",
    usage: {
      inputTokens: count(body?.usage?.prompt_tokens),
      outputTokens: count(body?.usage?.completion_tokens),
      costUsd: count(body?.usage?.cost),
    },
  };
}
