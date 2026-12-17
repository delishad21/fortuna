import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { beforeEntryWhere, categoryWhere, parseListFilters } from "./transaction-filters";
import { TransactionService } from "./transactions.service";
import { transactionRouter } from "./transactions.controller";
import { loadMonthToDate } from "../analytics/month-to-date.service";

/**
 * The Transactions list's filters beyond the columns (account, card, several
 * categories, type, origin), the summary over every page, and where an entry
 * sits in the filtered list (the web's and phone's `entry=` links).
 */

test("parses the account, card, type and origin filters, dropping unknown values", () => {
  assert.deepEqual(parseListFilters({ accountId: " acc1 ", cardId: "card1", type: "internal", origin: "email" }), {
    accountId: "acc1",
    cardId: "card1",
    entryType: "internal",
    origin: "email",
  });
  assert.deepEqual(parseListFilters({ entryType: "expense", origin: "fax", type: "nope" }), {
    accountId: undefined,
    cardId: undefined,
    entryType: "expense",
    origin: undefined,
  });
  assert.deepEqual(parseListFilters(undefined), {
    accountId: undefined,
    cardId: undefined,
    entryType: undefined,
    origin: undefined,
  });
});

test("uncategorized in the category filter means no category", () => {
  assert.equal(categoryWhere([]), null);
  assert.deepEqual(categoryWhere(["a", "b"]), { categoryId: { in: ["a", "b"] } });
  assert.deepEqual(categoryWhere(["uncategorized"]), { categoryId: null });
  assert.deepEqual(categoryWhere(["a", "__uncategorized__"]), { OR: [{ categoryId: { in: ["a"] } }, { categoryId: null }] });
});

test("rows before an entry follow the list's order: date, then id", () => {
  const entry = { id: "m", date: new Date("2026-12-05") };
  assert.deepEqual(beforeEntryWhere(entry), {
    OR: [{ date: { gt: entry.date } }, { date: entry.date, id: { gt: "m" } }],
  });
  assert.deepEqual(beforeEntryWhere(entry, "asc"), {
    OR: [{ date: { lt: entry.date } }, { date: entry.date, id: { lt: "m" } }],
  });
});

async function seed(db: PrismaClient) {
  const owner = await db.user.create({ data: { username: `tx-filters-${Date.now()}-${Math.random()}` } });
  await db.userSettings.create({ data: { userId: owner.id, currency: "SGD" } });
  // Two accounts on the same card number: the bank's card and SimplyGo's.
  const uob = await db.financialAccount.create({ data: { userId: owner.id, name: "UOB Credit Card", type: "credit_card", color: "#3b82f6" } });
  const simplygo = await db.financialAccount.create({
    data: { userId: owner.id, name: "SimplyGo (UOB Credit Card)", type: "credit_card", color: "#0B3D91" },
  });
  const visa = await db.card.create({ data: { userId: owner.id, accountId: uob.id, last4: "4591", network: "visa" } });
  const food = await db.category.create({ data: { userId: owner.id, name: "Food", color: "#123456" } });
  const transport = await db.category.create({ data: { userId: owner.id, name: "Transport", color: "#654321" } });
  const tech = await db.category.create({ data: { userId: owner.id, name: "Tech", color: "#abcdef" } });
  return { owner, uob, simplygo, visa, food, transport, tech };
}

function row(db: PrismaClient, userId: string, data: Record<string, unknown>) {
  return db.transaction.create({
    data: { userId, currency: "SGD", entrySource: "statement", reconciled: true, ...data } as never,
  });
}

const ids = (rows: Array<{ id: string }>) => rows.map((tx) => tx.id).sort();

test("filters by account, card and several categories, and sums every page", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { owner, uob, simplygo, visa, food, transport, tech } = await seed(db);
      const userId = owner.id;
      const lunch = await row(db, userId, { date: new Date("2026-12-05"), description: "LUNCH", amountOut: 12.5, categoryId: food.id, accountId: uob.id, cardId: visa.id });
      const statementLunch = await row(db, userId, { date: new Date("2026-12-06"), description: "DINNER", amountOut: 30, categoryId: food.id, accountId: uob.id });
      const laptop = await row(db, userId, { date: new Date("2026-12-07"), description: "LAPTOP", amountOut: 1500, categoryId: tech.id, accountId: uob.id, cardId: visa.id });
      const bus = await row(db, userId, {
        date: new Date("2026-12-07"),
        description: "SimplyGo: Bus",
        amountOut: 1.8,
        categoryId: transport.id,
        accountId: simplygo.id,
        entrySource: "assistant",
        externalId: "simplygo:history:abc",
      });
      const refund = await row(db, userId, { date: new Date("2026-12-08"), description: "REFUND", amountIn: 20, categoryId: food.id, accountId: uob.id });
      const billPaid = await row(db, userId, {
        date: new Date("2026-12-09"),
        description: "BILL PAYMENT",
        amountIn: 500,
        accountId: uob.id,
        linkage: { type: "internal" },
      });
      // Waiting for review: outside the list and its summary by default.
      await row(db, userId, {
        date: new Date("2026-12-09"),
        description: "WAITING",
        amountOut: 99,
        categoryId: food.id,
        accountId: uob.id,
        entrySource: "assistant",
        reviewStatus: "to_review",
      });

      // Account: the bank's entries, never SimplyGo's (same card number, its own account).
      const account = await TransactionService.getTransactions(userId, { accountId: uob.id, includeSummary: true });
      assert.deepEqual(ids(account.transactions), ids([lunch, statementLunch, laptop, refund, billPaid]));
      // Internal transfers are left out of the money in and out.
      assert.deepEqual(account.summary, { count: 5, totalIn: 20, totalOut: 1542.5, ownSpending: 1542.5 });
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, { accountId: simplygo.id })).transactions), [bus.id]);

      // Card: only the entries tapped with it.
      const card = await TransactionService.getTransactions(userId, { cardId: visa.id, includeSummary: true });
      assert.deepEqual(ids(card.transactions), ids([lunch, laptop]));
      assert.deepEqual(card.summary, { count: 2, totalIn: 0, totalOut: 1512.5, ownSpending: 1512.5 });

      // Several categories, then with "no category" too.
      const two = await TransactionService.getTransactions(userId, { categoryIds: [food.id, transport.id], includeSummary: true });
      assert.deepEqual(ids(two.transactions), ids([lunch, statementLunch, bus, refund]));
      assert.deepEqual(two.summary, { count: 4, totalIn: 20, totalOut: 44.3, ownSpending: 44.3 });
      assert.deepEqual(
        ids((await TransactionService.getTransactions(userId, { categoryIds: [tech.id, "uncategorized"] })).transactions),
        ids([laptop, billPaid]),
      );

      // The summary covers every page, not just the one asked for.
      const page = await TransactionService.getTransactions(userId, { categoryIds: [food.id, transport.id], limit: 1, offset: 1, includeSummary: true });
      assert.equal(page.transactions.length, 1);
      assert.deepEqual(page.summary, two.summary);
      // Without asking, there's no summary.
      assert.equal("summary" in (await TransactionService.getTransactions(userId, {})), false);

      // Type and origin.
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, { entryType: "expense" })).transactions), ids([lunch, statementLunch, laptop, bus]));
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, { entryType: "income" })).transactions), [refund.id]);
      const internal = await TransactionService.getTransactions(userId, { entryType: "internal", includeSummary: true });
      assert.deepEqual(ids(internal.transactions), [billPaid.id]);
      // Only internal transfers: their money is the point.
      assert.deepEqual(internal.summary, { count: 1, totalIn: 500, totalOut: 0, ownSpending: 0 });
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, { origin: "simplygo" })).transactions), [bus.id]);
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, { origin: "assistant" })).transactions), []);

      // Every review status, on request.
      const all = await TransactionService.getTransactions(userId, { accountId: uob.id, reviewStatus: "all", includeSummary: true });
      assert.equal(all.summary?.count, 6);
      assert.equal(all.summary?.totalOut, 1641.5);

      // accountIdentifier still works for older callers.
      await row(db, userId, { date: new Date("2026-12-01"), description: "OLD", amountOut: 1, accountIdentifier: "LEGACY-1" });
      assert.equal((await TransactionService.getTransactions(userId, { accountIdentifier: "LEGACY-1" })).total, 1);
    }),
  ));

test("the summary's own spending leaves out what others owe back and matches the account's dashboard figure", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { owner, uob, food, tech } = await seed(db);
      const userId = owner.id;
      const kept = await db.category.create({ data: { userId, name: "Gifts", color: "#999999", countInSpending: false } });
      await row(db, userId, { date: new Date("2026-12-02"), description: "LUNCH", amountOut: 12.5, categoryId: food.id, accountId: uob.id });
      // Dinner for four: three quarters are owed back.
      await row(db, userId, { date: new Date("2026-12-03"), description: "DINNER", amountOut: 80, categoryId: food.id, accountId: uob.id, reimbursable: true, reimbursableAmount: 60 });
      await row(db, userId, { date: new Date("2026-12-04"), description: "PRESENT", amountOut: 40, categoryId: kept.id, accountId: uob.id });
      await row(db, userId, { date: new Date("2026-12-05"), description: "TRANSFER", amountOut: 300, accountId: uob.id, linkage: { type: "internal" } });
      await row(db, userId, { date: new Date("2026-12-06"), description: "LAPTOP", amountOut: 1000, categoryId: tech.id, accountId: uob.id });

      const list = await TransactionService.getTransactions(userId, {
        accountId: uob.id,
        dateFrom: new Date("2026-12-01"),
        dateTo: new Date("2026-12-31"),
        includeSummary: true,
      });
      assert.deepEqual(list.summary, { count: 5, totalIn: 0, totalOut: 1132.5, ownSpending: 1032.5 });
      const month = await loadMonthToDate(userId, "2026-12-17");
      assert.equal(month.accounts.find((item) => item.key === uob.id)?.spent, list.summary?.ownSpending);

      // Counting reimbursable spending as their own counts the dinner in full, on both.
      await db.userSettings.update({ where: { userId }, data: { analyticsCountReimbursable: true } });
      const counted = await TransactionService.getTransactions(userId, { accountId: uob.id, includeSummary: true });
      assert.equal(counted.summary?.ownSpending, 1092.5);
      assert.equal((await loadMonthToDate(userId, "2026-12-17")).accounts.find((item) => item.key === uob.id)?.spent, 1092.5);
    }),
  ));

test("finds where an entry sits in the filtered list, and says when the filters leave it out", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { owner, uob, food } = await seed(db);
      const userId = owner.id;
      // 25 entries over 5 days, several on the same day: the order within a day is by id.
      const rows = [];
      for (let index = 0; index < 25; index++) {
        rows.push(
          await row(db, userId, {
            // Ids out of creation order, so the order within a day has to come from the query.
            id: `${userId}-row-${String((index * 7) % 25).padStart(2, "0")}`,
            date: new Date(`2026-12-${String(1 + (index % 5)).padStart(2, "0")}`),
            description: `ROW ${index}`,
            amountOut: index + 1,
            categoryId: food.id,
            accountId: uob.id,
          }),
        );
      }
      const waiting = await row(db, userId, {
        date: new Date("2026-12-03"),
        description: "WAITING",
        amountOut: 5,
        accountId: uob.id,
        entrySource: "assistant",
        reviewStatus: "to_review",
      });

      const list = (await TransactionService.getTransactions(userId, { limit: 100 })).transactions;
      // Pages never overlap: the same order with any page size.
      const paged = [];
      for (let offset = 0; offset < 25; offset += 7) paged.push(...(await TransactionService.getTransactions(userId, { limit: 7, offset })).transactions);
      assert.deepEqual(paged.map((tx) => tx.id), list.map((tx) => tx.id));

      for (const index of [0, 6, 19, 20, 24]) {
        const position = await TransactionService.getTransactionPosition(userId, list[index].id, {});
        assert.equal(position?.matches, true);
        assert.equal(position?.offset, index, `row ${index}`);
      }
      const ascending = (await TransactionService.getTransactions(userId, { limit: 100, dateOrder: "asc" })).transactions;
      assert.equal((await TransactionService.getTransactionPosition(userId, ascending[21].id, { dateOrder: "asc" }))?.offset, 21);
      // Under a filter: its place among what the filter keeps.
      const cheap = (await TransactionService.getTransactions(userId, { maxAmount: 10, limit: 100 })).transactions;
      assert.equal((await TransactionService.getTransactionPosition(userId, cheap[4].id, { maxAmount: 10 }))?.offset, 4);
      const pricey = rows[24];
      assert.deepEqual(
        { matches: (await TransactionService.getTransactionPosition(userId, pricey.id, { maxAmount: 10 }))?.matches },
        { matches: false },
      );

      // Waiting for review: outside the default list, inside "all".
      const hidden = await TransactionService.getTransactionPosition(userId, waiting.id, {});
      assert.equal(hidden?.matches, false);
      assert.equal(hidden?.offset, null);
      assert.equal(hidden?.reviewStatus, "to_review");
      const shown = await TransactionService.getTransactionPosition(userId, waiting.id, { reviewStatus: "all" });
      assert.equal(shown?.matches, true);
      const everything = (await TransactionService.getTransactions(userId, { reviewStatus: "all", limit: 100 })).transactions;
      assert.equal(shown?.offset, everything.findIndex((tx) => tx.id === waiting.id));

      // Someone else's entry, or none: not found.
      const other = await db.user.create({ data: { username: `tx-filters-other-${Date.now()}` } });
      assert.equal(await TransactionService.getTransactionPosition(other.id, list[0].id, {}), null);
      assert.equal(await TransactionService.getTransactionPosition(userId, "missing", {}), null);

      // Over HTTP, with the list's own query parameters.
      const app = express();
      app.use((_request, _response, next) => void withDatabase(db, async () => next()));
      app.use("/api/transactions", transactionRouter);
      const server = app.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/transactions`;
        const position = (await (await fetch(`${base}/${list[20].id}/position?userId=${userId}`)).json()) as any;
        assert.equal(position.offset, 20);
        assert.equal(position.matches, true);
        const filtered = (await (await fetch(`${base}/${cheap[2].id}/position?userId=${userId}&maxAmount=10&accountId=${uob.id}`)).json()) as any;
        assert.equal(filtered.offset, 2);
        assert.equal((await fetch(`${base}/missing/position?userId=${userId}`)).status, 404);
        const listed = (await (await fetch(`${base}?userId=${userId}&accountId=${uob.id}&categoryIds=${food.id}&includeSummary=true&limit=5`)).json()) as any;
        assert.equal(listed.transactions.length, 5);
        assert.deepEqual(listed.summary, { count: 25, totalIn: 0, totalOut: 325, ownSpending: 325 });
      } finally {
        server.close();
      }
    }),
  ));
