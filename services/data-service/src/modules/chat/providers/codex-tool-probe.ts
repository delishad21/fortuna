import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { JsonRpcClient } from "./json-rpc";
import { restrictedThreadParams } from "./codex";
import { codexConfigToml, lockCodexCatalog } from "./codex-runtime";
import { ToolDefinition } from "./provider";
import { DEFAULT_MODELS } from "./models";

/** Tool names in a Responses request: top-level tools and additional_tools items, by namespace. */
function offered(request: any): string[] {
  const names = (tools: any[], prefix = ""): string[] =>
    tools.flatMap((t) =>
      t.type === "namespace"
        ? names(t.tools || [], t.name === "functions" ? "" : `${t.name}/`)
        : [prefix + (t.name || t.type)],
    );
  return names([
    ...(request.tools || []),
    ...(request.input || [])
      .filter((i: any) => i.type === "additional_tools")
      .flatMap((i: any) => i.tools || []),
  ]);
}
const unsignedJwt = (claims: object) =>
  [{ alg: "none", typ: "JWT" }, claims]
    .map((p) => Buffer.from(JSON.stringify(p)).toString("base64url"))
    .join(".") + ".probe";

/**
 * The tools a Fortuna chat thread really offers the model, read from the request Codex sends
 * rather than from the model's own account of them. Codex runs with Fortuna's config.toml and
 * thread params, signed in as a made-up ChatGPT account, against a local stand-in for the
 * ChatGPT backend; nothing leaves the machine. The stand-in's model calls the first Fortuna
 * tool to show it still works. If code mode is on, it instead runs exec to read ALL_TOOLS, so
 * the nested tools exec's description leaves out are listed too (as `exec/<name>`).
 */
export async function probeCodexTools(
  binary = process.env.CHAT_CODEX_BINARY || "codex",
  tools: ToolDefinition[] = [
    {
      name: "fortuna_probe",
      description: "A Fortuna tool",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
  ],
  /** Thread config on top of Fortuna's, to see what a setting changes. */
  config: Record<string, unknown> = {},
) {
  const model = DEFAULT_MODELS.codex.model;
  const requests: any[] = [];
  const catalog = execFileSync(binary, ["debug", "models", "--bundled"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH || "/usr/bin:/bin", HOME: tmpdir() },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = req.url?.split("?")[0] || "";
      if (req.method === "GET" && url === "/backend-api/codex/models") {
        res.writeHead(200, { "content-type": "application/json" }).end(catalog);
        return;
      }
      if (req.method !== "POST" || url !== "/backend-api/codex/responses") {
        res.writeHead(404).end();
        return;
      }
      requests.push(JSON.parse(body));
      const first = requests.length === 1;
      const item =
        first && offered(requests[0]).includes("exec")
          ? {
              type: "custom_tool_call",
              id: "ctc_probe",
              call_id: "call_probe",
              name: "exec",
              input: "text(JSON.stringify(ALL_TOOLS.map((t) => t.name)))",
            }
          : first && tools.length
            ? {
                type: "function_call",
                id: "fc_probe",
                call_id: "call_probe",
                name: tools[0].name,
                arguments: "{}",
              }
            : {
                type: "message",
                role: "assistant",
                id: "msg_probe",
                content: [{ type: "output_text", text: "ok", annotations: [] }],
              };
      const send = (data: { type: string }) =>
        res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
      res.writeHead(200, { "content-type": "text/event-stream" });
      send({ type: "response.created", response: { id: "resp_probe" } } as any);
      send({ type: "response.output_item.done", item, output_index: 0 } as any);
      send({
        type: "response.completed",
        response: {
          id: "resp_probe",
          usage: {
            input_tokens: 1,
            input_tokens_details: { cached_tokens: 0 },
            output_tokens: 1,
            output_tokens_details: { reasoning_tokens: 0 },
            total_tokens: 2,
          },
        },
      } as any);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const backend = `http://127.0.0.1:${(server.address() as any).port}/backend-api`;
  const directory = await mkdtemp(path.join(tmpdir(), "fortuna-codex-probe-"));
  const home = path.join(directory, "home");
  const cwd = path.join(directory, "empty");
  await mkdir(home);
  await mkdir(cwd);
  const claims = {
    email: "probe@example.invalid",
    exp: Math.floor(Date.now() / 1000) + 3600,
    "https://api.openai.com/auth": {
      chatgpt_plan_type: "pro",
      chatgpt_account_id: "acct_probe",
      chatgpt_user_id: "user_probe",
    },
  };
  await writeFile(
    path.join(home, "auth.json"),
    JSON.stringify({
      OPENAI_API_KEY: null,
      tokens: {
        id_token: unsignedJwt(claims),
        access_token: unsignedJwt(claims),
        refresh_token: "probe",
        account_id: "acct_probe",
      },
      last_refresh: new Date().toISOString(),
    }),
  );
  // Fortuna's config.toml; only the ChatGPT backend and model provider point at the stand-in
  // (a provider that uses the ChatGPT sign-in, as the built-in one does).
  await writeFile(
    path.join(home, "config.toml"),
    codexConfigToml(
      `chatgpt_base_url = "${backend}/"\nmodel_provider = "probe"\n` +
        `[model_providers.probe]\nname = "probe"\nbase_url = "${backend}/codex"\n` +
        `wire_api = "responses"\nrequires_openai_auth = true\n` +
        `request_max_retries = 0\nstream_max_retries = 0\n`,
    ),
  );
  const child = spawn(binary, ["app-server"], {
    cwd,
    env: {
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
      HOME: directory,
      CODEX_HOME: home,
      LANG: "en_US.UTF-8",
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr.resume();
  const rpc = new JsonRpcClient(child.stdin, child.stdout);
  let called = false;
  rpc.onToolCall = async (params) => {
    called = params.tool === tools[0]?.name;
    return { contentItems: [{ type: "inputText", text: "{}" }], success: true };
  };
  try {
    await rpc.call("initialize", {
      clientInfo: { name: "fortuna", title: "Fortuna", version: "1.0.0" },
      capabilities: { experimentalApi: true },
    });
    rpc.notify("initialized");
    // As CodexProvider.run: list the account's models, then lock their catalog.
    await rpc.call("model/list", { limit: 100, includeHidden: true });
    const params = restrictedThreadParams(
      tools,
      await lockCodexCatalog(home, model),
      model,
    );
    const started = await rpc.call("thread/start", {
      ...params,
      config: { ...params.config, ...config },
    });
    const threadId = started.thread.id;
    const done = new Promise<void>((resolve) =>
      rpc.on("notification", (method, p) => {
        if (method === "turn/completed" && p.threadId === threadId) resolve();
      }),
    );
    await rpc.call("turn/start", {
      threadId,
      model,
      environments: [],
      runtimeWorkspaceRoots: [],
      input: [{ type: "text", text: "Which tools do you have?", text_elements: [] }],
    });
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      done,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Codex turn timed out")), 60000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!requests.length) throw new Error("Codex sent no model request");
    const found = offered(requests[0]);
    if (found.includes("exec")) {
      const output = requests
        .flatMap((r) => r.input || [])
        .find((i: any) => i.type === "custom_tool_call_output");
      const text = JSON.stringify(output?.output ?? "");
      const nested = text.match(/\[(?:\\"[^"\\]*\\",?)*\]/);
      if (!nested)
        throw new Error("exec did not list its nested tools: " + text.slice(0, 500));
      const names: string[] = JSON.parse(JSON.parse(`"${nested[0]}"`));
      found.push(...names.map((n) => `exec/${n}`));
    }
    return { tools: [...new Set(found)].sort(), called, request: requests[0] };
  } finally {
    rpc.close();
    child.kill();
    server.close();
    await rm(directory, { recursive: true, force: true });
  }
}
