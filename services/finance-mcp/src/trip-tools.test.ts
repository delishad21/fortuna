import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ledgerTools, statementContentType, tripTools } from "./trip-tools.js";

const all = [...tripTools, ...ledgerTools];
const tool = (name: string) => all.find((t) => t.name === name)!;

describe("trip and ledger tools", () => {
  it("register on the server next to every existing tool without a name clash", async () => {
    process.env.FINANCE_API_TOKEN ||= "pfa_test.secret";
    process.env.MCP_CLIENT_TOKEN ||= "client-test-token";
    const { createFinanceMcpServer } = await import("./mcp.js");
    assert.doesNotThrow(() => createFinanceMcpServer({ userId: "u", username: "test", scopes: ["*"] } as never));
    assert.equal(new Set(all.map((t) => t.name)).size, all.length);
  });

  it("check their inputs before calling Fortuna", () => {
    assert.throws(() => tool("trip_gap_report").inputSchema.parse({ tripId: "t1" }));
    assert.throws(() => tool("propose_create_trip").inputSchema.parse({ name: "Kyushu", startDate: "28 Nov", endDate: "2026-12-12" }));
    assert.throws(() => tool("clear_merchant_logo").inputSchema.parse({ transactionId: "t1" }));
    assert.throws(() => tool("propose_trip_links").inputSchema.parse({ tripId: "t1", items: [] }));
    assert.doesNotThrow(() =>
      tool("propose_trip_splits").inputSchema.parse({
        tripId: "t1",
        splits: [{ sheetRef: "Spending!7", split: { mode: "shares", parts: [{ person: "Alex", value: 60 }, { person: null, value: 40 }] } }],
      }),
    );
  });

  it("make every change a proposal for the user to approve in Fortuna", () => {
    for (const t of all.filter((t) => t.name.startsWith("propose_"))) {
      const sample: Record<string, Record<string, unknown>> = {
        propose_create_trip: { name: "Kyushu", startDate: "2026-11-28", endDate: "2026-12-12" },
        propose_trip_links: { tripId: "t1", items: [{ transactionId: "x" }] },
        propose_trip_fundings: { tripId: "t1", fundings: [{ walletName: "Cash JPY", sourceAmount: 979.59, destinationCurrency: "JPY", destinationAmount: 120000 }] },
        propose_trip_splits: { tripId: "t1", fromSheet: true },
        propose_commit_trip_import: { draftIds: ["d1"] },
        propose_duplicate_resolution: { keepId: "a", otherId: "b", action: "keep_both" },
      };
      const input = t.inputSchema.parse({ ...sample[t.name], idempotencyKey: "same-key-1" });
      const { path: requestPath, init } = t.request(input);
      assert.match(requestPath, /\/proposals$/, t.name);
      assert.equal(init?.method, "POST");
      assert.equal(JSON.parse(init!.body!).idempotencyKey, "same-key-1");
      assert.match(t.description, /approves or rejects it in Fortuna/, t.name);
    }
    const commit = tool("propose_commit_trip_import").request({ draftIds: ["d1"] });
    assert.deepEqual(JSON.parse(commit.init!.body!).action, { kind: "commit_drafts", draftIds: ["d1"] });
  });

  it("call the agent API paths with encoded ids and query strings", () => {
    assert.equal(tool("read_spreadsheet").request({ fileRef: "upload_1", sheet: "Cash Funding", fromRow: 5 }).path, "/api/agent/trips/spreadsheets/upload_1?sheet=Cash+Funding&fromRow=5");
    assert.equal(tool("find_trip_transactions").request({ tripId: "a/b" }).path, "/api/agent/trips/a%2Fb/ledger-candidates");
    assert.equal(tool("spending_summary").request({ groupBy: "category", from: "2026-11-01", to: "2026-11-30" }).path, "/api/agent/analytics/spending?groupBy=category&from=2026-11-01&to=2026-11-30");
    assert.deepEqual(tool("set_merchant_logo").request({ transactionId: "t1", domain: "lawson.co.jp" }), {
      path: "/api/agent/transactions/t1/merchant-logo",
      init: { method: "PUT", body: JSON.stringify({ domain: "lawson.co.jp" }) },
    });
    assert.equal(tool("retry_merchant_logo").request({ merchantKey: "lawson" }).path, "/api/agent/merchant-logos/lawson/retry");
    assert.equal(statementContentType("/inbox/Kyushu Trip Spending.xlsx"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.equal(statementContentType("/inbox/old.XLS"), "application/vnd.ms-excel");
    assert.equal(statementContentType("/inbox/dbs.pdf"), "application/pdf");
  });

  it("describe each trip tool the way Fortuna's chat describes it", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const chat = readFileSync(path.join(here, "../../data-service/src/modules/chat/tools/trip-tools.ts"), "utf8");
    const words = (text: string) => new Set(text.toLowerCase().match(/[a-z_]+/g));
    let compared = 0;
    for (const t of tripTools) {
      const match = new RegExp(`name: "${t.name}",\\s*description:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(chat);
      if (!match) continue;
      compared += 1;
      const mine = words(t.description);
      const theirs = [...words(match[1])];
      const shared = theirs.filter((word) => mine.has(word)).length / theirs.length;
      assert.ok(shared > 0.85, `${t.name}: ${Math.round(shared * 100)}% of the chat description's words`);
    }
    assert.equal(compared, 8);
  });
});
