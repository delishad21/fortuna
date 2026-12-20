import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { JsonRpcClient } from "./json-rpc";
import { selectCodexModel, restrictedThreadParams, codexCatalog } from "./codex";
import { codexUserDirectory } from "./codex-runtime";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
/** A CODEX_HOME whose cached catalog has the models these tests run. */
function codexHome() {
  const home = mkdtempSync(path.join(tmpdir(), "fortuna-codex-test-"));
  writeFileSync(
    path.join(home, "models_cache.json"),
    JSON.stringify({
      models: ["gpt-6-luna", "gpt-6.2-sol"].map((slug) => ({
        slug,
        tool_mode: "code_mode_only",
      })),
    }),
  );
  return home;
}
test("fragmented RPC frames resolve matching requests and deny unexpected server capabilities", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const wire: string[] = [];
  input.on("data", (v) => wire.push(v.toString()));
  const rpc = new JsonRpcClient(input, output);
  const pending = rpc.call("account/read", {});
  output.write('{"id":1,"res');
  output.write('ult":{"account":null}}\n');
  assert.deepEqual(await pending, { account: null });
  output.write(
    '{"id":20,"method":"item/commandExecution/requestApproval","params":{}}\n',
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(JSON.parse(wire[1]).error.code, -32601);
  rpc.close();
});
test("RPC fails pending calls on disconnect and rejects oversized frames", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const rpc = new JsonRpcClient(input, output);
  const pending = rpc.call("model/list", {});
  output.end();
  await assert.rejects(pending, /closed/);
  const otherOut = new PassThrough();
  const other = new JsonRpcClient(new PassThrough(), otherOut);
  const next = other.call("model/list", {});
  otherOut.write("x".repeat(2 * 1024 * 1024 + 1));
  await assert.rejects(next, /large/);
});
test("Codex refuses a missing model or reasoning effort rather than falling back", () => {
  assert.throws(
    () =>
      selectCodexModel([
        {
          model: "gpt-6.2-sol",
          supportedReasoningEfforts: [{ reasoningEffort: "high" }],
        },
      ]),
    /low/,
  );
  assert.throws(
    () =>
      selectCodexModel([
        {
          model: "other",
          supportedReasoningEfforts: [{ reasoningEffort: "max" }],
        },
      ]),
    /unavailable/,
  );
  assert.deepEqual(
    selectCodexModel([
      {
        model: "gpt-6.2-sol",
        supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "max" }],
      },
    ]),
    { model: "gpt-6.2-sol", effort: "low" },
  );
});
const catalog = [
  {
    model: "gpt-6-luna",
    displayName: "GPT-6-Luna",
    supportedReasoningEfforts: ["low", "medium", "max"].map((reasoningEffort) => ({
      reasoningEffort,
    })),
    defaultReasoningEffort: "medium",
  },
  {
    model: "gpt-6.2-sol",
    displayName: "GPT-6.2-Sol",
    supportedReasoningEfforts: [{ reasoningEffort: "low" }],
    defaultReasoningEffort: "low",
  },
  {
    model: "codex-auto-review",
    hidden: true,
    supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
  },
];
test("the chosen model and effort are checked against the account's catalog, with no fallback", () => {
  assert.deepEqual(selectCodexModel(catalog, { model: "gpt-6.2-sol", effort: "low" }), {
    model: "gpt-6.2-sol",
    effort: "low",
  });
  assert.throws(
    () => selectCodexModel(catalog, { model: "gpt-6.2-sol", effort: "light" }),
    /GPT-6.2-Sol light reasoning is unavailable.*Settings › Rules & AI/,
  );
  assert.throws(
    () => selectCodexModel(catalog, { model: "gpt-7", effort: "low" }),
    /gpt-7 is unavailable.*Settings › Rules & AI/,
  );
  assert.throws(
    () => selectCodexModel(catalog, { model: "gpt-6-luna", effort: null }),
    /Choose a reasoning effort/,
  );
  // The setting offers the account's visible models, each with only its own efforts.
  assert.deepEqual(codexCatalog(catalog), [
    { id: "gpt-6-luna", name: "GPT-6-Luna", efforts: ["low", "medium", "max"], defaultEffort: "medium" },
    { id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low"], defaultEffort: "low" },
  ]);
});
test("a run starts its thread and turn with the run's own model and effort", async () => {
  const { EventEmitter } = await import("node:events");
  const { CodexProvider } = await import("./codex");
  const sent: Record<string, any> = {};
  const rpc: any = Object.assign(new EventEmitter(), {
    call: async (method: string, params: any) => {
      sent[method] = params;
      if (method === "account/read") return { account: { type: "chatgpt" } };
      if (method === "model/list") return { data: catalog };
      if (method === "thread/start") return { thread: { id: "t" } };
      if (method === "turn/start") {
        setTimeout(() =>
          rpc.emit("notification", "turn/completed", {
            threadId: "t",
            turn: { status: "completed" },
          }),
        );
        return { turn: { id: "turn" } };
      }
      throw new Error("Unexpected call " + method);
    },
  });
  const provider = new CodexProvider({
    getClient: async () => ({ rpc, home: codexHome(), active: 0, tools: new Map(), lastUsed: 0 }),
    acquire: () => {},
    release: () => {},
  } as any);
  const run = (model: { model: string; effort: string | null }) =>
    (async () => {
      for await (const _ of provider.run(
        { userId: "u", messages: [], model, tools: [], executeTool: async () => ({ blocks: [] }) },
        new AbortController().signal,
      )) {
      }
    })();
  await run({ model: "gpt-6.2-sol", effort: "low" });
  assert.equal(sent["thread/start"].model, "gpt-6.2-sol");
  assert.match(sent["thread/start"].config.model_catalog_json, /fortuna-models\.json$/);
  assert.equal(sent["turn/start"].model, "gpt-6.2-sol");
  assert.equal(sent["turn/start"].effort, "low");
  // A model the account stopped offering fails the run before any turn starts.
  delete sent["turn/start"];
  await assert.rejects(run({ model: "gpt-6-luna", effort: "xhigh" }), /xhigh reasoning is unavailable/);
  assert.equal(sent["turn/start"], undefined);
});
test("runtime paths cannot be selected by an account identifier and thread has no environments", () => {
  const a = codexUserDirectory("/tmp/chat-codex", "../../alice");
  const b = codexUserDirectory("/tmp/chat-codex", "bob");
  assert.ok(a.startsWith("/tmp/chat-codex/"));
  assert.notEqual(a, b);
  assert.equal(a.includes(".."), false);
  const params = restrictedThreadParams([], "/codex/fortuna-models.json");
  assert.deepEqual(params.environments, []);
  assert.deepEqual(params.runtimeWorkspaceRoots, []);
});
test("cancelling during thread creation never starts a model turn or reuses that session", async () => {
  const { EventEmitter } = await import("node:events");
  const { CodexProvider } = await import("./codex");
  const controller = new AbortController();
  const calls: string[] = [];
  let stopped = false;
  const rpc = Object.assign(new EventEmitter(), {
    call: async (method: string) => {
      calls.push(method);
      if (method === "account/read") return { account: { type: "chatgpt" } };
      if (method === "model/list")
        return {
          data: [
            {
              model: "gpt-6.2-sol",
              supportedReasoningEfforts: [{ reasoningEffort: "low" }],
            },
          ],
        };
      if (method === "thread/start") {
        controller.abort();
        return { thread: { id: "thread" } };
      }
      throw new Error("Should not start turn");
    },
    onToolCall: undefined,
  });
  const session = { rpc, home: codexHome(), active: 0, tools: new Map(), lastUsed: 0 };
  const provider = new CodexProvider({
    getClient: async () => session,
    acquire: () => {},
    release: (_user: string, _session: unknown, retire: boolean) => {
      stopped = retire;
    },
  } as any);
  await assert.rejects(async () => {
    for await (const _ of provider.run(
      {
        userId: "u",
        messages: [],
        tools: [],
        executeTool: async () => ({ blocks: [] }),
      },
      controller.signal,
    )) {
    }
  });
  assert.equal(calls.includes("turn/start"), false);
  assert.equal(stopped, true);
});
test("two conversations of one user run side by side on one Codex process, each answering its own tool calls", async () => {
  const { EventEmitter } = await import("node:events");
  const { CodexProvider } = await import("./codex");
  let threads = 0;
  const rpc: any = Object.assign(new EventEmitter(), {
    call: async (method: string, params: any) => {
      if (method === "account/read") return { account: { type: "chatgpt" } };
      if (method === "model/list")
        return {
          data: [
            {
              model: "gpt-6.2-sol",
              supportedReasoningEfforts: [{ reasoningEffort: "low" }],
            },
          ],
        };
      if (method === "thread/start")
        return { thread: { id: `thread-${++threads}` } };
      if (method === "turn/start") {
        const threadId = params.threadId;
        setTimeout(async () => {
          // Both turns are open before either tool call is answered.
          await new Promise((r) => setTimeout(r, 10));
          await session.tools.get(threadId)!({
            threadId,
            tool: "get_context",
            arguments: {},
            callId: `call-${threadId}`,
          });
          rpc.emit("notification", "turn/completed", {
            threadId,
            turn: { status: "completed" },
          });
        });
        return { turn: { id: `turn-${threadId}` } };
      }
      throw new Error("Unexpected call " + method);
    },
  });
  const session = { rpc, home: codexHome(), active: 0, tools: new Map(), lastUsed: 0 };
  const released: boolean[] = [];
  const provider = new CodexProvider({
    getClient: async () => session,
    acquire: (s: typeof session) => s.active++,
    release: (_u: string, s: typeof session, retire: boolean) => {
      s.active--;
      released.push(retire);
    },
  } as any);
  const calls: Record<string, string[]> = { a: [], b: [] };
  const run = async (name: "a" | "b") => {
    const events: string[] = [];
    for await (const event of provider.run(
      {
        userId: "u",
        messages: [],
        tools: [{ name: "get_context", description: "", inputSchema: {} }],
        executeTool: async (_tool, _args, callId) => {
          calls[name].push(callId);
          return { blocks: [] };
        },
      },
      new AbortController().signal,
    ))
      events.push(event.type);
    return events;
  };
  const [a, b] = await Promise.all([run("a"), run("b")]);
  assert.equal(a.at(-1), "completed");
  assert.equal(b.at(-1), "completed");
  assert.equal(calls.a.length, 1);
  assert.equal(calls.b.length, 1);
  assert.notEqual(calls.a[0], calls.b[0]);
  assert.deepEqual(released, [false, false]);
  assert.equal(session.tools.size, 0);
});
test("a stopped run restarts the Codex process only after the user's other runs are done", async () => {
  const { CodexRuntime } = await import("./codex-runtime");
  const runtime = new CodexRuntime("/tmp/chat-codex-test", "codex");
  let killed = 0;
  const session: any = {
    rpc: { close: () => {} },
    child: { kill: () => killed++ },
    active: 0,
    tools: new Map(),
    lastUsed: 0,
  };
  runtime.acquire(session);
  runtime.acquire(session);
  runtime.release("u", session, true);
  assert.equal(killed, 0, "the other conversation's run keeps its process");
  assert.equal(session.retired, true);
  runtime.release("u", session);
  assert.equal(killed, 1);
  runtime.close();
});
