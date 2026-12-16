import { test } from "node:test";
import assert from "node:assert/strict";
import { formatOriginal, originalAmountText, parseSgdAmount, questionEstimate, sgdAmountNote, stagedRowOriginal } from "./foreignAmounts";

test("original amounts read like the bank shows them", () => {
  assert.equal(formatOriginal("JPY", 1030), "JPY 1,030");
  assert.equal(formatOriginal("HKD", "32.5"), "HKD 32.50");
  assert.equal(originalAmountText({ originalCurrency: null, originalAmount: null }), null);
});

test("an SGD amount is read from what was typed, and the estimate from the question", () => {
  assert.equal(parseSgdAmount("8.28"), 8.28);
  assert.equal(parseSgdAmount("S$1,234.5"), 1234.5);
  assert.equal(parseSgdAmount("8.288"), null);
  assert.equal(parseSgdAmount("0"), null);
  assert.equal(questionEstimate({ context: { estimate: 6.24 } }), 6.24);
  assert.equal(questionEstimate({ context: { estimate: null } }), null);
});

test("the note says where the SGD amount came from", () => {
  assert.match(sgdAmountNote({ originalCurrency: "JPY", sgdAmountStatus: "missing" })!, /nothing in JPY/);
  assert.equal(
    sgdAmountNote({
      originalCurrency: "JPY",
      sgdAmountStatus: "estimated",
      sgdEstimate: { amount: 6.2, rate: 0.008, samples: 3, from: "2026-11-30", to: "2026-12-09", at: "" },
    }),
    "Estimated from 3 of your JPY transactions (2026-11-30 to 2026-12-09).",
  );
  assert.equal(sgdAmountNote({ originalCurrency: "HKD", sgdAmountStatus: "known", sgdAmountSource: "app" }), "SGD amount from the bank's app.");
  assert.equal(sgdAmountNote({ originalCurrency: null }), null);
});

test("a staged row's foreign amount comes from its fields or its parsed metadata", () => {
  assert.equal(stagedRowOriginal({ metadata: { foreignCurrency: "usd", foreignAmount: "30.12" } }), "USD 30.12");
  assert.equal(stagedRowOriginal({ originalCurrency: "JPY", originalAmount: 1030 }), "JPY 1,030");
  // Blank parser columns and the row's own currency are not foreign amounts.
  assert.equal(stagedRowOriginal({ metadata: { foreignCurrency: "", foreignAmount: "" } }), null);
  assert.equal(stagedRowOriginal({ currency: "SGD", metadata: { foreignCurrency: "SGD", foreignAmount: 5 } }), null);
});
