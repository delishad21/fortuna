import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { restrictedThreadParams } from "./codex";
import {
  CODEX_LOCKED_CONFIG,
  CODEX_VERSION,
  codexConfigToml,
  lockCodexCatalog,
} from "./codex-runtime";
import { probeCodexTools } from "./codex-tool-probe";

// Every built-in Codex tool a Fortuna thread could otherwise get, and the setting that keeps it
// off. Measured on Codex 0.177.4 with probeCodexTools.
const OFF = {
  web_search: "disabled",
  "features.shell_tool": false,
  "features.multi_agent": false,
  "features.multi_agent_v2": false,
  "agents.enabled": false,
  "features.memories": false,
  "features.view_image": false,
  "features.goals": false,
  "features.sleep_tool": false,
  "features.image_generation": false,
  "features.tool_suggest": false,
  "features.plugins": false,
  "features.apps": false,
  "apps._default.enabled": false,
};

test("config.toml and every thread switch off Codex's built-in tools", () => {
  assert.deepEqual({ ...CODEX_LOCKED_CONFIG }, OFF);
  const params = restrictedThreadParams([], "/codex/fortuna-models.json");
  assert.deepEqual(params.config, {
    ...OFF,
    model_catalog_json: "/codex/fortuna-models.json",
  });
  // config.toml read back as dotted keys.
  const written: Record<string, string> = {};
  let table = "";
  for (const line of codexConfigToml().split("\n").filter(Boolean)) {
    if (line.startsWith("[")) table = line.slice(1, -1) + ".";
    else {
      const [key, value] = line.split(" = ");
      written[table + key] = value;
    }
  }
  for (const [key, value] of Object.entries(OFF))
    assert.equal(written[key], JSON.stringify(value), `config.toml sets ${key}`);
});

test("the thread's model catalog turns off code mode and the catalog's own tools, and fails closed", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "fortuna-codex-catalog-"));
  try {
    await assert.rejects(lockCodexCatalog(home, "gpt-6-luna"), /catalog is unavailable/);
    await writeFile(
      path.join(home, "models_cache.json"),
      JSON.stringify({
        models: [
          {
            slug: "gpt-6-luna",
            context_window: 272000,
            tool_mode: "code_mode_only",
            shell_type: "unified_exec",
            apply_patch_tool_type: "freeform",
            experimental_supported_tools: ["send_user_message_async", "clock"],
            supports_search_tool: true,
            multi_agent_version: "v2",
          },
        ],
      }),
    );
    await assert.rejects(lockCodexCatalog(home, "gpt-7"), /catalog is unavailable/);
    const file = await lockCodexCatalog(home, "gpt-6-luna");
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {
      models: [
        {
          slug: "gpt-6-luna",
          context_window: 272000,
          tool_mode: null,
          shell_type: "disabled",
          apply_patch_tool_type: null,
          experimental_supported_tools: [],
          supports_search_tool: false,
          multi_agent_version: null,
        },
      ],
    });
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

// The real thing: what Codex itself sends the model for a Fortuna thread. Needs the pinned Codex
// (`npm i -g @openai/codex@<CODEX_VERSION>`, or CHAT_CODEX_BINARY); runs offline.
const binary = process.env.CHAT_CODEX_BINARY || "codex";
let installed = "";
try {
  installed = execFileSync(binary, ["--version"], { encoding: "utf8" }).trim();
} catch {}
test(
  "a Fortuna thread on the pinned Codex offers the model only Fortuna's tools",
  {
    skip:
      installed !== `codex-cli ${CODEX_VERSION}` &&
      `needs codex-cli ${CODEX_VERSION} (found ${installed || "none"})`,
    timeout: 120000,
  },
  async () => {
    const tools = [
      { name: "get_context", description: "", inputSchema: { type: "object", properties: {} } },
      { name: "query_transactions", description: "", inputSchema: { type: "object", properties: {} } },
    ];
    const result = await probeCodexTools(binary, tools);
    assert.deepEqual(result.tools, [
      "get_context",
      // Codex offers this to every app-server thread and nothing switches it off; a call
      // becomes a server request, which JsonRpcClient refuses like every other but tool calls.
      "message_user/request_user_input",
      "query_transactions",
    ]);
    assert.equal(result.called, true, "a Fortuna tool call still reaches Fortuna");
  },
);
