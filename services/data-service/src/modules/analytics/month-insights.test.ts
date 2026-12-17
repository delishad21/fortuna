import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildBigSpendings, buildCategoryChanges, entriesBefore } from "./month-insights";

const food = { id: "cat-food", name: "Food", color: "#f00", icon: "utensils" };
const travel = { id: "cat-travel", name: "Travel", color: "#00f", icon: "plane" };
const tech = { id: "cat-tech", name: "Tech", color: "#0f0", icon: "laptop" };
const at = (day: string, amountOut: number, label: string, category: { id: string; name: string; color: string; icon?: string } = food, extra: Record<string, unknown> = {}) => ({
  id: `${day}-${label}-${amountOut}`,
  date: new Date(`${day}T00:00:00Z`),
  description: label.toUpperCase(),
  label,
  amountOut,
  categoryId: category.id,
  category,
  ...extra,
});

describe("month insights", () => {
  it("lists every category spent on in either month, largest change first", () => {
    const changes = buildCategoryChanges(
      [at("2026-12-02", 40, "Cafe"), at("2026-12-03", 300, "Laptop stand", tech)],
      [at("2026-11-02", 100, "Cafe"), at("2026-11-04", 500, "Flight", travel)],
    );
    assert.deepEqual(
      changes.map((item) => [item.name, item.previousTotalOut, item.totalOut, item.delta, item.percentDelta, item.icon]),
      [
        ["Travel", 500, 0, -500, -100, "plane"],
        ["Tech", 0, 300, 300, null, "laptop"],
        ["Food", 100, 40, -60, -60, "utensils"],
      ],
    );
  });

  it("has no changes without a previous month", () => {
    assert.deepEqual(buildCategoryChanges([at("2026-12-02", 40, "Cafe")], null), []);
  });

  it("leaves out categories with no spending in either month", () => {
    const salary = { id: "cat-salary", name: "Salary", color: "#999" };
    const changes = buildCategoryChanges(
      [at("2026-12-01", 0, "Salary", salary, { amountIn: 5000 }), at("2026-12-02", 40, "Cafe")],
      [at("2026-11-01", 0, "Salary", salary, { amountIn: 5000 }), at("2026-11-02", 40, "Cafe")],
    );
    assert.deepEqual(changes.map((item) => item.name), ["Food"]);
  });

  it("lists the month's largest spending, largest first, tagged new merchant and unusually large", () => {
    const earlier = [at("2026-11-02", 5, "Kopi"), at("2026-10-10", 20, "Grocer")];
    const month = [
      at("2026-12-01", 5, "Kopi"),
      at("2026-12-03", 12, "Bakery"),
      at("2026-12-09", 80, "Bakery"),
      at("2026-12-04", 900, "Sofa"),
      at("2026-12-05", 600, "Grocer"),
      at("2026-12-06", 0, "Refund shop", food, { amountIn: 30 }),
      ...Array.from({ length: 8 }, (_, index) => at(`2026-12-${10 + index}`, 5, "Kopi")),
    ];
    const rows = buildBigSpendings(month, earlier, 4);
    assert.deepEqual(
      rows.map((row) => [row.label, row.amountOut, row.newMerchant, row.unusuallyLarge]),
      [
        ["Sofa", 900, true, true],
        ["Grocer", 600, false, true],
        // The second visit to a new merchant: not new any more.
        ["Bakery", 80, false, false],
        ["Bakery", 12, true, false],
      ],
    );
  });

  it("counts what the month's spending counts: no transfers, reimbursements or repaid amounts", () => {
    const internal = { id: "cat-internal", name: "Internal", color: "#999" };
    const rows = buildBigSpendings(
      [
        at("2026-12-01", 2000, "To savings", internal, { linkage: { type: "internal" } }),
        at("2026-12-02", 0, "Paid back", food, { amountIn: 150, linkage: { type: "reimbursement" } }),
        at("2026-12-03", 300, "Dinner for four", food, {
          linkage: { type: "reimbursed", reimbursedByAllocations: [{ transactionId: "x", amount: 225 }] },
        }),
        at("2026-12-04", 120, "Concert", food, { reimbursable: true, reimbursableAmount: 120 }),
        at("2026-12-05", 90, "Shoes"),
      ],
      [],
    );
    assert.deepEqual(rows.map((row) => [row.label, row.amountOut]), [["Shoes", 90], ["Dinner for four", 75]]);
  });

  it("calls nothing new without earlier entries, and keeps small months free of large ones", () => {
    const rows = buildBigSpendings([at("2026-12-01", 200, "Shoes"), at("2026-12-02", 5, "Kopi")], []);
    assert.deepEqual(rows.map((row) => [row.label, row.newMerchant, row.unusuallyLarge]), [["Shoes", false, false], ["Kopi", false, false]]);
  });

  it("finds the entries before a month", () => {
    const rows = entriesBefore([at("2026-11-30", 1, "a"), at("2026-12-01", 1, "b"), at("2027-01-01", 1, "c")], "2026-12");
    assert.deepEqual(rows.map((row) => row.label), ["a"]);
  });
});
