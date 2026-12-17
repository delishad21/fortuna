import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import {
  noteMatcher,
  owedAmount,
  owedFromAnswer,
  closestSubset,
  matchAllocation,
  proposeAllocation,
  reimbursementLists,
  suggestAllocation,
} from "./reimbursables.core";
import {
  clearReimbursable,
  confirmRepayment,
  deferRepayment,
  dismissRepayment,
  matchRepayment,
  overview,
  resolveReimbursements,
  setReimbursable,
  setRemainder,
  unlinkRepayment,
} from "./reimbursables.service";
import { auditLinks } from "./links.queries";
import { replaceLinks, runInTransaction } from "./links.service";
import { TransactionReview } from "../transactions/transaction-review.service";
import { TransactionService } from "../transactions/transactions.service";
import { asOwnSpending, buildReimbursableSummary, getEffectiveOut, reimbursementRestBucket } from "../analytics/analytics.utils";

const actor = { actorType: "trusted_service", actorId: "test" };

test("the two lists: partial, full, over-allocated, resolved and unlinked", () => {
  const lists = reimbursementLists({
    reimbursables: [
      { id: "partial", owed: 30, resolved: false },
      { id: "full", owed: 12, resolved: false },
      { id: "over", owed: 10, resolved: false },
      { id: "resolved", owed: 50, resolved: true },
      { id: "unlinked", owed: 8.5, resolved: false },
    ],
    reimbursements: [
      { id: "r1", amountIn: 40, resolved: false },
      { id: "r2", amountIn: 20, resolved: false },
      { id: "r3", amountIn: 100, resolved: true },
      { id: "r4", amountIn: 6, resolved: false },
    ],
    links: [
      { reimbursementId: "r1", expenseId: "partial", amount: 10 },
      { reimbursementId: "r1", expenseId: "full", amount: 12 },
      // More than is owed on it (only part of the expense was owed).
      { reimbursementId: "r2", expenseId: "over", amount: 15 },
      { reimbursementId: "r2", expenseId: "partial", amount: 5 },
      // Resolved rows stay off whatever their links.
      { reimbursementId: "r3", expenseId: "resolved", amount: 1 },
    ],
  });
  assert.deepEqual(lists.owed, [
    { id: "partial", owed: 30, covered: 15, outstanding: 15 },
    { id: "unlinked", owed: 8.5, covered: 0, outstanding: 8.5 },
  ]);
  assert.deepEqual(lists.unused, [
    { id: "r1", amountIn: 40, used: 22, outstanding: 18 },
    { id: "r4", amountIn: 6, used: 0, outstanding: 6 },
  ]);
  assert.deepEqual(lists.totals, { owed: 23.5, unused: 24 });
  // Cents don't leave a row behind.
  assert.deepEqual(
    reimbursementLists({ reimbursables: [{ id: "a", owed: 0.3, resolved: false }], reimbursements: [], links: [{ reimbursementId: "r", expenseId: "a", amount: 0.1 + 0.2 }] }).owed,
    [],
  );
});

test("what is owed: the whole amount by default, a smaller amount, or an answer", () => {
  assert.equal(owedAmount(40), 40);
  assert.equal(owedAmount(40, null), 40);
  assert.equal(owedAmount(40, 12.5), 12.5);
  assert.equal(owedAmount(40, 41), null);
  assert.equal(owedAmount(40, 0), null);
  assert.equal(owedAmount(0), null);

  assert.equal(owedFromAnswer("Full", 96), 96);
  assert.equal(owedFromAnswer("Half (S$48)", 96), 48);
  assert.equal(owedFromAnswer("1/3", 30), 10);
  assert.equal(owedFromAnswer("25%", 40), 10);
  assert.equal(owedFromAnswer("S$20", 96), 20);
  assert.equal(owedFromAnswer("120", 96), null);
  assert.equal(owedFromAnswer("Not shared", 96), "not_owed");
  assert.equal(owedFromAnswer("No.", 96), "not_owed");
  assert.equal(owedFromAnswer("maybe", 96), null);
});

test("a note names who pays it back as whole words, leaving common words out", () => {
  const matches = noteMatcher("Madeline: her half");
  assert.ok(matches("Advice Funds Transfer MAXED OUT FROM PAYLAH! : MADELINE"));
  assert.ok(matches("RECEIVE MONEY FROM 96450439", "Reimbursement from Madeline"));
  assert.ok(!matches("MADELINES BAKERY"));
  assert.ok(!matches("half price"), "common words don't match");
  assert.ok(!noteMatcher(null)("anything"));
});

test("allocations match an exact item first, then an exact set, then a near one, then oldest first", () => {
  const items = [
    { id: "a", date: "2026-09-02", outstanding: 10 },
    { id: "b", date: "2026-09-05", outstanding: 5.5 },
    { id: "c", date: "2026-10-01", outstanding: 20 },
    { id: "d", date: "2026-10-03", outstanding: 5.5 },
  ];
  assert.deepEqual(proposeAllocation(5.5, items).links, [{ transactionId: "b", amount: 5.5 }]);
  const run = proposeAllocation(15.5, items);
  assert.equal(run.match, "exact_set");
  assert.deepEqual(run.links.map((link) => link.transactionId), ["a", "b"]);
  const month = proposeAllocation(25.5, items);
  assert.deepEqual(month.links.map((link) => link.transactionId), ["c", "d"]);
  // Nothing adds up to 13, or within $1 of it: the oldest first, the last partly.
  const partial = proposeAllocation(13, items);
  assert.equal(partial.match, "oldest_first");
  assert.deepEqual(partial.links, [
    { transactionId: "a", amount: 10 },
    { transactionId: "b", amount: 3 },
  ]);
  assert.equal(partial.remainingOnItems, 2.5);
  assert.equal(proposeAllocation(50, items).unallocated, 9);
  assert.deepEqual(proposeAllocation(20, items, "2026-09-30").links.map((link) => link.transactionId), ["a", "b"]);
  assert.equal(proposeAllocation(5, []).match, "none");
});

test("the default suggestion prefers a set adding up exactly or nearly, only from items before the payment", () => {
  const items = [
    { id: "old", date: "2026-08-01", outstanding: 7 },
    { id: "a", date: "2026-08-10", outstanding: 12.4 },
    { id: "b", date: "2026-09-03", outstanding: 30 },
    { id: "c", date: "2026-09-20", outstanding: 17.6 },
    { id: "late", date: "2026-10-05", outstanding: 30 },
  ];
  // 12.40 + 17.60 = 30 is not a run or a month, but adds up exactly; b alone is exact and wins.
  assert.deepEqual(proposeAllocation(30, items, "2026-09-30").links.map((link) => link.transactionId), ["b"]);
  const set = proposeAllocation(42.4, items, "2026-09-30");
  assert.equal(set.match, "exact_set");
  assert.deepEqual(set.links.map((link) => link.transactionId), ["a", "b"]);
  // 7 + 12.40 + 30 = 49.40 is within $1 of 50: nearly, the rest unallocated.
  const near = proposeAllocation(50, items, "2026-09-30");
  assert.equal(near.match, "near_set");
  assert.equal(near.unallocated, 0.6);
  assert.equal(near.remainingOnItems, 0);
  // An item dated after the payment is never part of it, even when it matches exactly.
  assert.ok(!proposeAllocation(30, items, "2026-09-02").links.some((link) => link.transactionId === "late"));
  assert.equal(proposeAllocation(30, items, "2026-07-30").match, "none");
  // Everything owed comes to less than the payment: all of it, oldest first, not "nearly".
  const all = proposeAllocation(1000, items, "2026-09-30");
  assert.equal(all.match, "oldest_first");
  assert.equal(all.unallocated, 1000 - 67);
});

test("matching orders: oldest first, within dates, closest total", () => {
  const items = [
    { id: "a", date: "2026-08-01", outstanding: 10 },
    { id: "b", date: "2026-08-15", outstanding: 25 },
    { id: "c", date: "2026-09-01", outstanding: 4 },
    { id: "d", date: "2026-09-10", outstanding: 15 },
  ];
  const oldest = matchAllocation("oldest_first", 30, items);
  assert.deepEqual(oldest.links, [{ transactionId: "a", amount: 10 }, { transactionId: "b", amount: 20 }]);
  assert.equal(oldest.remainingOnItems, 5);
  const range = matchAllocation("date_range", 30, items, { dateFrom: "2026-09-01", dateTo: "2026-09-30" });
  assert.equal(range.match, "date_range");
  assert.deepEqual(range.links, [{ transactionId: "c", amount: 4 }, { transactionId: "d", amount: 15 }]);
  assert.equal(range.unallocated, 11);
  const closest = matchAllocation("closest_total", 30, items);
  assert.equal(closest.match, "closest_total");
  // 25 + 4 and 10 + 4 + 15 both come to 29; the older items win.
  assert.deepEqual(closest.links.map((link) => link.transactionId), ["b", "c"]);
  assert.equal(closest.unallocated, 1);
  // Only items on or before the payment.
  assert.deepEqual(matchAllocation("oldest_first", 30, items, { repaymentDate: "2026-08-20" }).links.map((link) => link.transactionId), ["a", "b"]);
  assert.equal(closestSubset(5, [{ id: "x", date: "2026-01-01", outstanding: 9 }]), null);
});

test("suggestions: any match among items the note names, else only exact amounts", () => {
  const items = [
    { id: "grab", date: "2026-10-20", outstanding: 31.5, note: "Madeline" },
    { id: "bus", date: "2026-10-02", outstanding: 2.5, note: null },
    { id: "gift", date: "2026-10-03", outstanding: 16.1, note: "Xav" },
  ];
  // Names Madeline: her item, partly.
  const named = suggestAllocation({ date: "2026-10-25", available: 28, texts: ["MAXED OUT FROM PAYLAH! : MADELINE"] }, items);
  assert.equal(named?.named, true);
  assert.deepEqual(named?.links, [{ transactionId: "grab", amount: 28 }]);
  // Names no one: only an exact amount.
  assert.deepEqual(suggestAllocation({ date: "2026-10-25", available: 2.5, texts: ["PAYNOW"] }, items)?.links, [{ transactionId: "bus", amount: 2.5 }]);
  assert.equal(suggestAllocation({ date: "2026-10-25", available: 7, texts: ["PAYNOW"] }, items), null);
  // Not before the item.
  assert.equal(suggestAllocation({ date: "2026-09-30", available: 2.5, texts: ["PAYNOW"] }, items), null);
});

test("analytics leave what is owed out of own spending unless it counts", () => {
  const rows = [
    { amountOut: 100, reimbursable: true, reimbursableAmount: 50, linkage: null },
    { amountOut: 30, reimbursable: true, reimbursableAmount: 30, linkage: { type: "reimbursed", reimbursedByAllocations: [{ transactionId: "r", amount: 10 }] } },
    { amountOut: 20, reimbursable: false, linkage: null },
  ];
  assert.deepEqual(rows.map(getEffectiveOut), [50, 0, 20]);
  assert.deepEqual(asOwnSpending(rows, true).map(getEffectiveOut), [100, 20, 20]);
  assert.deepEqual(buildReimbursableSummary(rows, false), { countsAsOwn: false, spentFor: 80, repaid: 10, outstanding: 70, items: 2 });
});

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "reimbursables-test-commit-token-secret-at-least-32";
  const user = await db.user.create({ data: { username: `reimb-${Date.now()}-${Math.random()}` } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS" } });
  const tx = (data: Record<string, unknown>) =>
    db.transaction.create({
      data: { userId: user.id, date: new Date("2026-09-01"), description: "tx", accountIdentifier: "DBS", ...data } as never,
    });
  return { user, tx };
}

const link = (userId: string, reimbursementId: string, links: Array<[string, number]>) =>
  runInTransaction((dbx) =>
    replaceLinks(dbx, userId, {
      subject: { transactionId: reimbursementId },
      role: "reimbursement",
      links: links.map(([transactionId, amount]) => ({ other: { transactionId }, amount })),
    }),
  );

test("marking reimbursable: the whole amount by default, a smaller amount, a note, and the trigger", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const dinner = await tx({ description: "SUSHIRO", amountOut: 40, date: new Date("2026-09-03") });
      const bus = await tx({ description: "SimplyGo", label: "MRT/Bus (Madeline)", amountOut: 2.11, date: new Date("2026-09-04") });
      const bus2 = await tx({ description: "SimplyGo", label: "MRT/Bus (Madeline)", amountOut: 1.49, date: new Date("2026-10-04") });
      const salary = await tx({ description: "SALARY", amountIn: 3000 });

      await setReimbursable(user.id, { ids: [dinner.id], amount: 20, note: "Madeline: her half" }, actor);
      const preview = await setReimbursable(user.id, { search: { query: "(Madeline)" }, preview: true }, actor);
      assert.equal((preview as { matched: unknown[] }).matched.length, 2);
      assert.equal(await db.transaction.count({ where: { userId: user.id, reimbursable: true } }), 1);
      await setReimbursable(user.id, { search: { query: "(Madeline)" }, note: "Madeline" }, actor);
      // Money in can't be reimbursable; an amount above the expense is refused.
      const skipped = await setReimbursable(user.id, { ids: [salary.id, bus.id] }, actor);
      assert.equal(skipped.skipped.length, 1);
      await assert.rejects(setReimbursable(user.id, { ids: [bus.id], amount: 5 }, actor), /at most the expense/);

      // The whole amount follows amount out; a smaller amount stays, capped by it.
      await TransactionService.updateTransaction(bus.id, user.id, { amountOut: 2.5 });
      assert.equal(Number((await db.transaction.findUniqueOrThrow({ where: { id: bus.id } })).reimbursableAmount), 2.5);
      await TransactionService.updateTransaction(dinner.id, user.id, { amountOut: 50 });
      assert.equal(Number((await db.transaction.findUniqueOrThrow({ where: { id: dinner.id } })).reimbursableAmount), 20);
      await TransactionService.updateTransaction(dinner.id, user.id, { amountOut: 15 });
      assert.equal(Number((await db.transaction.findUniqueOrThrow({ where: { id: dinner.id } })).reimbursableAmount), 15);
      // Becoming an internal transfer drops the flag, its note and a resolve.
      await resolveReimbursements(user.id, { ids: [bus2.id] }, actor);
      await db.transaction.update({ where: { id: bus2.id }, data: { linkage: { type: "internal" } } });
      const internal = await db.transaction.findUniqueOrThrow({ where: { id: bus2.id } });
      assert.deepEqual([internal.reimbursable, internal.reimbursableNote, internal.reimbursementResolvedAt], [false, null, null]);

      const tab = await overview(user.id);
      assert.deepEqual(tab.owed.map((item) => [item.id, item.outstanding, item.note]), [[bus.id, 2.5, "Madeline"], [dinner.id, 15, "Madeline: her half"]]);
      await clearReimbursable(user.id, [bus.id], actor);
      assert.equal((await overview(user.id)).totals.owed, 15);
      assert.equal(
        await db.agentAuditEvent.count({ where: { userId: user.id, toolName: { in: ["set_reimbursable", "clear_reimbursable"] } } }),
        5,
      );
    }),
  ));

test("the tab lists what is owed and unused money in, and Mark resolved takes rows off and back", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const reimbursement = { type: "reimbursement", reimbursesAllocations: [] };
      const partial = await tx({ description: "DINNER", amountOut: 30, reimbursable: true, date: new Date("2026-10-01") });
      const full = await tx({ description: "GRAB", amountOut: 12, reimbursable: true, date: new Date("2026-10-02") });
      const over = await tx({ description: "SHOES", amountOut: 60, reimbursable: true, reimbursableAmount: 10, date: new Date("2026-10-03") });
      const unlinked = await tx({ description: "BUS", amountOut: 8.5, reimbursable: true, date: new Date("2026-10-04") });
      const plain = await tx({ description: "RAMEN", amountOut: 20, date: new Date("2026-10-05") });
      const r1 = await tx({ description: "PAYNOW A", amountIn: 40, linkage: reimbursement, date: new Date("2026-10-10") });
      const r2 = await tx({ description: "PAYNOW B", amountIn: 20, linkage: reimbursement, date: new Date("2026-10-11") });
      const r3 = await tx({ description: "PAYNOW C", amountIn: 6, linkage: reimbursement, date: new Date("2026-10-12") });
      await link(user.id, r1.id, [[partial.id, 10], [full.id, 12], [plain.id, 5]]);
      await link(user.id, r2.id, [[over.id, 15], [partial.id, 5]]);

      let tab = await overview(user.id);
      assert.deepEqual(tab.owed.map((item) => [item.id, item.owed, item.covered, item.outstanding]), [
        [unlinked.id, 8.5, 0, 8.5],
        [partial.id, 30, 15, 15],
      ]);
      assert.deepEqual(tab.unused.map((item) => [item.id, item.amountIn, item.used, item.outstanding]), [
        [r3.id, 6, 0, 6],
        [r1.id, 40, 27, 13],
      ]);
      assert.deepEqual(tab.totals, { owed: 23.5, unused: 19 });
      // Each row carries what its icon needs: the category, and the image when it has one.
      assert.deepEqual([tab.owed[0].category, tab.owed[0].imageId, tab.unused[0].imageId], [null, null, null]);
      assert.deepEqual(tab.owed[1].links.map((item) => [item.transactionId, item.amount]), [[r1.id, 10], [r2.id, 5]]);

      // Resolved whatever the amounts, shown with the resolved rows, and undone.
      await resolveReimbursements(user.id, { ids: [partial.id, r3.id] }, actor);
      tab = await overview(user.id);
      assert.deepEqual(tab.owed.map((item) => item.id), [unlinked.id]);
      assert.deepEqual(tab.unused.map((item) => item.id), [r1.id]);
      assert.deepEqual(
        tab.resolved?.map((item) => [item.id, item.kind, item.outstanding]).sort(),
        [[partial.id, "owed", 15], [r3.id, "unused", 6]].sort(),
      );
      const entry = await TransactionService.getTransaction(partial.id, user.id);
      assert.ok((entry as { reimbursementResolvedAt?: Date | null }).reimbursementResolvedAt);
      await resolveReimbursements(user.id, { ids: [partial.id], resolved: false }, actor);
      assert.deepEqual((await overview(user.id)).owed.map((item) => item.id), [unlinked.id, partial.id]);
      // Only reimbursables and reimbursements can be resolved.
      await assert.rejects(resolveReimbursements(user.id, { ids: [plain.id] }, actor), /Only reimbursable expenses and reimbursements/);
      // Unlinking puts the money back as unused and the expenses as owed.
      await unlinkRepayment(user.id, r2.id, actor);
      tab = await overview(user.id);
      assert.deepEqual(tab.unused.map((item) => [item.id, item.outstanding]), [[r2.id, 20], [r1.id, 13]]);
      assert.deepEqual(tab.owed.map((item) => [item.id, item.outstanding]), [[unlinked.id, 8.5], [over.id, 10], [partial.id, 20]]);
      assert.deepEqual((await auditLinks({ userId: user.id })).findings, []);
    }),
  ));

test("a suggested link shows in the review queue and on the tab, and confirming links it", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const a = await tx({ description: "GRAB", label: "Grab", amountOut: 12, date: new Date("2026-09-02") });
      const b = await tx({ description: "SHOPEE", label: "Shopee", amountOut: 8, date: new Date("2026-09-05") });
      await setReimbursable(user.id, { ids: [a.id, b.id], note: "Madeline" }, actor);

      const repayment = await tx({
        description: "INCOMING PAYNOW FROM: LEE YOON LI MADELINE GRAB OTHER",
        amountIn: 15,
        date: new Date("2026-09-10"),
        entrySource: "assistant",
        reviewStatus: "to_review",
      });
      const unrelated = await tx({ description: "PAYNOW FROM SAM", amountIn: 12, date: new Date("2026-09-10"), reviewStatus: "to_review" });

      const queue = await TransactionReview.queue(user.id, { status: "to_review", limit: 50, offset: 0 } as never);
      assert.equal(queue.transactions.find((item) => item.id === unrelated.id)?.reimbursementProposal, null);
      const proposal = queue.transactions.find((item) => item.id === repayment.id)?.reimbursementProposal;
      assert.ok(proposal);
      assert.equal(proposal.named, true);
      assert.deepEqual(proposal.links.map((item) => [item.transactionId, item.amount]), [[a.id, 12], [b.id, 3]]);
      assert.equal(proposal.marksReimbursement, true);

      // Nothing is linked until confirmed; then the rest stays owed.
      assert.equal(await db.reimbursementLink.count({ where: { userId: user.id } }), 0);
      await confirmRepayment(user.id, { transactionId: repayment.id, links: proposal.links.map((item) => ({ transactionId: item.transactionId, amount: item.amount })) }, actor);
      const saved = await db.transaction.findUniqueOrThrow({ where: { id: repayment.id }, include: { category: true } });
      assert.equal((saved.linkage as { type: string }).type, "reimbursement");
      assert.equal(saved.category?.name, "Reimbursement");
      assert.equal(saved.reviewStatus, "reviewed");
      assert.deepEqual((await auditLinks({ userId: user.id })).findings, []);
      let tab = await overview(user.id);
      assert.deepEqual(tab.owed.map((item) => [item.id, item.outstanding]), [[b.id, 5]]);
      assert.deepEqual(tab.unused, []);

      // A Reimbursement naming no one gets only an exact suggestion, on the tab too.
      const rest = await tx({ description: "PAYLAH RECEIVE", amountIn: 5, linkage: { type: "reimbursement" }, date: new Date("2026-09-20") });
      tab = await overview(user.id);
      assert.deepEqual(tab.unused[0].suggestion?.links.map((item) => [item.transactionId, item.amount]), [[b.id, 5]]);
      assert.equal(tab.unused[0].suggestion?.match, "exact");
      await confirmRepayment(user.id, { transactionId: rest.id, links: [{ transactionId: b.id, amount: 5 }] }, actor);
      tab = await overview(user.id);
      assert.deepEqual([tab.owed, tab.unused], [[], []]);
      // An over-link is refused by the links service and changes nothing.
      await assert.rejects(
        confirmRepayment(user.id, { transactionId: unrelated.id, links: [{ transactionId: a.id, amount: 12 }] }, actor),
        /would be reimbursed/,
      );
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: unrelated.id } })).linkage, null);
    }),
  ));

test("review actions: edit, a partial repayment's rest (and undo), Not a repayment stays dismissed, Later", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const income = await db.category.create({ data: { userId: user.id, name: "Income" } });
      const items = [];
      for (const [day, amount] of [["2026-12-01", 6], ["2026-12-02", 4.5], ["2026-12-03", 9.5]] as const)
        items.push(await tx({ description: "GRAB", amountOut: amount, date: new Date(day) }));
      const after = await tx({ description: "GRAB", amountOut: 3, date: new Date("2026-12-20") });
      await setReimbursable(user.id, { ids: [...items, after].map((item) => item.id), note: "Madeline" }, actor);
      const paynow = (amountIn: number, day: string) =>
        tx({ description: "INCOMING PAYNOW FROM MADELINE", amountIn, date: new Date(day), entrySource: "assistant", reviewStatus: "to_review" });
      const queueProposal = async (id: string) =>
        (await TransactionReview.queue(user.id, { status: "to_review", limit: 50, offset: 0 } as never)).transactions.find((item) => item.id === id)
          ?.reimbursementProposal ?? null;

      // A lump sum: everything owed before it (not the item after), with the rest unlinked.
      const lump = await paynow(100, "2026-12-13");
      const proposal = await queueProposal(lump.id);
      assert.ok(proposal);
      assert.equal(proposal.match, "oldest_first");
      assert.deepEqual(proposal.links.map((link) => link.transactionId), items.map((item) => item.id));
      assert.equal(proposal.total, 20);
      assert.equal(proposal.unallocated, 80);

      // Full matching for the tab: the payer's items, in the order picked.
      const match = await matchRepayment(user.id, { transactionId: lump.id, order: "date_range", dateFrom: "2026-12-02", dateTo: "2026-12-31" });
      assert.equal(match.scope, "named");
      assert.deepEqual(match.candidates.map((item) => [item.transactionId, item.amount]), [[items[0].id, 0], [items[1].id, 4.5], [items[2].id, 9.5]]);
      assert.equal(match.total, 14);

      // Edited (Review…): two items, replacing; the rest is Income, so not unused money.
      const confirmed = await confirmRepayment(
        user.id,
        { transactionId: lump.id, links: [{ transactionId: items[0].id, amount: 6 }, { transactionId: items[2].id, amount: 9.5 }], replace: true, remainderCategoryId: income.id },
        actor,
      );
      assert.deepEqual(confirmed.rest, { amount: 84.5, category: { id: income.id, name: "Income" } });
      let tab = await overview(user.id);
      assert.deepEqual(tab.unused, []);
      assert.deepEqual(tab.owed.map((item) => item.id), [after.id, items[1].id]);
      const rest = tab.resolved?.find((item) => item.id === lump.id);
      assert.equal(rest?.kind, "rest");
      assert.equal(rest?.restCategory?.name, "Income");
      let saved = await db.transaction.findUniqueOrThrow({ where: { id: lump.id }, include: { reimbursementRemainderCategory: true } });
      assert.equal(saved.reviewStatus, "reviewed");
      assert.deepEqual(reimbursementRestBucket(saved), { amount: 84.5, category: saved.reimbursementRemainderCategory });
      assert.deepEqual((await auditLinks({ userId: user.id })).findings, []);

      // Undo: the rest is unused reimbursement money again.
      await setRemainder(user.id, { transactionId: lump.id, categoryId: null }, actor);
      tab = await overview(user.id);
      assert.deepEqual(tab.unused.map((item) => [item.id, item.outstanding]), [[lump.id, 84.5]]);
      // Leaving the Reimbursement mark clears the rest's category too (the trigger).
      await setRemainder(user.id, { transactionId: lump.id, categoryId: income.id }, actor);
      await unlinkRepayment(user.id, lump.id, actor);
      await TransactionService.updateTransaction(lump.id, user.id, { linkage: null as never });
      saved = await db.transaction.findUniqueOrThrow({ where: { id: lump.id }, include: { reimbursementRemainderCategory: true } });
      assert.equal(saved.reimbursementRemainderCategoryId, null);
      await assert.rejects(setRemainder(user.id, { transactionId: lump.id, categoryId: income.id }, actor), /Only a Reimbursement/);

      // Not a repayment: no suggestion, the Reimbursement mark goes, and classifying it again doesn't bring it back.
      const gift = await paynow(4.5, "2026-12-14");
      await TransactionService.updateTransaction(gift.id, user.id, { linkage: { type: "reimbursement" } as never });
      assert.ok(await queueProposal(gift.id));
      const dismissed = await dismissRepayment(user.id, { transactionId: gift.id }, actor);
      assert.equal(dismissed.clearedReimbursement, true);
      let row = await db.transaction.findUniqueOrThrow({ where: { id: gift.id }, include: { category: true } });
      assert.equal(row.linkage, null);
      assert.equal(row.category, null);
      assert.ok(row.repaymentSuggestionDismissedAt);
      assert.deepEqual((row.metadata as { userEdits: { fields: string[] } }).userEdits.fields, ["category", "linkage"]);
      assert.equal(await queueProposal(gift.id), null);
      await TransactionService.updateTransaction(gift.id, user.id, { linkage: { type: "reimbursement" } as never });
      assert.equal(await queueProposal(gift.id), null);
      assert.equal((await overview(user.id)).unused.find((item) => item.id === gift.id)?.suggestion ?? null, null);
      // Undone: suggested again.
      await dismissRepayment(user.id, { transactionId: gift.id, dismissed: false }, actor);
      assert.ok(await queueProposal(gift.id));

      // Later: marked a Reimbursement and reviewed, left for the tab with its suggestion.
      const later = await paynow(9.5, "2026-12-15");
      const deferred = await deferRepayment(user.id, later.id, actor);
      assert.equal(deferred.markedReimbursement, true);
      row = await db.transaction.findUniqueOrThrow({ where: { id: later.id }, include: { category: true } });
      assert.equal(row.reviewStatus, "reviewed");
      assert.equal(row.category?.name, "Reimbursement");
      assert.equal(await db.reimbursementLink.count({ where: { userId: user.id, reimbursementTransactionId: later.id } }), 0);
      tab = await overview(user.id);
      assert.ok(tab.unused.find((item) => item.id === later.id)?.suggestion);
    }),
  ));
