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
});
