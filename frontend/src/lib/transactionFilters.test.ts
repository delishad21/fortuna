import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_TX_FILTERS,
  activePreset,
  amountLabel,
  pageOfOffset,
  parseTxFilters,
  periodLabel,
  periodPresets,
  summaryParts,
  transactionsHref,
  txFilterChips,
  txFilterCount,
  txFilterParams,
  txFilterSearch,
  txListQuery,
  type TxFilterLookups,
  type TxFilters,
} from "./transactionFilters";

const lookups: TxFilterLookups = {
  accounts: [
    { id: "uob", name: "UOB Credit Card", color: "#3b82f6", cards: [{ id: "visa", last4: "4591", network: "visa" }] },
    { id: "sg", name: "SimplyGo (UOB Credit Card)", color: "#0B3D91", cards: [] },
  ],
  categories: [
    { id: "food", name: "Food", color: "#123456" },
    { id: "tech", name: "Tech", color: "#abcdef" },
  ],
};

const filters = (over: Partial<TxFilters> = {}): TxFilters => ({ ...EMPTY_TX_FILTERS, ...over });

test("the URL's filters round-trip, defaults left out", () => {
  const all = filters({
    q: "grab",
    account: "uob",
    card: "visa",
    month: "2026-12",
    categories: ["food", "tech"],
    type: "expense",
    source: "email",
    review: "all",
    statement: "waiting",
    min: "10",
    max: "50.5",
    order: "asc",
  });
  const search = txFilterSearch(all, { page: 3, entry: "tx1" });
  assert.equal(
    search,
    "?q=grab&account=uob&card=visa&month=2026-12&category=food%2Ctech&type=expense&source=email&review=all&statement=waiting&min=10&max=50.5&order=asc&page=3&entry=tx1",
  );
  assert.deepEqual(parseTxFilters(new URLSearchParams(search)), all);
  // Defaults aren't written: the plain list is a plain URL.
  assert.equal(transactionsHref(), "/transactions");
  assert.equal(transactionsHref({}, { entry: "tx1", page: 1 }), "/transactions?entry=tx1");
  assert.deepEqual(txFilterParams(filters({ review: "reviewed", order: "desc" })), {});
});

test("bad values in the URL fall back to no filter", () => {
  const parsed = parseTxFilters({
    month: "2026-13",
    from: "yesterday",
    to: "2026-12-31",
    type: "gift",
    source: "fax",
    review: "maybe",
    min: "-5",
    max: "abc",
    category: "food,,food, tech",
    order: "sideways",
  });
  assert.equal(parsed.month, "");
  assert.equal(parsed.from, "");
  assert.equal(parsed.to, "2026-12-31");
  assert.equal(parsed.type, "");
  assert.equal(parsed.source, "");
  assert.equal(parsed.review, "reviewed");
  assert.equal(parsed.min, "");
  assert.equal(parsed.max, "");
  assert.deepEqual(parsed.categories, ["food", "tech"]);
  assert.equal(parsed.order, "desc");
  // A month wins over a range.
  assert.deepEqual(
    [parseTxFilters({ month: "2026-12", from: "2026-01-01", to: "2026-02-01" })].map(({ month, from, to }) => ({ month, from, to })),
    [{ month: "2026-12", from: "", to: "" }],
  );
});

test("chips name accounts, cards and categories, and each removes only itself", () => {
  const set = filters({ account: "uob", card: "visa", month: "2026-12", categories: ["food", "uncategorized"], min: "10", type: "expense", review: "all" });
  const chips = txFilterChips(set, lookups);
  assert.deepEqual(
    chips.map((chip) => chip.label),
    ["UOB Credit Card ••4591", "December 2026", "Food", "Uncategorized", "$10 or more", "Expense", "Reviewed and to review"],
  );
  assert.equal(chips[0].color, "#3b82f6");
  assert.deepEqual(chips.find((chip) => chip.key === "category:food")?.without, { categories: ["uncategorized"] });
  assert.deepEqual(chips[0].without, { account: "", card: "" });
  // The SimplyGo account is its own account, not the UOB card.
  assert.deepEqual(txFilterChips(filters({ account: "sg" }), lookups).map((chip) => chip.label), ["SimplyGo (UOB Credit Card)"]);
  assert.deepEqual(txFilterChips(filters({ card: "none" }), lookups).map((chip) => chip.label), ["No card"]);
  // Nothing on, nothing shown; search has its own box.
  assert.deepEqual(txFilterChips(filters({ q: "grab" }), lookups), []);
  assert.equal(txFilterCount(set), 6);
  assert.equal(txFilterCount(filters({ q: "grab" })), 0);
});

test("labels for periods and amounts", () => {
  assert.equal(periodLabel({ month: "", from: "2026-12-01", to: "2026-12-15" }), "1 Dec 2026 – 15 Dec 2026");
  assert.equal(periodLabel({ month: "", from: "2026-12-01", to: "" }), "From 1 Dec 2026");
  assert.equal(periodLabel({ month: "", from: "", to: "2026-12-01" }), "Until 1 Dec 2026");
  assert.equal(periodLabel({ month: "", from: "", to: "" }), "");
  assert.equal(amountLabel({ min: "1", max: "50" }), "$1 – $50");
  assert.equal(amountLabel({ min: "", max: "1250.5" }), "Up to $1,250.5");
});

test("period presets and which one is on", () => {
  const presets = periodPresets("2026-12-17");
  assert.deepEqual(
    presets.map((preset) => [preset.label, preset.patch.month, preset.patch.from, preset.patch.to]),
    [
      ["This month", "2026-12", "", ""],
      ["Last month", "2026-11", "", ""],
      ["Last 3 months", "", "2026-10-01", "2026-12-17"],
      ["This year", "", "2026-01-01", "2026-12-17"],
      ["All time", "", "", ""],
    ],
  );
  assert.equal(periodPresets("2027-01-05")[1].patch.month, "2026-12");
  assert.equal(activePreset({ month: "2026-11", from: "", to: "" }, "2026-12-17"), "last-month");
  assert.equal(activePreset({ month: "2026-06", from: "", to: "" }, "2026-12-17"), null);
});

test("the list query sends ids, days and amounts", () => {
  const query = txListQuery(filters({ account: "uob", month: "2026-02", categories: ["food"], type: "internal", source: "simplygo", min: "5" }));
  assert.equal(query.accountId, "uob");
  assert.equal(query.cardId, undefined);
  assert.equal(query.from, "2026-02-01");
  assert.equal(query.to, "2026-02-28");
  assert.deepEqual(query.categoryIds, ["food"]);
  assert.equal(query.entryType, "internal");
  assert.equal(query.origin, "simplygo");
  assert.equal(query.minAmount, 5);
  assert.equal(query.reviewStatus, "reviewed");
});

test("the summary line and the page an entry is on", () => {
  assert.deepEqual(summaryParts({ count: 7188, totalOut: 243961.52, totalIn: 257645.09 }), [
    "7,188 transactions",
    "$243,961.52 out",
    "$257,645.09 in",
  ]);
  assert.deepEqual(summaryParts({ count: 1, totalOut: 594.29, totalIn: 0 }), ["1 transaction", "$594.29 out", "$0.00 in"]);
  // The user's own spending (the dashboard's figure) when part of the money out isn't theirs.
  assert.deepEqual(summaryParts({ count: 23, totalOut: 649.78, totalIn: 0, ownSpending: 594.29 }), [
    "23 transactions",
    "$649.78 out",
    "$594.29 your spending",
    "$0.00 in",
  ]);
  assert.deepEqual(summaryParts({ count: 1, totalOut: 594.29, totalIn: 0, ownSpending: 594.29 }), ["1 transaction", "$594.29 out", "$0.00 in"]);
  assert.equal(pageOfOffset(0, 20), 1);
  assert.equal(pageOfOffset(19, 20), 1);
  assert.equal(pageOfOffset(20, 20), 2);
  assert.equal(pageOfOffset(45, 20), 3);
});
