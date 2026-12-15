import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_COLUMN_WIDTHS, MIN_COLUMN_WIDTHS, fitColumnWidths } from "./config/columns";

const total = (widths: Record<string, number>) => Object.values(widths).reduce((sum, width) => sum + width, 0);

test("keeps the widths when the table has room", () => {
  assert.equal(fitColumnWidths(DEFAULT_COLUMN_WIDTHS, 1400), DEFAULT_COLUMN_WIDTHS);
  assert.equal(fitColumnWidths(DEFAULT_COLUMN_WIDTHS, 0), DEFAULT_COLUMN_WIDTHS);
});

test("shrinks the description first so In and Out stay in view", () => {
  // To review at 1440 px: about 1,070 px beside the sidebar.
  const fitted = fitColumnWidths(DEFAULT_COLUMN_WIDTHS, 1070);
  assert.equal(total(fitted), 1070);
  assert.equal(fitted.amountIn, DEFAULT_COLUMN_WIDTHS.amountIn);
  assert.equal(fitted.amountOut, DEFAULT_COLUMN_WIDTHS.amountOut);
  // 130 px too wide: the description gives 110 (down to its minimum), the label 20.
  assert.equal(fitted.description, MIN_COLUMN_WIDTHS.description);
  assert.equal(fitted.label, DEFAULT_COLUMN_WIDTHS.label - 20);
  assert.equal(fitted.category, DEFAULT_COLUMN_WIDTHS.category);
});

test("goes no lower than each column's minimum", () => {
  const fitted = fitColumnWidths(DEFAULT_COLUMN_WIDTHS, 600);
  assert.equal(fitted.description, MIN_COLUMN_WIDTHS.description);
  assert.equal(fitted.label, MIN_COLUMN_WIDTHS.label);
  assert.equal(fitted.category, MIN_COLUMN_WIDTHS.category);
  assert.equal(fitted.date, MIN_COLUMN_WIDTHS.date);
  assert.equal(fitted.amountOut, DEFAULT_COLUMN_WIDTHS.amountOut);
});
