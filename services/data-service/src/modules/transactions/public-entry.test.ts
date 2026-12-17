import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { publicEntry } from "./assistant-entries.service";

const row = (metadata: Record<string, unknown>) =>
  ({
    id: "tx-1",
    externalId: null,
    date: new Date("2026-12-17T00:00:00.000Z"),
    description: "GRAB",
    label: null,
    amountIn: null,
    amountOut: null,
    currency: "SGD",
    originalCurrency: null,
    originalAmount: null,
    category: { id: "cat", name: "Tech", color: "#000", icon: null },
    metadata,
    questions: null,
    reimbursable: false,
    createdAt: new Date("2026-12-17T01:00:00.000Z"),
    updatedAt: new Date("2026-12-17T01:00:00.000Z"),
  }) as unknown as Parameters<typeof publicEntry>[0];

describe("publicEntry", () => {
  it("sends the user's edits as the transactions endpoint keeps them, for To review's \"you changed it\"", () => {
    const at = "2026-12-14T05:27:37.372Z";
    assert.deepEqual(publicEntry(row({ userEdits: { fields: ["category", "label"], at } })).userEdits, {
      fields: ["category", "label"],
      at,
    });
    assert.equal(publicEntry(row({})).userEdits, null);
    assert.equal(publicEntry(row({ userEdits: { fields: [] } })).userEdits, null);
  });
});
