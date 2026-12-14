import {
  ChatProvider,
  ProviderInput,
  ProviderEvent,
  ToolDefinition,
  CHAT_INSTRUCTIONS,
  imageLabel,
} from "./provider";
import {
  CodexRuntime,
  CodexSession,
  CODEX_LOCKED_CONFIG,
  lockCodexCatalog,
} from "./codex-runtime";
import { toolResultForModel } from "../contracts";
import {
  CatalogModel,
  checkModelChoice,
  DEFAULT_MODELS,
  ModelChoice,
} from "./models";
type CodexModel = {
  model: string;
  displayName?: string;
  hidden?: boolean;
  supportedReasoningEfforts?: Array<{ reasoningEffort: string }>;
  defaultReasoningEffort?: string | null;
};
/** The account's models as Fortuna offers them; hidden ones only when already chosen. */
export function codexCatalog(models: CodexModel[], keep?: string): CatalogModel[] {
  return models
    .filter((m) => !m.hidden || m.model === keep)
    .map((m) => ({
      id: m.model,
      name: m.displayName || m.model,
      efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort),
      defaultEffort: m.defaultReasoningEffort ?? null,
    }));
}
/** The chosen model and effort, if the account offers them; never another model instead. */
export function selectCodexModel(
  models: CodexModel[],
  choice: ModelChoice = DEFAULT_MODELS.codex,
) {
  return checkModelChoice(codexCatalog(models, choice.model), choice);
}
/** A thread offering only Fortuna's tools; `catalog` comes from lockCodexCatalog. */
export function restrictedThreadParams(
  tools: ToolDefinition[],
  catalog: string,
  model = DEFAULT_MODELS.codex.model,
) {
  return {
    model,
    ephemeral: true,
    environments: [],
    runtimeWorkspaceRoots: [],
    approvalPolicy: "never",
    sandbox: "read-only",
    baseInstructions: CHAT_INSTRUCTIONS,
    dynamicTools: tools,
    config: { ...CODEX_LOCKED_CONFIG, model_catalog_json: catalog },
  };
}
export class CodexProvider implements ChatProvider {
  constructor(private runtime: CodexRuntime) {}
  private async listModels(rpc: CodexSession["rpc"]) {
    const models: CodexModel[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await rpc.call("model/list", {
        limit: 100,
        includeHidden: true,
        ...(cursor ? { cursor } : {}),
      });
      models.push(...result.data);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return models;
  }
  async models(userId: string) {
    const { rpc } = await this.runtime.getClient(userId);
    const account = await rpc.call("account/read", { refreshToken: true });
    if (!account.account) throw new Error("Reconnect your Codex account");
    return codexCatalog(await this.listModels(rpc));
  }
  async testConnection(userId: string, choice = DEFAULT_MODELS.codex) {
    const { rpc } = await this.runtime.getClient(userId);
    const account = await rpc.call("account/read", { refreshToken: true });
    if (!account.account)
      return { connected: false, modelAvailable: false, needsReconnect: true };
    const models = await this.listModels(rpc);
    try {
      selectCodexModel(models, choice);
      return { connected: true, modelAvailable: true, needsReconnect: false };
    } catch (e) {
      return {
        connected: true,
        modelAvailable: false,
        needsReconnect: false,
        error: (e as Error).message,
      };
    }
  }
  async *run(
    input: ProviderInput,
    signal: AbortSignal,
  ): AsyncIterable<ProviderEvent> {
    const choice = input.model || DEFAULT_MODELS.codex;
    const status = await this.testConnection(input.userId, choice);
    if (!status.connected || !status.modelAvailable)
      throw new Error(status.error || "Reconnect your Codex account");
    const session = await this.runtime.getClient(input.userId);
    this.runtime.acquire(session);
    const queue: ProviderEvent[] = [];
    let wake: () => void = () => {};
    let finished = false;
    let failure: Error | undefined;
    let threadId = "";
    let turnId = "";
    const push = (event: ProviderEvent) => {
      queue.push(event);
      wake();
    };
    const closed = () => {
      failure = new Error("Codex disconnected");
      finished = true;
      wake();
    };
    const notification = (method: string, params: any) => {
      if (params.threadId !== threadId) return;
      if (method === "item/agentMessage/delta")
        push({ type: "text_delta", text: params.delta });
      if (method === "turn/completed") {
        finished = true;
        if (params.turn.status !== "completed")
          failure = new Error("Codex turn did not complete");
        wake();
      }
    };
    const abort = () => {
      failure = new Error("Conversation stopped");
      finished = true;
      wake();
      if (threadId && turnId)
        void session.rpc
          .call("turn/interrupt", { threadId, turnId })
          .catch(() => {});
    };
    session.rpc.on("notification", notification);
    session.rpc.on("closed", closed);
    signal.addEventListener("abort", abort, { once: true });
    const onToolCall = async (params: any) => {
      if (
        signal.aborted ||
        params.threadId !== threadId ||
        !input.tools.some((t) => t.name === params.tool)
      )
        throw new Error("Tool is unavailable");
      push({ type: "tool_call", name: params.tool, callId: params.callId });
      const result = await input.executeTool(
        params.tool,
        params.arguments,
        params.callId,
      );
      return {
        contentItems: [{ type: "inputText", text: toolResultForModel(result) }],
        success: true,
      };
    };
    try {
      signal.throwIfAborted();
      const started = await session.rpc.call(
        "thread/start",
        restrictedThreadParams(
          input.tools,
          await lockCodexCatalog(session.home, choice.model),
          choice.model,
        ),
      );
      threadId = started.thread.id;
      session.tools.set(threadId, onToolCall);
      signal.throwIfAborted();
      const turn = await session.rpc.call("turn/start", {
        threadId,
        model: choice.model,
        effort: choice.effort,
        environments: [],
        runtimeWorkspaceRoots: [],
        input: [
          {
            type: "text",
            text: JSON.stringify(
              input.messages.map(({ images: _images, ...m }) => m),
            ),
            text_elements: [],
          },
          ...input.messages
            .flatMap((m) => m.images || [])
            .flatMap((image) => [
              { type: "text", text: imageLabel(image), text_elements: [] },
              { type: "image", url: image.dataUrl },
            ]),
        ],
      });
      turnId = turn.turn.id;
      while (!finished || queue.length) {
        if (queue.length) yield queue.shift()!;
        else
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
      }
      if (failure) throw failure;
      yield { type: "completed" };
    } finally {
      signal.removeEventListener("abort", abort);
      session.rpc.off("notification", notification);
      session.rpc.off("closed", closed);
      if (threadId) session.tools.delete(threadId);
      // A stopped or failed run restarts the process, but only once the user's runs in
      // other conversations are done with it.
      this.runtime.release(input.userId, session, signal.aborted || !!failure);
    }
  }
}
