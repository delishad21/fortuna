import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { analyticsRouter } from "./analytics.controller";
import { agentAnalyticsRouter } from "./agent-analytics.controller";
import { userTimeZone, userToday } from "../../lib/user-timezone";
import { loadMonthToDate } from "./month-to-date.service";

async function serve(db: PrismaClient) {
  const app = express();
  app.use(express.json());
  app.use((_request, _response, next) => void withDatabase(db, async () => next()));
  app.use("/api/analytics", analyticsRouter);
  app.use("/api/agent/analytics", agentAnalyticsRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const get = async (path: string, headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}${path}`, { headers });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { server, get };
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

async function seed(db: PrismaClient) {
  const user = await db.user.create({ data: { username: "daily-overview" } });
  await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
  const food = await db.category.create({ data: { userId: user.id, name: "Food", icon: "utensils" } });
  const bank = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", color: "#111111" } });
  const auto = await db.financialAccount.create({
    data: { userId: user.id, name: "Card ending 4591", autoCreated: true, autoCreatedFrom: "assistant entry (card 4591)" },
  });
  const row = (date: string, amountOut: number, extra: Record<string, unknown> = {}) =>
    db.transaction.create({
      data: {
        userId: user.id,
        date: day(date),
        description: `ROW ${date} ${amountOut}`,
        amountOut,
        categoryId: food.id,
        accountId: bank.id,
        entrySource: "statement",
        reconciled: true,
        ...extra,
      },
    });
  await row("2026-10-05", 40);
  await row("2026-10-20", 10);
  await row("2026-10-29", 500);
  await row("2026-11-02", 30);
  await row("2026-11-24", 20, {
    entrySource: "assistant",
    reconciled: false,
    reviewStatus: "to_review",
    reviewReasons: ["new_account"],
    accountId: auto.id,
    categoryId: null,
  });
  // Logged in an earlier month and never matched by a statement.
  await row("2026-09-12", 7, { entrySource: "manual", reconciled: false });
  return { user, bank, auto };
}

test("the daily dashboard, the running month in reports and the agent agree on month to date", () =>
  withChatDb(async (db) => {
    const { user, bank, auto } = await seed(db);
    await db.apiToken.create({
      data: { id: "mtdread01", userId: user.id, name: "mtd", secretHash: hashApiTokenSecret("mtdread01-secret"), scopes: ["analytics:read"] },
    });
    const { server, get } = await serve(db);
    try {
      const daily = await get(`/api/analytics/daily-overview?userId=${user.id}&today=2026-11-26`);
      assert.equal(daily.status, 200, JSON.stringify(daily.body));
      const mtd = daily.body.monthToDate;
      // Assistant entries make a user who hasn't chosen a daily tracker.
      assert.deepEqual(daily.body.workflow, { mode: "daily", chosen: false });
      // Only reviewed entries count; the $20 assistant entry still to review is waiting.
      assert.equal(mtd.spent, 30);
      assert.equal(mtd.weekSpent, 0);
      assert.equal(mtd.todaySpent, 0);
      assert.equal(mtd.previous.spentSameDay, 50);
      assert.equal(mtd.previous.spentTotal, 550);
      assert.equal("projected" in mtd, false);
      assert.deepEqual(mtd.waiting, {
        count: 1,
        amountOut: 20,
        today: { count: 0, amountOut: 0 },
        week: { count: 1, amountOut: 20 },
      });
      assert.deepEqual(mtd.categories.map((item: any) => [item.name, item.spent]), [["Food", 30]]);
      // Latest entries are reviewed ones only.
      assert.equal(daily.body.recent[0].entrySource, "statement");
      assert.equal(daily.body.recent[0].account.name, "DBS Multiplier");
      assert.ok(daily.body.recent.every((item: any) => item.reviewStatus === "reviewed"));
      // Its one entry waits for review, outside the ledger: not in its count or the uncategorized ones.
      assert.deepEqual(daily.body.attention.autoCreatedAccounts.map((item: any) => [item.id, item.transactionCount]), [[auto.id, 0]]);
      assert.equal(daily.body.attention.toReview, 1);
      assert.equal(daily.body.attention.uncategorizedCount, 0);
      assert.deepEqual(daily.body.attention.unreconciledPastMonths, { count: 1, months: [{ month: "2026-09", count: 1 }] });

      const agent = await get("/api/agent/analytics/month-to-date?today=2026-11-26", {
        Authorization: "Bearer pfa_mtdread01.mtdread01-secret",
      });
      assert.equal(agent.status, 200);
      assert.equal(agent.body.currency, "SGD");
      assert.deepEqual({ ...agent.body, currency: undefined }, { ...mtd, currency: undefined });
      assert.equal((await get("/api/agent/analytics/month-to-date?today=2026-13-01", {
        Authorization: "Bearer pfa_mtdread01.mtdread01-secret",
      })).status, 400);

      // The running month is analysed so far and compared with October to the same day.
      const report = await get(`/api/analytics/report?userId=${user.id}&today=2026-11-26&month=2026-11&groupBy=account`);
      assert.equal(report.status, 200, JSON.stringify(report.body));
      assert.equal(report.body.importedMonths[0], "2026-11");
      assert.equal(report.body.partial.elapsedDays, 26);
      assert.equal("projected" in report.body.partial, false);
      assert.deepEqual([report.body.period.from, report.body.period.to], ["2026-11-01", "2026-11-30"]);
      assert.equal(report.body.summary.totalOut, 30);
      assert.deepEqual(report.body.waiting, { count: 1, amountOut: 20, amountIn: 0 });
      assert.equal(report.body.previousPeriod.sameDays, true);
      assert.equal(report.body.previousPeriod.summary.totalOut, 50);
      // The pace chart's previous line runs the whole of October, past the same days.
      assert.deepEqual(report.body.previousPeriod.series.map((item: any) => [item.key, item.totalOut]), [["2026-10", 550]]);
      const byDay = await get(`/api/analytics/report?userId=${user.id}&today=2026-11-26&month=2026-11&interval=day`);
      assert.equal(byDay.body.timeSeries.length, 30);
      assert.equal(byDay.body.previousPeriod.series.length, 31);
      assert.equal(byDay.body.previousPeriod.series.find((item: any) => item.key === "2026-10-29").totalOut, 500);
      assert.deepEqual(report.body.breakdown.map((item: any) => [item.name, item.totalOut]), [["DBS Multiplier", 30]]);
      const filtered = await get(`/api/analytics/report?userId=${user.id}&today=2026-11-26&month=2026-11&accountId=${bank.id}`);
      assert.equal(filtered.body.summary.totalOut, 30);

      // Daily trackers' analytics open on the running month.
      const insights = await get(`/api/analytics/insights?userId=${user.id}&today=2026-11-26`);
      assert.equal(insights.body.selectedMonth, "2026-11");
      assert.equal(insights.body.monthlySummary.previousTotalOut, 50);
      assert.equal(insights.body.monthlySummary.totalOut, 30);
      assert.deepEqual(insights.body.waiting, { count: 1, amountOut: 20, amountIn: 0 });
      // The average is of the same days too (October to the 26th), never of whole months.
      assert.equal(insights.body.monthlySummary.threeMonthAverage, 50);
      assert.deepEqual(insights.body.monthlySummary.threeMonthMonths, ["2026-10"]);
      assert.deepEqual(
        insights.body.categoryChanges.map((item: any) => [item.name, item.previousTotalOut, item.totalOut]),
        [["Food", 50, 30]],
      );
      // Big Spendings: reviewed entries only, each as the Transactions list has it.
      assert.deepEqual(
        insights.body.bigSpendings.map((item: any) => [Number(item.amountOut), item.spent, item.newMerchant, item.unusuallyLarge]),
        [[30, 30, true, false]],
      );
      assert.equal(insights.body.bigSpendings[0].account.name, "DBS Multiplier");
      assert.ok(insights.body.bigSpendings[0].statementStatus);
      assert.deepEqual(insights.body.bigSpendings[0].linkedTransactions, { reimburses: [], reimbursedBy: [] });
      // Older app builds read the same entries as worthALook.
      assert.deepEqual(insights.body.worthALook.map((item: any) => [item.id, item.amountOut]), [[insights.body.bigSpendings[0].id, 30]]);

      // Reviewing the entry moves it from waiting into the totals.
      await db.transaction.updateMany({ where: { userId: user.id, reviewStatus: "to_review" }, data: { reviewStatus: "reviewed" } });
      const reviewed = (await get(`/api/analytics/daily-overview?userId=${user.id}&today=2026-11-26`)).body.monthToDate;
      assert.equal(reviewed.spent, 50);
      assert.equal(reviewed.waiting.count, 0);
      assert.equal(reviewed.waiting.amountOut, 0);
      await db.transaction.updateMany({ where: { userId: user.id, entrySource: "assistant" }, data: { reviewStatus: "to_review" } });

      // The statement dashboard still leads with the last completed month.
      const statements = await get(`/api/analytics/dashboard-overview?userId=${user.id}&today=2026-11-26`);
      assert.equal(statements.body.selectedMonth, "2026-10");
      assert.equal(statements.body.latestStatementMonth, "2026-11");

      await db.userSettings.update({ where: { userId: user.id }, data: { workflowMode: "statements" } });
      const chosen = await get(`/api/analytics/daily-overview?userId=${user.id}&today=2026-11-26`);
      assert.deepEqual(chosen.body.workflow, { mode: "statements", chosen: true });
    } finally {
      server.close();
    }
  }));

test("the daily dashboard's account cards come with last month, waiting, card digits and the statement close", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: "account-cards" } });
    await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
    const food = await db.category.create({ data: { userId: user.id, name: "Food" } });
    const uob = await db.financialAccount.create({ data: { userId: user.id, name: "UOB Credit Card", type: "credit_card", color: "#3b82f6" } });
    const dbs = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", color: "#ec4899" } });
    const card = await db.card.create({ data: { userId: user.id, accountId: uob.id, last4: "4591" } });
    // Statements closing on the 6th: the October one is in, so the next closes ~6 Nov, already past on the 26th.
    await db.statementPeriod.create({
      data: { userId: user.id, accountId: uob.id, closingDate: day("2026-10-06"), basis: "statement_date" },
    });
    const row = (date: string, amountOut: number, accountId: string, extra: Record<string, unknown> = {}) =>
      db.transaction.create({
        data: { userId: user.id, date: day(date), description: `ROW ${date}`, amountOut, categoryId: food.id, accountId, entrySource: "manual", ...extra },
      });
    await row("2026-10-03", 80, uob.id, { cardId: card.id });
    await row("2026-10-29", 300, uob.id);
    await row("2026-11-04", 60, uob.id, { cardId: card.id });
    await row("2026-11-12", 25, dbs.id);
    // Half of it is owed back: only $20 is the user's own.
    await row("2026-11-14", 40, uob.id, { reimbursable: true, reimbursableAmount: 20 });
    await row("2026-11-20", 15, uob.id, { reviewStatus: "to_review", reviewReasons: ["new_account"] });
    const { server, get } = await serve(db);
    try {
      const daily = await get(`/api/analytics/daily-overview?userId=${user.id}&today=2026-11-26`);
      assert.equal(daily.status, 200, JSON.stringify(daily.body));
      assert.deepEqual(
        daily.body.monthToDate.accounts.map((item: any) => [
          item.name,
          item.spent,
          item.previousSameDay,
          item.waiting,
          item.type,
          item.last4,
          item.statementCloses,
        ]),
        [
          ["UOB Credit Card", 80, 80, { count: 1, amountOut: 15 }, "credit_card", "4591", "2026-12-06"],
          ["DBS Multiplier", 25, 0, { count: 0, amountOut: 0 }, "other", null, null],
        ],
      );
    } finally {
      server.close();
    }
  }));

test("today is the user's: 23:30 UTC on 16 Dec is 17 Dec in Singapore and still 16 Dec in New York", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: "time-zone" } });
    const food = await db.category.create({ data: { userId: user.id, name: "Food" } });
    for (const [date, amountOut] of [["2026-12-16", 5], ["2026-12-17", 12]] as const)
      await db.transaction.create({
        data: { userId: user.id, date: day(date), description: `ROW ${date}`, amountOut, categoryId: food.id, entrySource: "manual" },
      });
    const at = new Date("2026-12-16T23:30:00.000Z");
    await withDatabase(db, async () => {
      // No settings yet: Singapore.
      assert.equal(await userTimeZone(user.id), "Asia/Singapore");
      assert.equal(await userToday(user.id, undefined, at), "2026-12-17");
      assert.equal((await loadMonthToDate(user.id, await userToday(user.id, undefined, at))).todaySpent, 12);

      await db.userSettings.create({ data: { userId: user.id, timezone: "America/New_York" } });
      assert.equal(await userToday(user.id, undefined, at), "2026-12-16");
      assert.equal((await loadMonthToDate(user.id, await userToday(user.id, undefined, at))).todaySpent, 5);
      // A date the app sends still wins.
      assert.equal(await userToday(user.id, "2026-12-17", at), "2026-12-17");

      // An unknown zone falls back to Singapore.
      await db.userSettings.update({ where: { userId: user.id }, data: { timezone: "Mars/Olympus" } });
      assert.equal(await userTimeZone(user.id), "Asia/Singapore");
    });
  }));

test("statement-coverage gives the dashboard-review coverage, and the overview its account and card", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: "statement-coverage" } });
    await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
    const food = await db.category.create({ data: { userId: user.id, name: "Food" } });
    const uob = await db.financialAccount.create({ data: { userId: user.id, name: "UOB Credit Card", color: "#3b82f6" } });
    const dbs = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", color: "#ec4899" } });
    const card = await db.card.create({ data: { userId: user.id, accountId: uob.id, last4: "4591" } });
    const row = (date: string, amountOut: number, accountId: string, extra: Record<string, unknown> = {}) =>
      db.transaction.create({
        data: { userId: user.id, date: day(date), description: `ROW ${date}`, amountOut, categoryId: food.id, accountId, entrySource: "statement", ...extra },
      });
    await row("2026-08-20", 40, uob.id, { cardId: card.id, metadata: { page: 1 } });
    await row("2026-10-20", 25, uob.id, { cardId: card.id });
    await row("2026-10-21", 12, dbs.id);
    // Not from a statement: it doesn't fill a gap in the coverage.
    await row("2026-09-18", 9, uob.id, { entrySource: "assistant" });
    const { server, get } = await serve(db);
    try {
      const review = await get(`/api/analytics/dashboard-review?userId=${user.id}`);
      const coverage = await get(`/api/analytics/statement-coverage?userId=${user.id}`);
      assert.equal(coverage.status, 200);
      assert.deepEqual(coverage.body.coverage, review.body.coverage);
      const uobCoverage = coverage.body.coverage.accounts.find((account: any) => account.label === "UOB Credit Card");
      assert.deepEqual(uobCoverage.missingMonths, ["2026-09"]);

      const overview = await get(`/api/analytics/dashboard-overview?userId=${user.id}&today=2026-11-26&month=2026-10`);
      assert.deepEqual(
        overview.body.largestExpenses.map((tx: any) => [tx.amountOut, tx.account?.name, tx.card?.last4 ?? null, tx.category?.name]),
        [[25, "UOB Credit Card", "4591", "Food"], [12, "DBS Multiplier", null, "Food"]],
      );
    } finally {
      server.close();
    }
  }));
