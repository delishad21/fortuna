import assert from "node:assert/strict";
import test from "node:test";
import { formatAmountCell, parseAmountCell } from "./amountCell";

test("an amount cell shows two decimals and thousands separators", () => {
  assert.equal(formatAmountCell("8.9"), "8.90");
  assert.equal(formatAmountCell("128"), "128.00");
  assert.equal(formatAmountCell("47.9"), "47.90");
  assert.equal(formatAmountCell("1234.5"), "1,234.50");
  assert.equal(formatAmountCell("1,234.5"), "1,234.50");
  assert.equal(formatAmountCell(""), "");
  assert.equal(formatAmountCell("abc"), "abc");
});

test("an amount cell reads what was typed", () => {
  assert.equal(parseAmountCell("8.90"), 8.9);
  assert.equal(parseAmountCell("1,234.50"), 1234.5);
  assert.equal(parseAmountCell(" "), undefined);
  assert.equal(parseAmountCell("abc"), 0);
});
