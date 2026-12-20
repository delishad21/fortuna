import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { cleanOwedBy, namedItems, owedByFromNote, owedByKey, suggestAllocation } from "./reimbursables.core";
import { SetSchema, owedBy as OwedBySchema } from "./reimbursables.controller";
import {
  answerReimbursable,
  clearReimbursable,
  listRepaymentProposals,
  overview,
  owedByNames,
  renameOwedBy,
  setOwedBy,
  setReimbursable,
} from "./reimbursables.service";

const actor = { actorType: "trusted_service", actorId: "test" };

/** Notes and who the backfill reads from them (null: not confident, left empty). */
const NOTES: Array<[string | null, string | null]> = [
  ["Madeline", "Madeline"],
  [" Madeline: her half ", "Madeline"],
  ["Madeline, dinner", "Madeline"],
  ["Mary Ann (dinner)", "Mary Ann"],
  ["Priya Nair - concert tickets", "Priya Nair"],
  ["Sam – Grab home", "Sam"],
  ["Sam—Grab home", "Sam"],
  ["Ahmad bin Ali: futsal", "Ahmad bin Ali"],
  ["O'Brien", "O'Brien"],
  ["Mary-Jane", "Mary-Jane"],
  ["Émile: lunch", "Émile"],
  ["J. Tan", "J. Tan"],
  ["Mum", "Mum"],
  ["Madeline\nsecond line", "Madeline"],
  // Not a name, or not confidently one.
  ["Dinner", null],
  ["Dinner: Madeline", null],
  ["Half for Sam", null],
  ["half for Sam", null],
  ["her half", null],
  ["madeline", null],
  ["Madeline's share", null],
  ["Madeline owes for the movie", null],
  ["NTUC", null],
  ["Grab", null],
  ["Dec trip", null],
  ["bin Ali", null],
  ["Sam and Alex", null],
  ["One Two Three Four Five", null],
  ["", null],
  ["   ", null],
  [null, null],
];

test("the backfill reads a name only when the note gives one confidently", () => {
  for (const [note, name] of NOTES) assert.equal(owedByFromNote(note), name, JSON.stringify(note));
});

test("names are kept tidy and match without regard to case or spacing", () => {
  assert.equal(cleanOwedBy("  Mary   Ann "), "Mary Ann");
  assert.equal(cleanOwedBy(""), null);
  assert.equal(cleanOwedBy(null), null);
  assert.equal(cleanOwedBy(undefined), undefined);
  assert.equal(cleanOwedBy("x".repeat(100))?.length, 80);
  assert.equal(owedByKey(" MARY  ann"), "mary ann");
});

test("set_reimbursable takes an optional owedBy: a name, null to clear, at most 80 characters", () => {
  assert.equal(SetSchema.parse({ ids: ["a"], owedBy: "Madeline" }).owedBy, "Madeline");
  assert.equal(SetSchema.parse({ ids: ["a"], owedBy: null }).owedBy, null);
  assert.equal("owedBy" in SetSchema.parse({ ids: ["a"] }), false);
  assert.throws(() => SetSchema.parse({ ids: ["a"], owedBy: "x".repeat(81) }));
  assert.throws(() => SetSchema.parse({ ids: ["a"], owedBy: 3 }));
  assert.equal(OwedBySchema.parse(null), null);
});

test("Owed by is a hint for suggestions: money in naming the person favours their items", () => {
  const items = [
    { id: "dinner", date: "2026-10-01", outstanding: 20, note: "dinner", owedBy: "Priya Nair" },
    { id: "grab", date: "2026-10-02", outstanding: 20, note: null, owedBy: "Sam" },
  ];
  assert.deepEqual(namedItems(["PAYNOW FROM PRIYA NAIR"], items).map((item) => item.id), ["dinner"]);
  // Two items owe exactly the amount; the payer's name picks hers, not the oldest by chance.
  const named = suggestAllocation({ date: "2026-10-10", available: 20, texts: ["FROM SAM TAN"] }, items);
  assert.deepEqual([named?.named, named?.links], [true, [{ transactionId: "grab", amount: 20 }]]);
});

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "reimbursables-test-commit-token-secret-at-least-32";
  const user = await db.user.create({ data: { username: `owedby-${Date.now()}-${Math.random()}` } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS" } });
  const tx = (data: Record<string, unknown>) =>
    db.transaction.create({
      data: { userId: user.id, date: new Date("2026-09-01"), description: "tx", accountIdentifier: "DBS", ...data } as never,
    });
  return { user, tx };
}

test("the migration's backfill (SQL) reads the same names as owedByFromNote", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const rows = [];
      for (const [note] of NOTES) rows.push(await tx({ description: "SPEND", amountOut: 10, reimbursable: true, reimbursableNote: note }));
      const notOwed = await tx({ description: "PLAIN", amountOut: 10, reimbursableNote: null });
      const already = await tx({ description: "SET", amountOut: 10, reimbursable: true, reimbursableNote: "Sam", reimbursableOwedBy: "Alex" });
      const file = readFileSync(
        path.join(__dirname, "../../../prisma/migrations/20261217000200_reimbursable_owed_by/migration.sql"),
        "utf8",
      );
      const block = file.slice(file.indexOf("-- backfill:start"), file.indexOf("-- backfill:end"));
      assert.ok(block.includes("UPDATE"));
      const updated = await db.$executeRawUnsafe(block);
      const saved = new Map(
        (await db.transaction.findMany({ where: { userId: user.id }, select: { id: true, reimbursableOwedBy: true } })).map((row) => [row.id, row.reimbursableOwedBy]),
      );
      rows.forEach((row, index) => assert.equal(saved.get(row.id), NOTES[index][1], JSON.stringify(NOTES[index][0])));
      assert.equal(updated, NOTES.filter(([, name]) => name).length);
      // Rows not reimbursable, or already named, are left alone.
      assert.equal(saved.get(notOwed.id), null);
      assert.equal(saved.get(already.id), "Alex");
    }),
  ));

test("Owed by is set, kept, cleared and returned; names reuse their spelling; the tab groups by it", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const dinner = await tx({ description: "SUSHIRO", amountOut: 40, date: new Date("2026-09-03") });
      const bus = await tx({ description: "SimplyGo", amountOut: 2.5, date: new Date("2026-09-04") });
      const gift = await tx({ description: "FLOWERS", amountOut: 30, date: new Date("2026-09-05") });
      const salary = await tx({ description: "SALARY", amountIn: 3000 });

      // Optional: marking without a name works and leaves it empty.
      await setReimbursable(user.id, { ids: [gift.id], note: "Dinner" }, actor);
      // Set with the flag, and returned on the entry.
      const set = await setReimbursable(user.id, { ids: [dinner.id], amount: 20, owedBy: "  Madeline ", note: "her half" }, actor);
      assert.ok("transactions" in set);
      const { shares, ...flag } = set.transactions[0].reimbursable ?? {};
      assert.deepEqual(flag, { owed: 20, note: "her half", owedBy: "Madeline", resolved: false });
      // One person: one share owing it all.
      assert.deepEqual(shares?.map((share) => [share.name, share.owed]), [["Madeline", 20]]);
      // A name in another case joins the one in use.
      await setReimbursable(user.id, { ids: [bus.id], owedBy: "MADELINE" }, actor);
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: bus.id } })).reimbursableOwedBy, "Madeline");
      // Left out: kept, even when the amount or note change.
      await setReimbursable(user.id, { ids: [dinner.id], amount: 15 }, actor);
      const kept = await db.transaction.findUniqueOrThrow({ where: { id: dinner.id } });
      assert.deepEqual([Number(kept.reimbursableAmount), kept.reimbursableNote, kept.reimbursableOwedBy], [15, "her half", "Madeline"]);
      // A preview says who it would be.
      const preview = await setReimbursable(user.id, { ids: [gift.id], owedBy: "madeline", preview: true }, actor);
      assert.equal((preview as { matched: Array<{ owedBy?: string }> }).matched[0].owedBy, "Madeline");

      // The tab: owedBy on each item, null when not assigned (never guessed from the note).
      let tab = await overview(user.id);
      assert.deepEqual(
        tab.owed.map((item) => [item.id, item.owedBy, item.note]),
        [[gift.id, null, "Dinner"], [bus.id, "Madeline", null], [dinner.id, "Madeline", "her half"]],
      );

      // Several at once, only on reimbursables; what is owed and the note stay.
      const assigned = await setOwedBy(user.id, { ids: [gift.id, bus.id, salary.id], owedBy: "Sam Lee" }, actor);
      assert.equal(assigned.owedBy, "Sam Lee");
      assert.deepEqual(assigned.skipped.map((row) => row.id), [salary.id]);
      const giftAfter = await db.transaction.findUniqueOrThrow({ where: { id: gift.id } });
      assert.deepEqual([Number(giftAfter.reimbursableAmount), giftAfter.reimbursableNote], [30, "Dinner"]);
      await assert.rejects(setOwedBy(user.id, { ids: [salary.id], owedBy: "Sam" }, actor), /None of these is reimbursable/);

      // Names used, most recent first, case-insensitive, with counts.
      const names = await owedByNames(user.id);
      assert.deepEqual(names.names.map((entry) => [entry.name, entry.items, entry.open]), [["Sam Lee", 2, 2], ["Madeline", 1, 1]]);

      // Cleared by null, by an empty name, and with the flag (the trigger).
      await setOwedBy(user.id, { ids: [bus.id], owedBy: null }, actor);
      await setReimbursable(user.id, { ids: [gift.id], owedBy: "" }, actor);
      tab = await overview(user.id);
      assert.deepEqual(tab.owed.map((item) => [item.id, item.owedBy]), [[gift.id, null], [bus.id, null], [dinner.id, "Madeline"]]);
      await clearReimbursable(user.id, [dinner.id], actor);
      const cleared = await db.transaction.findUniqueOrThrow({ where: { id: dinner.id } });
      assert.deepEqual([cleared.reimbursable, cleared.reimbursableOwedBy], [false, null]);
      assert.deepEqual((await owedByNames(user.id)).names, []);

      // Each change is audited with who it was owed by before and after.
      const audits = await db.agentAuditEvent.findMany({ where: { userId: user.id, toolName: "set_reimbursable_owed_by" } });
      assert.equal(audits.length, 3);
    }),
  ));

test("a reimbursable answer's person becomes Owed by; a repayment naming them is suggested their items", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const concert = await tx({ description: "SISTIC", amountOut: 120, date: new Date("2026-10-01"), reviewStatus: "reviewed" });
      const other = await tx({ description: "GRAB", amountOut: 60, date: new Date("2026-10-02"), reviewStatus: "reviewed" });
      const answered = await answerReimbursable(
        user.id,
        concert.id,
        { prompt: "Is this shared?", context: { person: "Priya Nair", note: "concert" } },
        ["Half"],
        actor,
      );
      assert.deepEqual([answered.owed, answered.owedBy, answered.note], [60, "Priya Nair", "concert"]);
      await setReimbursable(user.id, { ids: [other.id], owedBy: "Sam" }, actor);
      const paynow = await tx({
        description: "PAYNOW FROM PRIYA NAIR",
        amountIn: 60,
        date: new Date("2026-10-05"),
        linkage: { type: "reimbursement" },
        reviewStatus: "reviewed",
      });
      const { proposals } = await listRepaymentProposals(user.id, { transactionId: paynow.id });
      assert.equal(proposals.length, 1);
      assert.equal(proposals[0].named, true);
      assert.deepEqual(proposals[0].links.map((link) => [link.transactionId, link.owedBy, link.amount]), [[concert.id, "Priya Nair", 60]]);
    }),
  ));

test("renaming a person changes every entry owed by them, refuses an empty or too long name, and merges into a name in use", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, tx } = await seed(db);
      const dinner = await tx({ description: "SUSHIRO", amountOut: 40, date: new Date("2026-09-03"), reviewStatus: "reviewed" });
      const bus = await tx({ description: "MRT/Bus (Madeline)", amountOut: 2.5, date: new Date("2026-09-04"), reviewStatus: "reviewed" });
      const movie = await tx({ description: "GV", amountOut: 15, date: new Date("2026-09-05"), reviewStatus: "reviewed" });
      const flowers = await tx({ description: "FLOWERS", amountOut: 30, date: new Date("2026-09-06"), reviewStatus: "reviewed" });
      await setReimbursable(user.id, { ids: [dinner.id, bus.id], owedBy: "Madeline", note: "her half" }, actor);
      await setReimbursable(user.id, { ids: [movie.id], owedBy: "Maddie" }, actor);
      await setReimbursable(user.id, { ids: [flowers.id], owedBy: "Sam" }, actor);
      // A resolved entry is renamed too.
      await db.transaction.update({ where: { id: dinner.id }, data: { reimbursementResolvedAt: new Date("2026-09-10") } });
      const owedBy = async (id: string) => (await db.transaction.findUniqueOrThrow({ where: { id } })).reimbursableOwedBy;

      // Refused: an empty name, over 80 characters, or a person no entry has.
      await assert.rejects(renameOwedBy(user.id, { from: "Madeline", to: "   " }, actor), /Enter a name/);
      await assert.rejects(renameOwedBy(user.id, { from: "Madeline", to: "M".repeat(81) }, actor), /at most 80 characters/);
      await assert.rejects(renameOwedBy(user.id, { from: "Nobody", to: "Sam" }, actor), /No entries are owed by Nobody/);
      assert.equal(await owedBy(dinner.id), "Madeline");

      // A plain rename, matched without regard to case or spacing; 80 characters is fine.
      const renamed = await renameOwedBy(user.id, { from: "  maddie ", to: " Madeline  Tan " }, actor);
      assert.deepEqual([renamed.from, renamed.to, renamed.merged, renamed.updated], ["Maddie", "Madeline Tan", null, 1]);
      assert.equal(await owedBy(movie.id), "Madeline Tan");
      await renameOwedBy(user.id, { from: "Madeline Tan", to: "M".repeat(80) }, actor);
      assert.equal(await owedBy(movie.id), "M".repeat(80));
      await renameOwedBy(user.id, { from: "M".repeat(80), to: "Maddie" }, actor);

      // The merge: renaming Madeline to "sam" joins Sam, under Sam's spelling. The preview says so and writes nothing.
      const preview = await renameOwedBy(user.id, { from: "Madeline", to: "sam", preview: true }, actor);
      assert.deepEqual([preview.preview, preview.to, preview.merged, preview.items, preview.updated], [true, "Sam", { name: "Sam", items: 1 }, 2, 2]);
      assert.equal(await owedBy(bus.id), "Madeline");
      const merged = await renameOwedBy(user.id, { from: "Madeline", to: "sam" }, actor);
      assert.deepEqual([merged.to, merged.merged, merged.updated], ["Sam", { name: "Sam", items: 1 }, 2]);
      assert.deepEqual(await Promise.all([dinner, bus, flowers, movie].map((row) => owedBy(row.id))), ["Sam", "Sam", "Sam", "Maddie"]);
      // What is owed and the note stay; the person's entries are one group on the tab and one name in suggestions.
      const bus2 = await db.transaction.findUniqueOrThrow({ where: { id: bus.id } });
      assert.deepEqual([Number(bus2.reimbursableAmount), bus2.reimbursableNote, bus2.description], [2.5, "her half", "MRT/Bus (Madeline)"]);
      assert.deepEqual((await owedByNames(user.id)).names.map((entry) => [entry.name, entry.items]).sort(), [["Maddie", 1], ["Sam", 3]]);
      const tab = await overview(user.id);
      assert.deepEqual(tab.owed.filter((item) => item.owedBy === "Sam").map((item) => item.id).sort(), [bus.id, flowers.id].sort());

      // A new spelling of the same name is a rename, not a merge.
      const respelled = await renameOwedBy(user.id, { from: "sam", to: "SAM" }, actor);
      assert.deepEqual([respelled.to, respelled.merged, respelled.updated], ["SAM", null, 3]);

      // One audit entry per entry changed, with the name before and after.
      const audits = await db.agentAuditEvent.findMany({
        where: { userId: user.id, toolName: "rename_reimbursable_owed_by", targetId: bus.id },
        orderBy: { createdAt: "asc" },
      });
      assert.deepEqual(
        audits.map((event) => [event.beforeValue, event.afterValue]),
        [
          [{ owedBy: "Madeline" }, { owedBy: "Sam", mergedInto: "Sam" }],
          [{ owedBy: "Sam" }, { owedBy: "SAM" }],
        ],
      );
    }),
  ));
