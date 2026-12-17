import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildMonthToDate,
  monthToDateFrom,
  partialPeriod,
  buildWaiting,
  resolveToday,
  sameDayIn,
  todayKey,
  weekStartKey,
} from "./month-to-date";
import { buildAccountBreakdown } from "./analytics.utils";
import { buildSpendingRows } from "./spending";

const food = { id: "cat-food", name: "Food", color: "#f00", icon: "utensils" };
const transport = { id: "cat-transport", name: "Transport", color: "#0f0", icon: "bus" };
const at = (day: string, amountOut: number, category = food, extra: Record<string, unknown> = {}) => ({
  id: `${day}-${amountOut}`,
  date: new Date(`${day}T00:00:00Z`),
  description: "x",
  amountOut,
  categoryId: category.id,
  category,
  ...extra,
});

describe("month to date", () => {
  it("takes today in Singapore, not UTC", () => {
    // 20:00 UTC on the 25th is 04:00 on the 26th in Singapore.
    assert.equal(todayKey(new Date("2026-11-25T20:00:00Z")), "2026-11-26");
    assert.equal(todayKey(new Date("2026-11-25T20:00:00Z"), "UTC"), "2026-11-25");
  });

  it("takes today in the given zone: 23:30 UTC on 16 Dec is 17 Dec in Singapore, still 16 Dec in New York", () => {
    const at = new Date("2026-12-16T23:30:00Z");
    assert.equal(todayKey(at, "Asia/Singapore"), "2026-12-17");
    assert.equal(todayKey(at, "America/New_York"), "2026-12-16");
    assert.equal(resolveToday(undefined, at, "Asia/Singapore"), "2026-12-17");
    assert.equal(resolveToday(undefined, at, "America/New_York"), "2026-12-16");
    // A date the client sent wins over the zone.
    assert.equal(resolveToday("2026-12-15", at, "Asia/Singapore"), "2026-12-15");
  });

  it("accepts only real dates for today", () => {
    assert.equal(resolveToday("2026-11-26"), "2026-11-26");
    assert.equal(resolveToday("2026-02-30", new Date("2026-11-25T20:00:00Z")), "2026-11-26");
    assert.equal(resolveToday(undefined, new Date("2026-11-25T20:00:00Z")), "2026-11-26");
  });

  it("finds Mondays and the same day in shorter months", () => {
    assert.equal(weekStartKey("2026-11-26"), "2026-11-23"); // Thursday
    assert.equal(weekStartKey("2026-11-23"), "2026-11-23"); // Monday
    assert.equal(weekStartKey("2026-11-01"), "2026-10-26"); // Sunday
    assert.equal(sameDayIn("2026-02", 31), "2026-02-28");
    assert.equal(sameDayIn("2026-10", 26), "2026-10-26");
    assert.equal(monthToDateFrom("2026-03-02"), "2026-02-01");
  });

  it("says how far a running period is, with no projection", () => {
    assert.deepEqual(partialPeriod("2026-11-01", "2026-11-30", "2026-11-10"), {
      asOf: "2026-11-10",
      elapsedDays: 10,
      totalDays: 30,
    });
    assert.equal(partialPeriod("2026-10-01", "2026-10-31", "2026-11-10"), null);
  });

  it("sums what is waiting for review today, this week and this month", () => {
    const waiting = buildWaiting(
      [
        at("2026-10-30", 99), // last month
        at("2026-11-02", 30),
        at("2026-11-23", 20, transport),
        at("2026-11-26", 15),
        { ...at("2026-11-25", 0), amountIn: 3000, amountOut: 0 },
      ],
      "2026-11-26",
    );
    assert.deepEqual(waiting, {
      count: 4,
      amountOut: 65,
      today: { count: 1, amountOut: 15 },
      week: { count: 3, amountOut: 35 },
    });
  });

  it("compares the month so far with last month to the same day", () => {
    const result = buildMonthToDate(
      [
        at("2026-10-05", 40),
        at("2026-10-26", 10, transport),
        at("2026-10-27", 500), // after the same day last month
        at("2026-11-02", 30),
        at("2026-11-23", 20, transport),
        at("2026-11-26", 15),
        at("2026-11-26", 999, food, { linkage: { type: "internal" } }),
        { ...at("2026-11-25", 0), amountIn: 3000, amountOut: 0 },
      ],
      "2026-11-26",
    );
    assert.equal(result.month, "2026-11");
    assert.equal(result.spent, 65);
    assert.equal(result.income, 3000);
    assert.equal(result.todaySpent, 15);
    assert.equal(result.weekStart, "2026-11-23");
    assert.equal(result.weekSpent, 35);
    assert.deepEqual(result.previous, {
      month: "2026-10",
      sameDay: "2026-10-26",
      spentSameDay: 50,
      spentTotal: 550,
      hasData: true,
    });
    assert.equal(result.change, 15);
    assert.equal("projected" in result, false);
    assert.deepEqual(
      result.categories.map((item) => [item.name, item.icon, item.spent, item.previousSameDay, item.previousTotal]),
      [
        ["Food", "utensils", 45, 40, 540],
        ["Transport", "bus", 20, 10, 10],
      ],
    );
  });

  it("totals this month's spending per account", () => {
    const uob = { id: "acc-uob", name: "UOB One Card", color: "#1d4ed8" };
    const result = buildMonthToDate(
      [
        at("2026-10-20", 500, food, { accountId: uob.id, account: uob }),
        at("2026-11-02", 30, food, { accountId: uob.id, account: uob }),
        at("2026-11-20", 12, transport, { accountId: uob.id, account: uob }),
        at("2026-11-21", 8),
        { ...at("2026-11-22", 0, food, { accountId: uob.id, account: uob }), amountIn: 100, amountOut: 0 },
      ],
      "2026-11-26",
    );
    assert.deepEqual(
      result.accounts.map((item) => [item.key, item.name, item.color, item.spent, item.transactionCount]),
      [
        ["acc-uob", "UOB One Card", "#1d4ed8", 42, 3],
        ["none", "No account", "#9ca3af", 8, 1],
      ],
    );
  });

  it("gives each account card last month's same days, what waits for review, its card and statement", () => {
    const uob = { id: "acc-uob", name: "UOB One Card", color: "#1d4ed8" };
    const dbs = { id: "acc-dbs", name: "DBS Multiplier", color: "#ec4899" };
    const on = (account: typeof uob, cardId?: string) => ({ accountId: account.id, account, ...(cardId ? { cardId } : {}) });
    const result = buildMonthToDate(
      [
        at("2026-10-10", 40, food, on(uob)),
        // After the 26th of October: not the same days.
        at("2026-10-28", 500, food, on(uob)),
        at("2026-11-02", 30, food, on(uob, "card-new")),
        at("2026-11-20", 12, food, on(uob, "card-new")),
        at("2026-11-21", 25, food, on(dbs)),
      ],
      "2026-11-26",
      {
        waiting: [
          at("2026-11-25", 9, food, on(uob, "card-new")),
          // Last month's waiting entry is not this month's.
          at("2026-10-25", 4, food, on(uob)),
        ],
        accountFacts: new Map([
          [
            uob.id,
            {
              type: "credit_card",
              cards: [
                { id: "card-old", last4: "1111" },
                { id: "card-new", last4: "4591" },
              ],
              statementCloses: "2026-12-06",
            },
          ],
        ]),
      },
    );
    assert.deepEqual(
      result.accounts.map((item) => [item.key, item.spent, item.previousSameDay, item.waiting, item.type, item.last4, item.statementCloses]),
      [
        ["acc-uob", 42, 40, { count: 1, amountOut: 9 }, "credit_card", "4591", "2026-12-06"],
        // Nothing last month (the apps show "New") and no facts loaded.
        ["acc-dbs", 25, 0, { count: 0, amountOut: 0 }, null, null, null],
      ],
    );
  });
});

describe("account grouping", () => {
  const savings = { id: "acc-1", name: "DBS Multiplier", color: "#111" };
  const credit = { id: "acc-2", name: "UOB Credit Card", color: "#222" };
  const rows = [
    at("2026-11-02", 30, food, { accountId: savings.id, account: savings }),
    at("2026-11-03", 50, food, {
      accountId: credit.id,
      account: credit,
      cardId: "card-1",
      card: { id: "card-1", last4: "4591", nickname: null, network: "visa" },
    }),
    at("2026-11-04", 5),
  ];

  it("groups by the Account model and by card", () => {
    assert.deepEqual(
      buildAccountBreakdown(rows).map((item) => [item.key, item.name, item.totalOut]),
      [
        ["acc-2", "UOB Credit Card", 50],
        ["acc-1", "DBS Multiplier", 30],
        ["none", "No account", 5],
      ],
    );
    assert.deepEqual(
      buildAccountBreakdown(rows, "card").map((item) => [item.name, item.color, item.totalOut]),
      [
        ["Visa ·· 4591", "#222", 50],
        ["No card", "#9ca3af", 35],
      ],
    );
  });

  it("gives the agent spending per account", () => {
    assert.deepEqual(buildSpendingRows(rows, { groupBy: "account", from: "2026-11-01", to: "2026-11-30" }), [
      { label: "UOB Credit Card", amount: 50 },
      { label: "DBS Multiplier", amount: 30 },
      { label: "No account", amount: 5 },
    ]);
  });
});
