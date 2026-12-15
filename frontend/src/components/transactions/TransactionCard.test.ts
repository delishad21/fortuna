import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getTransactionCardPrimaryClickAction, isInternalDetail } from "./TransactionCard";

describe("getTransactionCardPrimaryClickAction", () => {
  it("toggles selection instead of expanding when a selection toggle is available", () => {
    assert.equal(
      getTransactionCardPrimaryClickAction({ hasSelectionToggle: true }),
      "toggle-selection",
    );
  });

  it("expands the card when no selection toggle is available", () => {
    assert.equal(
      getTransactionCardPrimaryClickAction({ hasSelectionToggle: false }),
      "toggle-expansion",
    );
  });
});

describe("isInternalDetail", () => {
  it("hides ids and nested data from a transaction's details", () => {
    assert.equal(isInternalDetail("messageId", "18f2a9c0d1"), true);
    assert.equal(isInternalDetail("splitFromTransactionId", "abc"), true);
    assert.equal(isInternalDetail("classification", { decidedBy: "rule" }), true);
    assert.equal(isInternalDetail("time", "12:41"), false);
    assert.equal(isInternalDetail("merchant", "GrabFood"), false);
  });
});
