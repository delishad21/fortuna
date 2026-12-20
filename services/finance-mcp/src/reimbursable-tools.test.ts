import assert from "node:assert/strict";
import { describe, it } from "node:test";

describe("set_reimbursable", () => {
  it("takes an optional owedBy: a name, null to clear it, left out to keep it", async () => {
    process.env.FINANCE_API_TOKEN ||= "pfa_test.secret";
    process.env.MCP_CLIENT_TOKEN ||= "client-test-token";
    const { setReimbursableInput, createFinanceMcpServer } = await import("./mcp.js");
    assert.doesNotThrow(() => createFinanceMcpServer({ userId: "u", username: "test", scopes: ["*"] } as never));
    assert.equal(setReimbursableInput.parse({ ids: ["t1"], owedBy: "Madeline" }).owedBy, "Madeline");
    assert.equal(setReimbursableInput.parse({ ids: ["t1"], owedBy: null }).owedBy, null);
    assert.equal("owedBy" in setReimbursableInput.parse({ ids: ["t1"], amount: 7.4 }), false);
    assert.throws(() => setReimbursableInput.parse({ ids: ["t1"], owedBy: "x".repeat(81) }));
    assert.match(String(setReimbursableInput.shape.owedBy.description), /Optional/);
  });

  it("takes optional shares: several people with their own amounts", async () => {
    process.env.FINANCE_API_TOKEN ||= "pfa_test.secret";
    process.env.MCP_CLIENT_TOKEN ||= "client-test-token";
    const { setReimbursableInput } = await import("./mcp.js");
    const parsed = setReimbursableInput.parse({
      ids: ["t1"],
      shares: [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 25, note: "no drinks" }],
    });
    assert.deepEqual(parsed.shares, [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 25, note: "no drinks" }]);
    assert.equal("amount" in parsed, false);
    assert.equal("owedBy" in parsed, false);
    assert.deepEqual(setReimbursableInput.parse({ ids: ["t1"], shares: [{ name: null, amount: 12 }] }).shares, [{ name: null, amount: 12 }]);
    assert.equal("shares" in setReimbursableInput.parse({ ids: ["t1"], amount: 7.4 }), false);
    assert.throws(() => setReimbursableInput.parse({ ids: ["t1"], shares: [] }));
    assert.throws(() => setReimbursableInput.parse({ ids: ["t1"], shares: [{ name: "Alice", amount: 0 }] }));
    assert.throws(() => setReimbursableInput.parse({ ids: ["t1"], shares: [{ name: "x".repeat(81), amount: 5 }] }));
    assert.throws(() => setReimbursableInput.parse({ ids: ["t1"], shares: [{ name: "Alice", amount: 5, note: "x".repeat(501) }] }));
    assert.throws(() => setReimbursableInput.parse({ ids: ["t1"], shares: Array.from({ length: 31 }, (_, i) => ({ name: `P${i}`, amount: 1 })) }));
    assert.match(String(setReimbursableInput.shape.shares.description), /their sum/);
  });
});
