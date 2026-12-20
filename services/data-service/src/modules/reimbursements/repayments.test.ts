import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { HermesWorkflowService } from "../imports/hermes-workflow.service";
import { overview, setReimbursable } from "./reimbursables.service";
import { type OpenShare, allCertain, planPayments, repaymentLabel, resolvePaymentDate } from "./repayments.core";
import { paidBack, planRepayments, recordRepayments, undoRepayments } from "./repayments.service";

const actor = { actorType: "assistant", actorId: "test" };

const share = (over: Partial<OpenShare> & { shareId: string }): OpenShare => ({
  transactionId: `t-${over.shareId}`,
  name: "Alice",
  date: "2026-12-01",
  description: "DINNER",
  label: null,
  note: null,
  owedBy: over.name === undefined ? "Alice" : over.name,
  owed: 20,
  left: 20,
  ...over,
});
const pay = (sender: string | null, amount: number | null, date: string | null = "2026-12-10") => ({ date, sender, amount });

test("a payment is certain when one share of the sender's has exactly it left, or only one share fits", () => {
  const shares = [
    share({ shareId: "a1", left: 20 }),
    share({ shareId: "a2", left: 35, date: "2026-12-05" }),
    share({ shareId: "b1", name: "Bob Tan", owedBy: "Bob Tan", left: 12 }),
  ];
  const [exact, partial, bob] = planPayments([pay("ALICE LIM", 20), pay("Alice Lim", 30), pay("BOB TAN", 5)], shares, []);
  assert.equal(exact.status, "certain");
  assert.deepEqual(exact.choice, { action: "link", links: [{ transactionId: "t-a1", shareId: "a1", amount: 20 }] });
  // a1 is paid off by the row above, so only a2 fits 30.
  assert.equal(partial.status, "certain");
  assert.deepEqual(partial.choice, { action: "link", links: [{ transactionId: "t-a2", shareId: "a2", amount: 30 }] });
  assert.match(partial.reason, /5\.00 stays owed/);
  assert.equal(bob.status, "certain");
  assert.ok(allCertain([exact, partial, bob]));
  assert.equal(repaymentLabel({ names: ["Alice"], sender: "ALICE LIM" }), "Reimbursement from Alice");
});

test("doubts go to the card: several shares, no single share fits, nobody named, unreadable, already logged", () => {
  const shares = [
    share({ shareId: "a1", left: 10, date: "2026-12-01" }),
    share({ shareId: "a2", left: 10, date: "2026-12-02" }),
    share({ shareId: "a3", left: 4, date: "2026-12-03" }),
    // After the payment: never a candidate.
    share({ shareId: "late", left: 10, date: "2026-12-20" }),
    share({ shareId: "anon", name: null, owedBy: null, note: "Cara's half", left: 7 }),
  ];
  const plans = planPayments(
    [pay("Alice", 10), pay("Alice", 14), pay("Dan", 3), pay("Cara Ng", 7), pay(null, null), pay("Eve", 8.5)],
    shares,
    [{ id: "logged", date: "2026-12-11", description: "RECEIVE MONEY FROM 9123", label: null, amountIn: 8.5 }],
  );
  assert.deepEqual(plans.map((plan) => plan.status), ["choose", "no_fit", "no_match", "certain", "unreadable", "duplicate"]);
  // Two shares have exactly 10 left: the oldest is suggested.
  assert.equal(plans[0].choice.action === "link" && plans[0].choice.links[0].shareId, "a1");
  assert.ok(!plans[0].candidates.some((candidate) => candidate.shareId === "late"));
  // 14 is more than any one of Alice's shares has left: the two left add up to it.
  assert.deepEqual(plans[1].choice, {
    action: "link",
    links: [
      { transactionId: "t-a2", shareId: "a2", amount: 10 },
      { transactionId: "t-a3", shareId: "a3", amount: 4 },
    ],
  });
  // Nobody named Dan: recorded without a link unless the user picks a share.
  assert.deepEqual(plans[2].choice, { action: "record" });
  assert.ok(plans[2].candidates.length > 0);
  // An unnamed share whose note names Cara.
  assert.equal(plans[3].choice.action === "link" && plans[3].choice.links[0].shareId, "anon");
  assert.deepEqual(plans[4].choice, { action: "skip" });
  assert.deepEqual(plans[5].choice, { action: "skip" });
  assert.match(plans[5].reason, /Already logged/);
  assert.equal(allCertain(plans), false);
});

test("the same payment twice in one screenshot is a duplicate of the row above", () => {
  const [first, second] = planPayments([pay("Alice", 5), pay("Alice", 5)], [share({ shareId: "a1", left: 30 })], []);
  assert.equal(first.status, "certain");
  assert.equal(second.status, "duplicate");
  assert.equal(second.duplicates[0].row, 0);
});

test("screenshot dates without a year are the latest such day not after today", () => {
  assert.equal(resolvePaymentDate("2026-12-03", "2026-12-20"), "2026-12-03");
  assert.equal(resolvePaymentDate("12-18", "2026-12-20"), "2026-12-18");
  assert.equal(resolvePaymentDate("20 Dec", "2026-12-20"), "2026-12-20");
  assert.equal(resolvePaymentDate("Dec 28", "2026-12-20"), "2025-12-28");
  assert.equal(resolvePaymentDate("02-30", "2026-12-20"), null);
  assert.equal(resolvePaymentDate("yesterday", "2026-12-20"), null);
});

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "repayments-test-commit-token-secret-at-least-32-chars";
  const user = await db.user.create({ data: { username: `repay-${Date.now()}-${Math.random()}` } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS-1" } });
  const paylahId = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "8888880012044058" } });
  await db.financialAccount.update({ where: { id: paylahId.accountId! }, data: { name: "Paylah" } });
  const expense = (data: Record<string, unknown>) =>
    db.transaction.create({
      data: { userId: user.id, date: new Date("2026-12-01"), description: "tx", accountIdentifier: "DBS-1", currency: "SGD", reviewStatus: "reviewed", ...data } as never,
    });
  const sharesOf = async (id: string) =>
    (await overview(user.id)).owed.find((item) => item.id === id)?.shares.map((s) => [s.name, s.repaid, s.left]) ?? "settled";
  return { user, paylahAccountId: paylahId.accountId!, expense, sharesOf };
}

test("certain matches are recorded at once as reviewed PayLah Reimbursements linked to the shares; Undo removes them", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, paylahAccountId, expense, sharesOf } = await seed(db);
      const dinner = await expense({ description: "BSM (88) PTE. LTD.", amountOut: 49.1 });
      await setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Ming Ann", amount: 24.5 }, { name: "Madeline", amount: 12 }] }, actor);
      // Waiting in To review: still a target.
      const clinic = await expense({ description: "DA CLINIC", amountOut: 77.85, date: new Date("2026-11-25"), reviewStatus: "to_review" });
      await setReimbursable(user.id, { ids: [clinic.id], owedBy: "Madeline" }, actor);

      const result = await recordRepayments(
        user.id,
        { payments: [{ date: "2026-12-20", time: "14:02", sender: "MING ANN", amount: 24.5, reference: "TF632601797706556859" }, { date: "2026-12-20", sender: "Madeline Lim", amount: 77.85 }] },
        actor,
        { conversationId: "conv-1" },
      );
      assert.equal(result.status, "applied");
      if (result.status !== "applied") return;
      assert.equal(result.batch.entries.length, 2);
      const entries = await db.transaction.findMany({ where: { userId: user.id, amountIn: { gt: 0 } }, include: { category: true }, orderBy: { amountIn: "asc" } });
      assert.equal(entries.length, 2);
      for (const entry of entries) {
        assert.equal(entry.accountId, paylahAccountId);
        assert.equal(entry.accountIdentifier, "8888880012044058");
        assert.equal(entry.category?.name, "Reimbursement");
        assert.equal((entry.linkage as any).type, "reimbursement");
        assert.equal(entry.reviewStatus, "reviewed");
        assert.equal(entry.reconciled, false);
        assert.equal(entry.entrySource, "assistant");
      }
      assert.equal(entries[0].label, "Reimbursement from Ming Ann");
      assert.equal(entries[0].description, "Paylah: received from MING ANN");
      assert.equal((entries[0].metadata as any).time, "14:02");
      assert.equal((entries[0].metadata as any).repayment.reference, "TF632601797706556859");
      assert.deepEqual(await sharesOf(dinner.id), [["Ming Ann", 24.5, 0], ["Madeline", 0, 12]]);
      const links = await db.reimbursementLink.findMany({ where: { userId: user.id } });
      assert.deepEqual(links.map((link) => [link.expenseTransactionId, Number(link.amount)]).sort(), [[clinic.id, 77.85], [dinner.id, 24.5]].sort());
      const audit = await db.agentAuditEvent.findMany({ where: { userId: user.id, toolName: { in: ["record_repayments", "record_repayment"] } } });
      assert.equal(audit.length, 3);

      // The same screenshot again: already logged, so nothing is added without asking.
      const again = await recordRepayments(user.id, { payments: [{ date: "2026-12-20", sender: "MING ANN", amount: 24.5 }] }, actor);
      assert.equal(again.status, "needs_confirmation");
      assert.equal(again.rows[0].status, "duplicate");
      assert.equal(again.rows[0].duplicates[0].sameSender, true);

      const undone = await undoRepayments(user.id, result.batch.batchId, actor);
      assert.deepEqual([undone.removed, undone.alreadyUndone, undone.conversationId], [2, false, "conv-1"]);
      assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 0);
      assert.equal(await db.reimbursementLink.count({ where: { userId: user.id } }), 0);
      assert.deepEqual(await sharesOf(dinner.id), [["Ming Ann", 0, 24.5], ["Madeline", 0, 12]]);
      assert.equal((await undoRepayments(user.id, result.batch.batchId, actor)).alreadyUndone, true);
    }),
  ));

test("with any doubt nothing is saved until the user's choices come back for the whole batch", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, expense, sharesOf } = await seed(db);
      const grab = await expense({ description: "GRAB", amountOut: 21.2 });
      const mcd = await expense({ description: "McDonalds", amountOut: 7.4, date: new Date("2026-12-02") });
      await setReimbursable(user.id, { ids: [grab.id], owedBy: "Madeline", amount: 10.6 }, actor);
      await setReimbursable(user.id, { ids: [mcd.id], owedBy: "Madeline" }, actor);
      const payments = [
        { date: "2026-12-10", sender: "Madeline", amount: 5 },
        { date: "2026-12-10", sender: "Unknown Person", amount: 3 },
      ];
      const plan = await planRepayments(user.id, { payments });
      assert.deepEqual(plan.rows.map((row) => row.status), ["choose", "no_match"]);
      const waiting = await recordRepayments(user.id, { payments }, actor);
      assert.equal(waiting.status, "needs_confirmation");
      assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 0);

      const mcdShare = plan.rows[0].candidates.find((candidate) => candidate.transactionId === mcd.id)!;
      const done = await recordRepayments(
        user.id,
        { payments, choices: [{ action: "link", links: [{ transactionId: mcd.id, shareId: mcdShare.shareId, amount: 5 }] }, { action: "skip" }] },
        actor,
      );
      assert.equal(done.status, "applied");
      if (done.status !== "applied") return;
      assert.equal(done.batch.entries.length, 1);
      assert.equal(done.batch.skipped, 1);
      assert.deepEqual(await sharesOf(mcd.id), [["Madeline", 5, 2.4]]);
      assert.deepEqual(await sharesOf(grab.id), [["Madeline", 0, 10.6]]);

      // A link to more than is left is refused, and nothing of the batch is saved.
      await assert.rejects(
        recordRepayments(user.id, { payments: [{ date: "2026-12-11", sender: "Madeline", amount: 9 }], choices: [{ action: "link", links: [{ transactionId: mcd.id, shareId: mcdShare.shareId, amount: 9 }] }] }, actor),
        /only 2\.40 left/,
      );
      assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 1);
    }),
  ));

test("Paid back: part of a person's share, today on PayLah, or another account", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, paylahAccountId, expense, sharesOf } = await seed(db);
      const dinner = await expense({ description: "DINNER", amountOut: 90 });
      await setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 25 }] }, actor);
      const shares = await db.reimbursableShare.findMany({ where: { transactionId: dinner.id }, orderBy: { position: "asc" } });
      const bob = shares[1];
      const batch = await paidBack(user.id, { transactionId: dinner.id, shareId: bob.id, amount: 10 }, { actorType: "trusted_service" });
      assert.equal(batch.entries[0].label, "Reimbursement from Bob");
      const entry = await db.transaction.findUniqueOrThrow({ where: { id: batch.entries[0].transactionId } });
      assert.equal(entry.accountId, paylahAccountId);
      assert.equal(entry.entrySource, "manual");
      assert.equal(entry.description, "Paid back by Bob");
      assert.deepEqual(await sharesOf(dinner.id), [["Alice", 0, 30], ["Bob", 10, 15]]);
      await assert.rejects(paidBack(user.id, { transactionId: dinner.id, shareId: bob.id, amount: 16 }, actor), /only 15\.00 left/);
      const other = await paidBack(user.id, { transactionId: dinner.id, shareId: bob.id, amount: 15, date: "2026-12-05", account: "DBS-1" }, actor);
      const second = await db.transaction.findUniqueOrThrow({ where: { id: other.entries[0].transactionId } });
      assert.equal(second.accountIdentifier, "DBS-1");
      assert.equal(second.date.toISOString().slice(0, 10), "2026-12-05");
      assert.deepEqual(await sharesOf(dinner.id), [["Alice", 0, 30], ["Bob", 25, 0]]);
    }),
  ));

test("a later PayLah statement confirms a recorded repayment instead of adding it again", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, expense, sharesOf } = await seed(db);
      const dinner = await expense({ description: "DINNER", amountOut: 40, date: new Date("2026-11-28") });
      await setReimbursable(user.id, { ids: [dinner.id], owedBy: "Madeline", amount: 20 }, actor);
      const result = await recordRepayments(user.id, { payments: [{ date: "2026-12-03", sender: "Madeline Tan", amount: 20 }] }, actor);
      assert.equal(result.status, "applied");
      if (result.status !== "applied") return;
      const recorded = result.batch.entries[0].transactionId;

      // PayLah's statement names the sender by phone number, and posts it a day later.
      const row = (date: string, description: string, amount: number, inbound = false) => ({
        date,
        description,
        accountIdentifier: "8888880012044058",
        currency: "SGD",
        ...(inbound ? { amountIn: amount } : { amountOut: amount }),
      });
      const payloads = [row("2026-12-01", "PAY MERCHANT 7-ELEVEN", 4.2), row("2026-12-04", "RECEIVE MONEY FROM 96450439", 20, true)];
      const draft = await db.importDraft.create({
        data: {
          userId: user.id,
          mode: "main",
          parserId: "dbs_paylah_statement",
          sourceFilename: "paylah-dec.pdf",
          sourceSha256: `sha-${Math.random()}`,
          status: "review",
          expiresAt: new Date("2099-01-01"),
          rows: {
            create: payloads.map((payload, rowIndex) => ({ rowIndex, parsedPayload: payload as never, currentPayload: payload as never, reviewStatus: "accepted" })),
          },
        },
      });
      const read = await HermesWorkflowService.getDraft(user.id, draft.id);
      assert.ok(read.reconcile);
      assert.deepEqual(read.reconcile.matched.map((match) => [match.rowIndex, match.transactionId]), [[1, recorded]]);
      assert.deepEqual(read.reconcile.gaps.map((gap) => gap.rowIndex), [0]);

      const selection = await HermesWorkflowService.prepareSelection(user.id, [draft.id], { actorType: "user" });
      assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v) => v.validation.errors)));
      const [committed] = await HermesWorkflowService.commitDrafts(
        user.id,
        selection.validations.map(({ draftId, validation }) => ({ draftId, confirmationToken: (validation as any).confirmationToken })),
        true,
        { actorType: "user" },
      );
      assert.equal(committed.importedCount, 1);
      // Still one repayment: confirmed, its label and link kept.
      const incoming = await db.transaction.findMany({ where: { userId: user.id, amountIn: { gt: 0 } } });
      assert.deepEqual(incoming.map((entry) => entry.id), [recorded]);
      assert.equal(incoming[0].reconciled, true);
      assert.equal(incoming[0].label, "Reimbursement from Madeline");
      assert.equal((incoming[0].metadata as any).statementDescription, "RECEIVE MONEY FROM 96450439");
      assert.equal(await sharesOf(dinner.id), "settled");
      // Confirmed by the statement: Undo leaves it alone.
      await assert.rejects(undoRepayments(user.id, result.batch.batchId, actor), /confirmed by a statement/);
    }),
  ));
