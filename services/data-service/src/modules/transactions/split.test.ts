import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { ledgerScoped } from "../../lib/ledger-scope";
import prisma from "../../lib/prisma";
import { SplitService, splitPartsProblem } from "./split.service";
import { TransactionService } from "./transactions.service";
import { AssistantEntries } from "./assistant-entries.service";
import { CreateEntrySchema } from "./assistant-entries";
import { DuplicateDetector } from "../duplicates/duplicate-detector";
import { listDuplicatePairs } from "../duplicates/duplicate-pairs";
import { HermesWorkflowService } from "../imports/hermes-workflow.service";
import { overview, setReimbursable } from "../reimbursements/reimbursables.service";
import { replaceLinks, runInTransaction } from "../reimbursements/links.service";
import { ReadTools } from "../chat/tools/read";

const person = { actorType: "trusted_service", actorId: "test" };

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "split-test-secret-at-least-32-characters-long";
  const user = await db.user.create({ data: { username: `split-${Date.now()}-${Math.random()}` } });
  const dbs = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS-123" } });
  const [dining, transport, sport] = await Promise.all(
    ["Dining", "Transport", "Sport"].map((name) => db.category.create({ data: { userId: user.id, name, color: "#123456" } })),
  );
  return { user, accountId: dbs.accountId as string, dining, transport, sport };
}

function saved(db: PrismaClient, userId: string, data: Record<string, unknown>) {
  return db.transaction.create({
    data: { userId, accountIdentifier: "DBS-123", currency: "SGD", entrySource: "statement", ...data } as never,
  });
}

/** The user's scenario: a friend owes $20 for climbing passes, the user owes $18 for a meal, one $2 PayNow settles it. */
async function scenario(db: PrismaClient, userId: string, sportId: string) {
  const climbing = await saved(db, userId, {
    date: new Date("2026-12-01"),
    description: "Climbing passes",
    amountOut: 40,
    categoryId: sportId,
    reviewStatus: "reviewed",
  });
  await setReimbursable(userId, { ids: [climbing.id], amount: 20, note: "Sam" }, person as never);
  return climbing;
}

const visibleIds = async (userId: string) =>
  (await TransactionService.getTransactions(userId, {})).transactions.map((row: { id: string }) => row.id).sort();

test("splitting into three parts hides the original and keeps it whole", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining, transport } = await seed(db);
      const original = await saved(db, user.id, {
        date: new Date("2026-12-05"),
        description: "GRAB*TRIP AND FOOD",
        amountOut: 50,
        externalId: "email:abc@mail",
        reconciled: true,
        balance: 950,
        reviewStatus: "reviewed",
      });
      assert.match(
        splitPartsProblem(original, [
          { description: "a", amountOut: 20 },
          { description: "b", amountOut: 20 },
        ]) ?? "",
        /left to assign/,
      );
      await assert.rejects(SplitService.split(user.id, original.id, [{ description: "only", amountOut: 50 }]), /at least two/);

      const result = await SplitService.split(user.id, original.id, [
        { description: "Ride", amountOut: 20, categoryId: transport.id },
        { description: "Dinner", amountOut: 25, categoryId: dining.id },
        { description: "Friend's dinner", amountOut: 5, categoryId: dining.id, reimbursable: true, reimbursableNote: "Sam" },
      ]);
      assert.equal(result.transactions.length, 3);
      const parent = await db.transaction.findUniqueOrThrow({ where: { id: original.id } });
      assert.ok(parent.splitAt, "the original is kept as a hidden split parent");
      assert.equal(parent.externalId, "email:abc@mail");
      assert.equal(Number(parent.amountOut), 50);
      const parts = await db.transaction.findMany({ where: { splitParentId: original.id }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(parts.map((part) => Number(part.amountOut)), [20, 25, 5]);
      assert.ok(parts.every((part) => part.reconciled && part.externalId === null && part.accountId === original.accountId));
      assert.equal(Number(parts[2].balance), 950, "the last part carries the running balance");
      assert.equal(parts[2].reimbursable, true);
      assert.equal((parts[0].metadata as any).splitFrom.description, "GRAB*TRIP AND FOOD");
      assert.deepEqual(await visibleIds(user.id), parts.map((part) => part.id).sort());
      await assert.rejects(SplitService.split(user.id, original.id, [{ description: "x", amountOut: 25 }, { description: "y", amountOut: 25 }]), /already split/);
      await assert.rejects(SplitService.split(user.id, parts[0].id, [{ description: "x", amountOut: 10 }, { description: "y", amountOut: 10 }]), /part of a split/);
    }),
  ));

test("totals, lists and the assistant's tools leave the split parent out", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining, transport } = await seed(db);
      const original = await saved(db, user.id, { date: new Date("2026-12-05"), description: "Mixed", amountOut: 30, categoryId: dining.id });
      await saved(db, user.id, { date: new Date("2026-12-06"), description: "Lunch", amountOut: 10, categoryId: dining.id });
      await SplitService.split(user.id, original.id, [
        { description: "Taxi", amountOut: 12, categoryId: transport.id },
        { description: "Snacks", amountOut: 18, categoryId: dining.id },
      ]);
      const sum = await prisma.transaction.aggregate({ where: { userId: user.id }, _sum: { amountOut: true }, _count: true });
      assert.equal(Number(sum._sum.amountOut), 40);
      assert.equal(sum._count, 3);
      const read = new ReadTools(ledgerScoped(db));
      const range = { dateFrom: "2026-12-01T00:00:00Z", dateTo: "2027-01-01T00:00:00Z" };
      const byCategory = await read.summary(user.id, { ...range, groupBy: "category" });
      assert.deepEqual(
        byCategory.totals.map((row) => [row.group, row.expense]).sort(),
        [["Dining", "28.00"], ["Transport", "12.00"]],
      );
      const found = await read.transactionPage(user.id, range);
      assert.equal(found.total, 3);
      assert.ok(!found.rows.some((row) => row.id === original.id));
      // An explicit choice still reaches the original.
      assert.equal(await prisma.transaction.count({ where: { userId: user.id, splitAt: { not: null } } }), 1);
    }),
  ));

test("a resent message finds the split original and adds nothing", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining } = await seed(db);
      const message = CreateEntrySchema.parse({
        externalId: "email:<lunch-1@bank>",
        date: "2026-12-07",
        description: "PAYNOW TO ALEX",
        amountOut: 30,
        currency: "SGD",
        account: "DBS-123",
      });
      const first = await AssistantEntries.upsert(user.id, message, { actorType: "assistant" });
      assert.equal(first.status, "created");
      const id = first.transaction!.id;
      await SplitService.split(user.id, id, [
        { description: "My lunch", amountOut: 12, categoryId: dining.id },
        { description: "Alex's lunch", amountOut: 18, categoryId: dining.id, reimbursable: true },
      ]);
      const again = await AssistantEntries.upsert(user.id, message, { actorType: "assistant" });
      assert.equal(again.status, "unchanged");
      assert.match((again as { reason: string }).reason, /split/);
      assert.equal(again.transaction!.id, id);
      // Even a different amount changes nothing: the parts are the user's.
      const changed = await AssistantEntries.upsert(user.id, { ...message, amountOut: 31 }, { actorType: "assistant" });
      assert.equal(changed.status, "unchanged");
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 3);
      assert.equal(Number((await db.transaction.findUniqueOrThrow({ where: { id } })).amountOut), 30);
      await assert.rejects(
        AssistantEntries.update(user.id, { externalId: message.externalId }, { label: "x" }, { actorType: "assistant" }),
        /split/,
      );
    }),
  ));

test("a statement row with the original's amount is a duplicate, and reconciling confirms the original and its parts", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining, sport } = await seed(db);
      const climbing = await scenario(db, user.id, sport.id);
      const paynow = await saved(db, user.id, {
        date: new Date("2026-12-09"),
        description: "PAYNOW FROM SAM",
        amountIn: 2,
        entrySource: "assistant",
        externalId: "notif:sam",
        reviewStatus: "to_review",
      });
      await SplitService.split(user.id, paynow.id, [
        { description: "Dinner Sam paid for", amountOut: 18, categoryId: dining.id },
        { description: "Sam pays back climbing", amountIn: 20, type: "reimbursement", repays: [{ transactionId: climbing.id, amount: 20 }] },
      ]);
      // The import duplicate check sees the $2, not its parts.
      const matches = await DuplicateDetector.findDuplicates(user.id, {
        date: new Date("2026-12-09"),
        description: "PAYNOW FROM SAM",
        amountIn: 2,
        amountOut: null,
        accountIdentifier: "DBS-123",
      } as never);
      assert.deepEqual(matches.map((match) => match.transaction.id), [paynow.id]);
      assert.equal(
        (await DuplicateDetector.findDuplicates(user.id, { date: new Date("2026-12-09"), description: "x", amountOut: 18, amountIn: null, accountIdentifier: "DBS-123" } as never)).length,
        0,
        "a part is never a statement row's duplicate",
      );

      // A statement with that $2 row: it confirms the original instead of adding the money again.
      const draft = await db.importDraft.create({
        data: {
          userId: user.id, mode: "main", parserId: "dbs_statement", sourceFilename: "dbs-dec.pdf", sourceSha256: `sha-${Math.random()}`,
          status: "review", expiresAt: new Date("2099-01-01"),
          rows: {
            create: [
              { rowIndex: 0, reviewStatus: "accepted", parsedPayload: {}, currentPayload: { date: "2026-12-09", description: "PAYNOW-FAST SAM", amountIn: 2, accountIdentifier: "DBS-123", currency: "SGD", label: "PayNow" } },
            ],
          },
        },
      });
      const selection = await HermesWorkflowService.prepareSelection(user.id, [draft.id], person as never);
      assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v) => v.validation.errors)));
      const [result] = await HermesWorkflowService.commitDrafts(
        user.id,
        selection.validations.map(({ draftId, validation }) => ({ draftId, confirmationToken: (validation as any).confirmationToken })),
        true,
        person as never,
      );
      assert.equal(result.importedCount, 0);
      assert.deepEqual((result.reconciled as any).matchedTransactionIds, [paynow.id]);
      const after = await db.transaction.findMany({ where: { userId: user.id, OR: [{ id: paynow.id }, { splitParentId: paynow.id }] } });
      assert.equal(after.length, 3);
      assert.ok(after.every((row) => row.reconciled), "the original and its parts are confirmed");
      // Saved duplicates: the original stands for its parts.
      const pairs = await listDuplicatePairs(user.id, { dateFrom: "2026-12-01", dateTo: "2026-12-31" });
      assert.equal(pairs.total, 0);
    }),
  ));

test("a reimbursement part pays back the expense, and undo puts everything back", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining, sport } = await seed(db);
      const climbing = await scenario(db, user.id, sport.id);
      const owedOf = async () => (await overview(user.id)).owed.find((item: { id: string }) => item.id === climbing.id)?.outstanding ?? 0;
      assert.equal(await owedOf(), 20);
      const paynow = await saved(db, user.id, { date: new Date("2026-12-09"), description: "PAYNOW FROM SAM", amountIn: 2, reviewStatus: "to_review", entrySource: "assistant" });
      const split = await SplitService.split(
        user.id,
        paynow.id,
        [
          { description: "Dinner Sam paid for", amountOut: 18, categoryId: dining.id },
          { description: "Sam pays back climbing", amountIn: 20, type: "reimbursement", repays: [{ transactionId: climbing.id, amount: 20 }] },
        ],
        { markReviewed: true },
      );
      assert.ok(split.transactions.every((row) => row.reviewStatus === "reviewed"), "split from To review reviews the parts");
      assert.equal(await owedOf(), 0, "the climbing passes are repaid");
      const repayment = split.transactions[1];
      assert.equal(repayment.category?.name, "Reimbursement");
      assert.equal((repayment.linkage as any).type, "reimbursement");
      // The original isn't in To review any more; its parts are reviewed.
      assert.equal(await prisma.transaction.count({ where: { userId: user.id, reviewStatus: "to_review" } }), 0);

      const undone = await SplitService.undo(user.id, repayment.id);
      assert.equal(undone.transaction?.id, paynow.id);
      assert.match(undone.warnings?.[0] ?? "", /link/);
      const restored = await db.transaction.findUniqueOrThrow({ where: { id: paynow.id } });
      assert.equal(restored.splitAt, null);
      assert.equal(restored.reviewStatus, "to_review");
      assert.equal((restored.metadata as any)?.split, undefined);
      assert.equal(await db.transaction.count({ where: { splitParentId: paynow.id } }), 0);
      assert.equal(await owedOf(), 20);
      // The original is back, waiting for review again: outside the ledger until reviewed.
      assert.deepEqual(await visibleIds(user.id), [climbing.id]);
      assert.deepEqual(
        (await TransactionService.getTransactions(user.id, { reviewStatus: "all" })).transactions.map((row: { id: string }) => row.id).sort(),
        [climbing.id, paynow.id].sort(),
      );
      await assert.rejects(SplitService.undo(user.id, paynow.id), /isn't split/);
    }),
  ));

test("a repayment's own links move to its parts and come back on undo; an expense someone repaid can't be split", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining, sport } = await seed(db);
      const climbing = await scenario(db, user.id, sport.id);
      const transfer = await saved(db, user.id, { date: new Date("2026-12-09"), description: "PAYNOW FROM SAM", amountIn: 25, linkage: { type: "reimbursement" } });
      await runInTransaction((tx) =>
        replaceLinks(tx, user.id, { subject: { transactionId: transfer.id }, role: "reimbursement", links: [{ other: { transactionId: climbing.id }, amount: 20 }] }),
      );
      await assert.rejects(
        SplitService.split(user.id, climbing.id, [{ description: "a", amountOut: 20 }, { description: "b", amountOut: 20 }]),
        /repayment is linked/,
      );
      await SplitService.split(user.id, transfer.id, [
        { description: "Climbing back", amountIn: 20, type: "reimbursement", repays: [{ transactionId: climbing.id, amount: 20 }] },
        { description: "Extra for drinks", amountIn: 5, type: "income", categoryId: dining.id },
      ]);
      assert.equal(await db.reimbursementLink.count({ where: { reimbursementTransactionId: transfer.id } }), 0);
      assert.equal((await overview(user.id)).owed.length, 0);
      await SplitService.undo(user.id, transfer.id);
      const links = await db.reimbursementLink.findMany({ where: { userId: user.id } });
      assert.deepEqual(links.map((link) => [link.reimbursementTransactionId, link.expenseTransactionId, Number(link.amount)]), [[transfer.id, climbing.id, 20]]);
      assert.equal((await overview(user.id)).owed.length, 0);
    }),
  ));

test("deleting the last part deletes the original; deleting the original deletes its parts", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await seed(db);
      const one = await saved(db, user.id, { date: new Date("2026-12-05"), description: "One", amountOut: 10 });
      const { transactions } = await SplitService.split(user.id, one.id, [{ description: "a", amountOut: 4 }, { description: "b", amountOut: 6 }]);
      await TransactionService.deleteTransaction(transactions[0].id, user.id);
      assert.ok(await db.transaction.findUnique({ where: { id: one.id } }), "a part is left, so the original stays");
      await TransactionService.deleteTransactions([transactions[1].id], user.id);
      assert.equal(await db.transaction.findUnique({ where: { id: one.id } }), null);
      const two = await saved(db, user.id, { date: new Date("2026-12-05"), description: "Two", amountOut: 10 });
      await SplitService.split(user.id, two.id, [{ description: "a", amountOut: 4 }, { description: "b", amountOut: 6 }]);
      await TransactionService.deleteTransaction(two.id, user.id);
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 0);
    }),
  ));

test("a staged row split before commit becomes the original plus its parts", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dining, sport } = await seed(db);
      const climbing = await scenario(db, user.id, sport.id);
      const row = { date: "2026-12-09", description: "PAYNOW-FAST SAM", amountIn: 2, accountIdentifier: "DBS-123", currency: "SGD", label: "PayNow" };
      const stage = () =>
        db.importDraft.create({
          data: {
            userId: user.id, mode: "main", parserId: "dbs_statement", sourceFilename: `dbs-${Math.random()}.pdf`, sourceSha256: `sha-${Math.random()}`,
            status: "review", expiresAt: new Date("2099-01-01"),
            rows: { create: [{ rowIndex: 0, reviewStatus: "accepted", parsedPayload: row, currentPayload: row }] },
          },
          include: { rows: true },
        });
      const draft = await stage();
      const parts = [
        { description: "Dinner Sam paid for", amountOut: 18, categoryId: dining.id },
        { description: "Sam pays back climbing", amountIn: 20, type: "reimbursement", repays: [{ transactionId: climbing.id, amount: 20 }] },
      ];
      // Parts that don't add up block the commit.
      await HermesWorkflowService.updateRow(user.id, draft.id, draft.rows[0].id, { expectedVersion: 1, currentPayload: { ...row, splitParts: [parts[0], { ...parts[1], amountIn: 21 }] } }, person as never);
      const bad = await HermesWorkflowService.prepareSelection(user.id, [draft.id], person as never);
      assert.equal(bad.valid, false);
      assert.match(JSON.stringify(bad.validations[0].validation.errors), /left to assign/);
      await HermesWorkflowService.updateRow(user.id, draft.id, draft.rows[0].id, { expectedVersion: 2, currentPayload: { ...row, splitParts: parts } }, person as never);
      const selection = await HermesWorkflowService.prepareSelection(user.id, [draft.id], person as never);
      assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v) => v.validation.errors)));
      const [result] = await HermesWorkflowService.commitDrafts(
        user.id,
        selection.validations.map(({ draftId, validation }) => ({ draftId, confirmationToken: (validation as any).confirmationToken })),
        true,
        person as never,
      );
      assert.equal(result.importedCount, 1);
      const [parentId] = result.transactionIds as string[];
      const parent = await db.transaction.findUniqueOrThrow({ where: { id: parentId } });
      assert.ok(parent.splitAt);
      assert.equal(Number(parent.amountIn), 2);
      assert.ok(parent.reconciled);
      const saved = await db.transaction.findMany({ where: { splitParentId: parentId }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(saved.map((part) => [part.description, Number(part.amountOut ?? 0), Number(part.amountIn ?? 0), part.reconciled]), [
        ["Dinner Sam paid for", 18, 0, true],
        ["Sam pays back climbing", 0, 20, true],
      ]);
      assert.equal((await overview(user.id)).owed.length, 0, "the climbing passes are repaid");

      // The same row in another statement is still one $2 row already in the ledger.
      const again = await stage();
      const second = await HermesWorkflowService.prepareSelection(user.id, [again.id], person as never);
      assert.ok(second.duplicates.some((item: any) => item.match.rowId === parentId && item.match.source === "saved"));
    }),
  ));
