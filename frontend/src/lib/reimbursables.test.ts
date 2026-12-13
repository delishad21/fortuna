import { test } from "node:test";
import assert from "node:assert/strict";
import { flagFromRow, reimbursementInput } from "./reimbursables";

test("full by default, optional amount and note", () => {
  assert.deepEqual(reimbursementInput("", ""), { amount: undefined, note: null });
  assert.deepEqual(reimbursementInput("5.20", " Sam "), { amount: 5.2, note: "Sam" });
  for (const amount of ["0", "-1", "11", "0.001", "abc"]) assert.throws(() => reimbursementInput(amount, "", 10));
});

test("reads an expense without requiring a note", () => {
  assert.equal(flagFromRow({ reimbursable: false }), null);
  assert.equal(flagFromRow({ reimbursable: true, amountOut: 25 })?.owed, 25);
  assert.deepEqual(flagFromRow({ reimbursable: true, reimbursableAmount: "5.50" }), { owed: 5.5, note: null, resolvedAt: null });
});
