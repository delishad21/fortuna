import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { ledgerScoped, scopeTransactionArgs } from "../../lib/ledger-scope";
import prisma from "../../lib/prisma";
import { hashApiTokenSecret } from "../auth/api-token";
import { agentAnalyticsRouter } from "../analytics/agent-analytics.controller";
import { loadMonthToDate } from "../analytics/month-to-date.service";
import { ReadTools } from "../chat/tools/read";
import { DuplicateDetector } from "../duplicates/duplicate-detector";
import { HermesWorkflowService } from "../imports/hermes-workflow.service";
import { overview } from "../reimbursements/reimbursables.service";
import { AssistantEntries } from "./assistant-entries.service";
import { CreateEntrySchema } from "./assistant-entries";
import { ReviewQueueQuerySchema } from "./entry-review";
import { TransactionReview } from "./transaction-review.service";
import { TransactionService } from "./transactions.service";

/**
 * Entries waiting for review stay stored as transactions, but they are outside
 * the ledger until reviewed (lib/ledger-scope.ts): lists, totals and
 * Reimbursements leave them out, while duplicate checks, resends and the
 * review queue still see them.
 */

const person = { actorType: "trusted_service", actorId: "test" };
const user = { actorType: "user", actorId: "test" };

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "review-ledger-test-secret-at-least-32-characters";
  const owner = await db.user.create({ data: { username: `review-ledger-${Date.now()}-${Math.random()}` } });
  await db.userSettings.create({ data: { userId: owner.id, currency: "SGD" } });
  const dbs = await db.accountIdentifier.create({ data: { userId: owner.id, accountIdentifier: "DBS-123" } });
  const food = await db.category.create({ data: { userId: owner.id, name: "Food", color: "#123456" } });
  return { owner, accountId: dbs.accountId as string, food };
}

function saved(db: PrismaClient, userId: string, data: Record<string, unknown>) {
  return db.transaction.create({
    data: { userId, accountIdentifier: "DBS-123", currency: "SGD", entrySource: "statement", reconciled: true, ...data } as never,
  });
}

async function serve(db: PrismaClient) {
  const app = express();
  app.use(express.json());
  app.use((_request, _response, next) => void withDatabase(db, async () => next()));
  app.use("/api/agent/analytics", agentAnalyticsRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = async (path: string) => {
    const response = await fetch(`${base}${path}`, { headers: { Authorization: "Bearer pfa_ledger01.ledger01-secret" } });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { server, get };
}

const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id).sort();

test("the scoped client reads reviewed entries unless the query chooses", () => {
  assert.deepEqual(scopeTransactionArgs({ where: { userId: "u" } }), {
    where: { userId: "u", splitAt: null, reviewStatus: "reviewed" },
  });
  assert.deepEqual(scopeTransactionArgs({ where: { userId: "u", reviewStatus: undefined } }), {
    where: { userId: "u", reviewStatus: undefined, splitAt: null },
  });
  // A message's own entry, and rows picked by id, whatever their status.
  assert.deepEqual(scopeTransactionArgs({ where: { userId: "u", externalId: "email:x" } }), { where: { userId: "u", externalId: "email:x" } });
  assert.deepEqual(scopeTransactionArgs({ where: { id: "t1" } }), { where: { id: "t1", splitAt: null } });
  assert.deepEqual(scopeTransactionArgs({ where: { id: { in: ["t1"] } } }), { where: { id: { in: ["t1"] }, splitAt: null } });
  // "Everything but this one" is still a ledger read.
  assert.deepEqual(scopeTransactionArgs({ where: { id: { not: "t1" } } }), {
    where: { id: { not: "t1" }, splitAt: null, reviewStatus: "reviewed" },
  });
});

test("an entry waiting for review is outside lists, totals and Reimbursements until it is reviewed", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { owner, food } = await seed(db);
      const userId = owner.id;
      await db.apiToken.create({
        data: { id: "ledger01", userId, name: "ledger", secretHash: hashApiTokenSecret("ledger01-secret"), scopes: ["analytics:read"] },
      });
      const lunch = await saved(db, userId, { date: new Date("2026-12-05"), description: "LUNCH", amountOut: 30, categoryId: food.id });
      // Waiting for review: a dinner partly owed by Sam, and money in from Sam.
      const dinner = await saved(db, userId, {
        date: new Date("2026-12-06"),
        description: "DINNER",
        amountOut: 50,
        categoryId: food.id,
        entrySource: "assistant",
        reconciled: false,
        reviewStatus: "to_review",
        reviewReasons: ["assistant_category"],
        reimbursable: true,
        reimbursableAmount: 20,
        reimbursableNote: "Sam",
      });
      const repaid = await saved(db, userId, {
        date: new Date("2026-12-08"),
        description: "PAYNOW FROM SAM",
        amountIn: 12,
        linkage: { type: "reimbursement" },
        entrySource: "assistant",
        reconciled: false,
        reviewStatus: "to_review",
        reviewReasons: ["assistant_category"],
      });

      // The Transactions list: reviewed by default; to_review and all on request.
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, {})).transactions), [lunch.id]);
      assert.deepEqual(ids((await TransactionService.getTransactions(userId, { reviewStatus: "to_review" })).transactions), ids([dinner, repaid]));
      assert.deepEqual(
        ids((await TransactionService.getTransactions(userId, { reviewStatus: "all" })).transactions),
        ids([lunch, dinner, repaid]),
      );
      // Exports go through the same filter.
      assert.deepEqual(ids(await TransactionService.exportByFilter(userId, {})), [lunch.id]);

      // Spending: the dashboard counts the lunch and says what waits.
      const mtd = await loadMonthToDate(userId, "2026-12-10");
      assert.equal(mtd.spent, 30);
      assert.equal(mtd.waiting.count, 2);
      // The assistant's ledger tools.
      const read = new ReadTools(ledgerScoped(db));
      const range = { dateFrom: "2026-12-01T00:00:00Z", dateTo: "2027-01-01T00:00:00Z" };
      const summary = await read.summary(userId, { ...range, groupBy: "category" });
      assert.deepEqual(summary.totals.map((row) => [row.group, row.expense, row.income]), [["Food", "30.00", "0.00"]]);
      assert.deepEqual(ids((await read.transactionPage(userId, range)).rows), [lunch.id]);
      // The MCP spending summary.
      const { server, get } = await serve(db);
      try {
        const spending = await get("/api/agent/analytics/spending?groupBy=category&from=2026-12-01&to=2026-12-31");
        assert.equal(spending.status, 200, JSON.stringify(spending.body));
        assert.deepEqual(spending.body.rows, [{ label: "Food", amount: 30 }]);

        // Reimbursements: nothing owed or unmatched yet, and what waits is said.
        const before = await overview(userId);
        assert.deepEqual(before.owed, []);
        assert.deepEqual(before.unused, []);
        assert.deepEqual(before.totals, { owed: 0, unused: 0 });
        assert.deepEqual(before.waiting, { count: 1, owed: 20 });

        // Mark reviewed brings both in.
        await TransactionReview.setStatus(userId, [dinner.id, repaid.id], "reviewed", user as never);
        assert.deepEqual(ids((await TransactionService.getTransactions(userId, {})).transactions), ids([lunch, dinner, repaid]));
        const after = await loadMonthToDate(userId, "2026-12-10");
        assert.equal(after.waiting.count, 0);
        // The dinner's owed part is other people's spending, so the user's own is 30 + 30.
        assert.equal(after.spent, 60);
        const spendingAfter = await get("/api/agent/analytics/spending?groupBy=category&from=2026-12-01&to=2026-12-31");
        assert.deepEqual(spendingAfter.body.rows, [{ label: "Food", amount: 60 }]);
        const reimbursements = await overview(userId);
        assert.deepEqual(reimbursements.owed.map((item: { id: string; outstanding: number }) => [item.id, item.outstanding]), [[dinner.id, 20]]);
        assert.deepEqual(reimbursements.unused.map((item: { id: string; outstanding: number }) => [item.id, item.outstanding]), [[repaid.id, 12]]);
        assert.deepEqual(reimbursements.totals, { owed: 20, unused: 12 });
        assert.deepEqual(reimbursements.waiting, { count: 0, owed: 0 });
      } finally {
        server.close();
      }
    }),
  ));

test("duplicate checks, resends, statements and the review queue still see an entry waiting for review", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { owner } = await seed(db);
      const userId = owner.id;
      const message = CreateEntrySchema.parse({
        externalId: "email:<grab-1@bank>",
        date: "2026-12-09",
        description: "GRAB*RIDE",
        amountOut: 25,
        currency: "SGD",
        account: "DBS-123",
      });
      const first = await AssistantEntries.upsert(userId, message, { actorType: "assistant" });
      assert.equal(first.status, "created");
      const id = first.transaction!.id;
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id } })).reviewStatus, "to_review");
      assert.equal((await TransactionService.getTransactions(userId, {})).total, 0);

      // The same email again: found by its externalId, nothing added.
      const again = await AssistantEntries.upsert(userId, message, { actorType: "assistant" });
      assert.equal(again.transaction!.id, id);
      assert.equal(await db.transaction.count({ where: { userId } }), 1);

      // The review queue lists it.
      const queue = await TransactionReview.queue(userId, ReviewQueueQuerySchema.parse({}));
      assert.deepEqual(ids(queue.transactions as Array<{ id: string }>), [id]);
      assert.equal(queue.total, 1);

      // A statement row for the same ride is a duplicate of it…
      const matches = await DuplicateDetector.findDuplicates(userId, {
        date: new Date("2026-12-09"),
        description: "GRAB*RIDE",
        amountOut: 25,
        amountIn: null,
        accountIdentifier: "DBS-123",
      } as never);
      assert.ok(matches.some((match) => match.transaction.id === id), JSON.stringify(matches));

      // …and committing that statement confirms the entry instead of adding the ride again.
      const draft = await db.importDraft.create({
        data: {
          userId, mode: "main", parserId: "dbs_statement", sourceFilename: "dbs-dec.pdf", sourceSha256: `sha-${Math.random()}`,
          status: "review", expiresAt: new Date("2099-01-01"),
          rows: {
            create: [
              { rowIndex: 0, reviewStatus: "accepted", parsedPayload: {}, currentPayload: { date: "2026-12-09", description: "GRAB RIDES SINGAPORE", amountOut: 25, accountIdentifier: "DBS-123", currency: "SGD" } },
            ],
          },
        },
      });
      const selection = await HermesWorkflowService.prepareSelection(userId, [draft.id], person as never);
      assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v) => v.validation.errors)));
      const [result] = await HermesWorkflowService.commitDrafts(
        userId,
        selection.validations.map(({ draftId, validation }) => ({ draftId, confirmationToken: (validation as any).confirmationToken })),
        true,
        person as never,
      );
      assert.equal(result.importedCount, 0);
      assert.deepEqual((result.reconciled as any).matchedTransactionIds, [id]);
      assert.equal(await db.transaction.count({ where: { userId } }), 1);
      assert.ok((await db.transaction.findUniqueOrThrow({ where: { id } })).reconciled);
    }),
  ));

test("a repayment waiting for review is offered the reviewed items it pays back, never the unreviewed ones", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { owner, food } = await seed(db);
      const userId = owner.id;
      const dinner = await saved(db, userId, {
        date: new Date("2026-12-02"),
        description: "DINNER",
        amountOut: 40,
        categoryId: food.id,
        reimbursable: true,
        reimbursableAmount: 20,
        reimbursableNote: "Priya",
      });
      // Owed by Priya too, but still waiting for review: not offered.
      const taxi = await saved(db, userId, {
        date: new Date("2026-12-03"),
        description: "TAXI",
        amountOut: 20,
        categoryId: food.id,
        entrySource: "assistant",
        reconciled: false,
        reviewStatus: "to_review",
        reimbursable: true,
        reimbursableAmount: 20,
        reimbursableNote: "Priya",
      });
      const paynow = await saved(db, userId, {
        date: new Date("2026-12-04"),
        description: "PAYNOW FROM PRIYA",
        amountIn: 20,
        linkage: { type: "reimbursement" },
        entrySource: "assistant",
        reconciled: false,
        reviewStatus: "to_review",
      });

      const queue = await TransactionReview.queue(userId, ReviewQueueQuerySchema.parse({}));
      const entry = (queue.transactions as Array<{ id: string; reimbursementProposal: any }>).find((row) => row.id === paynow.id);
      assert.ok(entry?.reimbursementProposal, "the repayment in To review comes with a proposal");
      assert.deepEqual(
        entry!.reimbursementProposal.links.map((link: { transactionId: string; amount: number }) => [link.transactionId, link.amount]),
        [[dinner.id, 20]],
      );
      assert.ok(!entry!.reimbursementProposal.links.some((link: { transactionId: string }) => link.transactionId === taxi.id));
      // The split rule stays as it was: the scoped client still reads every reviewed row.
      assert.equal(await prisma.transaction.count({ where: { userId } }), 1);
    }),
  ));
