import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { validateDraftTransaction } from "../imports/hermes-workflow.utils";
import { forPayer, suggestAllocation } from "./reimbursables.core";
import { SetSchema } from "./reimbursables.controller";
import {
  clearReimbursable,
  confirmRepayment,
  listRepaymentProposals,
  matchRepayment,
  overview,
  owedByNames,
  renameOwedBy,
  setOwedBy,
  setReimbursable,
} from "./reimbursables.service";
import { cleanShares, owedBySummary, scaleShares, shareProgress } from "./shares.core";

const actor = { actorType: "trusted_service", actorId: "test" };

test("shares are tidied and checked: amounts over 0 in cents, each person once, names when several, at most the expense", () => {
  const ok = cleanShares([{ name: "  Alice ", amount: 30 }, { name: "Bob", amount: 25.5, note: " drinks " }], 90);
  assert.deepEqual(ok, {
    ok: true,
    shares: [{ name: "Alice", amount: 30, note: null }, { name: "Bob", amount: 25.5, note: "drinks" }],
    total: 55.5,
    owedBy: "Alice, Bob",
  });
  // One share with no name: reimbursable without saying who.
  assert.deepEqual(cleanShares([{ amount: 12 }], 12), { ok: true, shares: [{ name: null, amount: 12, note: null }], total: 12, owedBy: null });
  // Empty rows are left out.
  assert.equal(cleanShares([{ name: "Alice", amount: 10 }, { name: " ", amount: 0 }], 20).ok, true);
  const error = (result: ReturnType<typeof cleanShares>) => (result.ok ? "" : result.error);
  assert.match(error(cleanShares([], 10)), /who owes it/);
  assert.match(error(cleanShares([{ name: "Alice", amount: 0 }], 10)), /what Alice owes/);
  assert.match(error(cleanShares([{ name: "Alice", amount: 1.234 }], 10)), /two decimals/);
  assert.match(error(cleanShares([{ name: "Alice", amount: 5 }, { name: "alice ", amount: 5 }], 10)), /listed twice/);
  assert.match(error(cleanShares([{ name: "Alice", amount: 5 }, { amount: 5 }], 10)), /Give each person a name/);
  assert.match(error(cleanShares([{ name: "Alice", amount: 6 }, { name: "Bob", amount: 5 }], 10)), /11.00 together, more than the expense \(10.00\)/);
  assert.equal(owedBySummary([{ name: null }]), null);
});

test("a new total keeps each person's proportion, the last taking the rounding", () => {
  const people = [{ name: "A", amount: 10, note: null }, { name: "B", amount: 10, note: null }, { name: "C", amount: 10, note: null }];
  assert.deepEqual(scaleShares(people, 10).map((share) => share.amount), [3.33, 3.33, 3.34]);
  assert.deepEqual(scaleShares(people, 30), people);
  assert.deepEqual(scaleShares([], 8), [{ name: null, amount: 8, note: null }]);
});

test("repayments pay the people they name first, then whoever has something left, in order", () => {
  const shares = [
    { id: "a", name: "Alice Tan", amount: 30 },
    { id: "b", name: "Bob", amount: 25 },
  ];
  // Bob pays 25: his share is settled, Alice's is untouched.
  assert.deepEqual(
    shareProgress(shares, [{ amount: 25, texts: ["PAYNOW FROM BOB LIM", null] }]).map((line) => [line.id, line.repaid, line.left]),
    [["a", 0, 30], ["b", 25, 0]],
  );
  // A payment naming no one fills in order; one naming Bob beyond his share spills to Alice.
  assert.deepEqual(
    shareProgress(shares, [
      { amount: 10, texts: ["TRANSFER"] },
      { amount: 40, texts: ["FROM BOB"] },
    ]).map((line) => [line.id, line.repaid, line.left]),
    [["a", 25, 5], ["b", 25, 0]],
  );
  // Named payments are placed before unnamed ones, whatever their order.
  assert.deepEqual(
    shareProgress(shares, [
      { amount: 20, texts: ["TRANSFER"] },
      { amount: 30, texts: ["ALICE TAN"] },
    ]).map((line) => [line.id, line.left]),
    [["a", 0], ["b", 5]],
  );
  // No one named: the one share takes everything.
  assert.deepEqual(shareProgress([{ id: "x", name: null, amount: 12 }], [{ amount: 5, texts: ["FROM BOB"] }])[0].left, 7);
});

test("money in naming one of several people is matched to what that person has left", () => {
  const items = [
    {
      id: "dinner",
      date: "2026-10-01",
      outstanding: 55,
      note: null,
      owedBy: "Alice, Bob",
      shares: [{ name: "Alice", left: 30 }, { name: "Bob", left: 25 }],
    },
  ];
  assert.deepEqual(forPayer(["FROM BOB"], items).map((item) => item.outstanding), [25]);
  const suggestion = suggestAllocation({ date: "2026-10-05", available: 25, texts: ["PAYNOW FROM BOB"] }, items);
  assert.deepEqual([suggestion?.match, suggestion?.named, suggestion?.links], ["exact", true, [{ transactionId: "dinner", amount: 25 }]]);
  // Bob has paid his part: the dinner isn't offered for his money any more.
  assert.deepEqual(forPayer(["FROM BOB"], [{ ...items[0], shares: [{ name: "Alice", left: 30 }, { name: "Bob", left: 0 }] }]), []);
});

test("set_reimbursable takes shares instead of amount and owedBy", () => {
  assert.equal(SetSchema.parse({ ids: ["a"], shares: [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 25 }] }).shares?.length, 2);
  assert.throws(() => SetSchema.parse({ ids: ["a"], shares: [{ name: "Alice", amount: 30 }], owedBy: "Alice" }), /not both/);
  assert.throws(() => SetSchema.parse({ ids: ["a"], shares: [{ name: "Alice", amount: 30 }], amount: 30 }), /not both/);
  assert.throws(() => SetSchema.parse({ ids: ["a"], shares: [] }));
  assert.throws(() => SetSchema.parse({ ids: ["a"], shares: [{ name: "Alice", amount: -1 }] }));
});

test("a staged row can be owed by several people", () => {
  const row = { date: "2026-10-01", description: "DINNER", amountOut: 90, reimbursable: true, reimbursableAmount: 55 };
  assert.deepEqual(validateDraftTransaction({ ...row, reimbursableShares: [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 25 }], reimbursableOwedBy: "Alice, Bob" }), []);
  assert.deepEqual(validateDraftTransaction({ ...row, reimbursableShares: [{ name: "Alice", amount: 60 }, { name: "Bob", amount: 35 }] }), [
    "The people owe 95.00 together, more than the expense (90.00)",
  ]);
  assert.deepEqual(validateDraftTransaction({ ...row, reimbursableShares: "Alice" }), ["the people who owe it must be a list of names and amounts"]);
});

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "reimbursables-test-commit-token-secret-at-least-32";
  const user = await db.user.create({ data: { username: `shares-${Date.now()}-${Math.random()}` } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS" } });
  const tx = (data: Record<string, unknown>) =>
    db.transaction.create({
      data: { userId: user.id, date: new Date("2026-10-01"), description: "tx", accountIdentifier: "DBS", reviewStatus: "reviewed", ...data } as never,
    });
  const shares = async (id: string) =>
    (await db.reimbursableShare.findMany({ where: { transactionId: id }, orderBy: [{ position: "asc" }, { id: "asc" }] })).map((share) => [
      share.name,
      Number(share.amount),
    ]);
  return { user, tx, shares };
}

test("the migration's backfill makes one share per reimbursable from its owed-by and amount", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx, shares } = await seed(db);
      const named = await tx({ description: "DINNER", amountOut: 40, reimbursable: true, reimbursableAmount: 20, reimbursableOwedBy: "Madeline" });
      const unnamed = await tx({ description: "GRAB", amountOut: 12, reimbursable: true });
      const plain = await tx({ description: "COFFEE", amountOut: 5 });
      // As before the migration: no shares yet.
      await db.reimbursableShare.deleteMany({ where: { userId: user.id } });
      const file = readFileSync(path.join(__dirname, "../../../prisma/migrations/20261220000100_reimbursable_shares/migration.sql"), "utf8");
      const block = file.slice(file.indexOf("-- backfill:start"), file.indexOf("-- backfill:end"));
      assert.equal(await db.$executeRawUnsafe(block), 2);
      assert.deepEqual(await shares(named.id), [["Madeline", 20]]);
      assert.deepEqual(await shares(unnamed.id), [[null, 12]]);
      assert.deepEqual(await shares(plain.id), []);
      // Run again, nothing is added.
      assert.equal(await db.$executeRawUnsafe(block), 0);
    }),
  ));

test("the trigger keeps one share in step with writes that only know the transaction's fields", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx, shares } = await seed(db);
      // A split part or an older client: marked with an amount and a name.
      const dinner = await tx({ description: "DINNER", amountOut: 90, reimbursable: true, reimbursableAmount: 60, reimbursableOwedBy: "Alice" });
      assert.deepEqual(await shares(dinner.id), [["Alice", 60]]);
      await db.transaction.update({ where: { id: dinner.id }, data: { reimbursableAmount: 45, reimbursableOwedBy: "Sam" } });
      assert.deepEqual(await shares(dinner.id), [["Sam", 45]]);

      // Several people: the amount out falling below what they owe scales them; a total that followed the amount out follows it.
      await setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Alice", amount: 30 }, { name: "Bob", amount: 30 }, { name: "Cara", amount: 30 }] }, actor);
      await db.transaction.update({ where: { id: dinner.id }, data: { amountOut: 80 } });
      assert.deepEqual(await shares(dinner.id), [["Alice", 26.67], ["Bob", 26.67], ["Cara", 26.66]]);
      const after = await db.transaction.findUniqueOrThrow({ where: { id: dinner.id } });
      assert.deepEqual([Number(after.reimbursableAmount), after.reimbursableOwedBy], [80, "Alice, Bob, Cara"]);
      // An older client saving one name collapses to that person owing what it sent.
      await db.transaction.update({ where: { id: dinner.id }, data: { reimbursableOwedBy: "Alice", reimbursableAmount: 50 } });
      assert.deepEqual(await shares(dinner.id), [["Alice", 50]]);
      // Unmarked (or made a transfer): the shares go.
      await db.transaction.update({ where: { id: dinner.id }, data: { linkage: { type: "internal" } } });
      assert.deepEqual(await shares(dinner.id), []);
      void user;
    }),
  ));

test("several people on one expense: saved with their sum and names, repayments count against the right person, settled when all are", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx, shares } = await seed(db);
      const dinner = await tx({ description: "SUSHIRO", amountOut: 90, date: new Date("2026-10-01") });
      const grab = await tx({ description: "GRAB", amountOut: 20, date: new Date("2026-10-02") });
      await setReimbursable(user.id, { ids: [grab.id], owedBy: "Bob" }, actor);

      // Refused: more than the expense, or the same person twice.
      await assert.rejects(
        setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Alice", amount: 60 }, { name: "Bob", amount: 40 }] }, actor),
        /must be more than 0 and at most the expense/,
      );
      await assert.rejects(
        setReimbursable(user.id, { ids: [dinner.id], shares: [{ name: "Alice", amount: 6 }, { name: "ALICE", amount: 4 }] }, actor),
        /listed twice/,
      );
      const set = await setReimbursable(
        user.id,
        { ids: [dinner.id], shares: [{ name: "alice tan", amount: 30 }, { name: "bob", amount: 25 }], note: "dinner" },
        actor,
      );
      assert.ok("transactions" in set);
      assert.equal(set.owed, 55);
      // Names take the spelling in use (Bob); a new one is kept as typed.
      assert.equal(set.transactions[0].reimbursable?.owedBy, "alice tan, Bob");
      assert.deepEqual(set.transactions[0].reimbursable?.shares?.map((share) => [share.name, share.owed]), [["alice tan", 30], ["Bob", 25]]);
      assert.deepEqual(await shares(dinner.id), [["alice tan", 30], ["Bob", 25]]);

      // Saving only a new note keeps the people; a new amount scales them.
      await setReimbursable(user.id, { ids: [dinner.id], amount: 55, note: "sushi" }, actor);
      assert.deepEqual(await shares(dinner.id), [["alice tan", 30], ["Bob", 25]]);
      // As an older app sends it back (the joined names): the people stay.
      await setReimbursable(user.id, { ids: [dinner.id], amount: 55, owedBy: "alice tan, Bob" }, actor);
      assert.deepEqual(await shares(dinner.id), [["alice tan", 30], ["Bob", 25]]);

      // Both appear in the names used; several people can't be set at once with Owed by.
      assert.deepEqual((await owedByNames(user.id)).names.map((entry) => [entry.name, entry.items]), [["Bob", 2], ["alice tan", 1]]);
      const assign = await setOwedBy(user.id, { ids: [dinner.id, grab.id], owedBy: "Sam" }, actor);
      assert.deepEqual(assign.skipped.map((row) => [row.id, row.reason]), [[dinner.id, "Owed by several people; edit it to change who"]]);

      // Bob pays back 25: suggested against his share of the dinner only, then saved.
      const paynow = await tx({ description: "PAYNOW FROM BOB LIM", amountIn: 25, date: new Date("2026-10-05"), linkage: { type: "reimbursement" } });
      const { proposals } = await listRepaymentProposals(user.id, { transactionId: paynow.id });
      assert.deepEqual(proposals[0].links.map((link) => [link.transactionId, link.amount]), [[dinner.id, 25]]);
      const match = await matchRepayment(user.id, { transactionId: paynow.id });
      assert.deepEqual(
        match.candidates.map((item) => [item.transactionId, item.outstanding]),
        [[dinner.id, 25]],
        "the dinner offers Bob's 25 (Grab is now Sam's)",
      );
      await confirmRepayment(user.id, { transactionId: paynow.id, links: [{ transactionId: dinner.id, amount: 25 }] }, actor);
      let tab = await overview(user.id);
      const owedDinner = tab.owed.find((item) => item.id === dinner.id);
      assert.equal(owedDinner?.outstanding, 30);
      assert.deepEqual(owedDinner?.shares.map((line) => [line.name, line.owed, line.repaid, line.left]), [
        ["alice tan", 30, 0, 30],
        ["Bob", 25, 25, 0],
      ]);
      // Alice pays: the dinner is settled and leaves Owed to you.
      const alice = await tx({ description: "PAYNOW FROM ALICE", amountIn: 30, date: new Date("2026-10-06"), linkage: { type: "reimbursement" } });
      await confirmRepayment(user.id, { transactionId: alice.id, links: [{ transactionId: dinner.id, amount: 30 }] }, actor);
      tab = await overview(user.id);
      assert.equal(tab.owed.some((item) => item.id === dinner.id), false);

      // Renaming merges into a person already on the same expense.
      await renameOwedBy(user.id, { from: "alice tan", to: "Bob" }, actor);
      assert.deepEqual(await shares(dinner.id), [["Bob", 55]]);
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: dinner.id } })).reimbursableOwedBy, "Bob");

      // Unmarking removes them.
      await clearReimbursable(user.id, [dinner.id], actor);
      assert.deepEqual(await shares(dinner.id), []);
    }),
  ));
