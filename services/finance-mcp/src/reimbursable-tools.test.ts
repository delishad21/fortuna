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

describe("record_repayments", () => {
  it("takes the screenshot's payments, unreadable rows and the user's choices per row", async () => {
    process.env.FINANCE_API_TOKEN ||= "pfa_test.secret";
    process.env.MCP_CLIENT_TOKEN ||= "client-test-token";
    const { recordRepaymentsInput } = await import("./mcp.js");
    const parsed = recordRepaymentsInput.parse({
      payments: [
        { date: "20 Dec", sender: "MING ANN", amount: 24.5, reference: "TF63" },
        { date: null, sender: null, amount: null, unreadable: "Cut off" },
      ],
      choices: [{ action: "link", links: [{ transactionId: "t1", shareId: "s1", amount: 24.5 }] }, { action: "skip" }],
    });
    assert.equal(parsed.payments.length, 2);
    assert.equal(parsed.choices?.[1]?.action, "skip");
    assert.throws(() => recordRepaymentsInput.parse({ payments: [] }));
    assert.throws(() => recordRepaymentsInput.parse({ payments: [{ date: "2026-12-20", sender: "A", amount: -1 }] }));
    assert.throws(() => recordRepaymentsInput.parse({ payments: [{ date: "2026-12-20", sender: "A", amount: 5 }], choices: [{ action: "link", links: [] }] }));
    assert.match(String(recordRepaymentsInput.shape.payments.description), /Every incoming payment/);
  });
});
