import { test } from "node:test";
import assert from "node:assert/strict";
import { accountChange, accountChangeText, accountHasList, accountKind } from "./accountCards";

test("an account card's change against the same days of last month", () => {
  // Less spending is good, more is bad.
  assert.deepEqual(accountChange(594.29, 852.62), { kind: "down", percent: "30%", good: true });
  assert.deepEqual(accountChange(120, 100), { kind: "up", percent: "20%", good: false });
  assert.equal(accountChangeText(accountChange(594.29, 852.62)!), "↘ 30%");
  assert.equal(accountChangeText(accountChange(120, 100)!), "↗ 20%");
  // Nothing then: new. Nothing either month: no line.
  assert.deepEqual(accountChange(519.5, 0), { kind: "new" });
  assert.equal(accountChangeText({ kind: "new" }), "New");
  assert.equal(accountChange(0, 0), null);
  // An older server sends no previous figure.
  assert.equal(accountChange(10, undefined), null);
  assert.deepEqual(accountChange(100.2, 100), { kind: "same" });
  assert.deepEqual(accountChange(5000, 1), { kind: "up", percent: ">999%", good: false });
});

test("an account card's icon and list", () => {
  assert.equal(accountKind("SimplyGo (UOB Credit Card)", "credit_card"), "transit");
  assert.equal(accountKind("UOB Credit Card", "credit_card"), "card");
  assert.equal(accountKind("OCBC", "savings"), "bank");
  assert.equal(accountKind("Paylah", "other"), "wallet");
  assert.equal(accountHasList({ key: "none" }), false);
  assert.equal(accountHasList({ key: "acc-1" }), true);
});
