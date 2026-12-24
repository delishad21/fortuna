process.env.CHAT_ENCRYPTION_KEY_V1 ??= Buffer.alloc(32, 9).toString("base64");
import { test } from "node:test";
import assert from "node:assert/strict";
import { Prisma, type PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { AssistantEntries } from "../transactions/assistant-entries.service";
import { CreateEntrySchema } from "../transactions/assistant-entries";
import { setReimbursable } from "../reimbursements/reimbursables.service";
import { withUserEdits } from "../transactions/resend-guard";
import { syncJourneyRule } from "./journey-rule";
import { SIMPLYGO_ACTOR } from "./writer";
import { classifyJourneys, relabelCandidates, type PassCall } from "./instruction-pass";
import { parseDecisions, type PassRequest } from "./instruction-pass.core";

/**
 * The instruction pass over SimplyGo journeys against a disposable database,
 * with the model mocked. The riders and rides are made up after 19 and 20 Dec.
 */

async function setup(db: PrismaClient, name: string) {
  const user = await db.user.create({ data: { username: name } });
  await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
  const uob = await db.financialAccount.create({ data: { userId: user.id, name: "UOB Credit Card", type: "credit_card" } });
  const uobCard = await db.card.create({ data: { userId: user.id, accountId: uob.id, last4: "4591" } });
  const dbs = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", type: "savings" } });
  const dbsCard = await db.card.create({ data: { userId: user.id, accountId: dbs.id, last4: "6640" } });
  const transport = await db.category.create({ data: { userId: user.id, name: "Transportation" } });
  // The add-on is on, with its "journeys are MRT/Bus" rule.
  await db.simplyGoConnection.create({ data: { userId: user.id, enabled: true, deviceId: `${name}-device` } });
  await syncJourneyRule(user.id, db);
  const instruction = await db.classificationInstruction.create({
    data: {
      userId: user.id,
      text: "Journeys between Simei, Townsville and AMK are usually Madeline's. Exact duplicate journeys mean one each. Labels “MRT/Bus (Madeline)” and “MRT/Bus (Johan)”.",
      scopeType: "account",
      accountId: uob.id,
      kind: "lasting",
      author: "user",
    },
  });
  return { user, uob, uobCard, dbsCard, transport, instruction };
}

let n = 0;
async function journey(userId: string, cardId: string, date: string, time: string, from: string, to: string, fare: number) {
  const written = await AssistantEntries.upsert(
    userId,
    CreateEntrySchema.parse({
      externalId: `simplygo:history:test-${++n}`,
      date,
      time,
      description: `SimplyGo: ${from} - ${to}`,
      amountOut: fare,
      currency: "SGD",
      card: { id: cardId },
      metadata: { simplygo: { from, to, fare, legs: [{ started: time, ended: time, mode: "train", line: null, from, to, fare }], groupedBy: "fortuna" } },
    }),
    SIMPLYGO_ACTOR,
  );
  return written.transaction!.id;
}

const reply = (decisions: unknown[]) => JSON.stringify({ decisions });
const classification = async (db: PrismaClient, id: string) => {
  const row = await db.transaction.findUniqueOrThrow({ where: { id } });
  return { row, decision: (row.metadata as any).classification };
};

test("the MRT/Bus rule doesn't beat a scoped instruction: the journey keeps instruction_pending, with the rule's label and category as a fallback", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard, dbsCard, transport, instruction } = await setup(db, "pass-rule");
      const covered = await journey(user.id, uobCard.id, "2026-12-21", "08:21", "Simei", "Townsville Pr Sch", 2.11);
      const { row, decision } = await classification(db, covered);
      assert.deepEqual([row.label, row.categoryId], ["MRT/Bus", transport.id]);
      assert.equal(decision.decidedBy, "rule");
      assert.equal(decision.labelFromRule, true);
      assert.deepEqual(decision.instructionPending, [instruction.id]);
      assert.ok(row.reviewReasons.includes("instruction_pending"));

      // On a card no instruction covers, the rule decides as before.
      const other = await journey(user.id, dbsCard.id, "2026-12-21", "09:00", "Lakeside", "Blk 1", 2.07);
      const plain = await classification(db, other);
      assert.equal(plain.row.label, "MRT/Bus");
      assert.equal(plain.decision.decidedBy, "rule");
      assert.equal(plain.decision.instructionPending, undefined);
      assert.ok(!plain.row.reviewReasons.includes("instruction_pending"));

      // A decision naming the instruction (update_transaction's path) sets the label; the category stays the rule's.
      await AssistantEntries.update(user.id, { id: covered }, { decision: { label: "MRT/Bus (Madeline)", instructionIds: [instruction.id], confidence: 0.9 } }, { actorType: "api_token" });
      const decided = await classification(db, covered);
      assert.deepEqual([decided.row.label, decided.row.categoryId], ["MRT/Bus (Madeline)", transport.id]);
      assert.equal(decided.decision.decidedBy, "instruction");
      assert.equal(decided.decision.instructionPending, undefined);
      assert.ok(decided.row.reviewReasons.includes("assistant_category"));
    }),
  ));

test("the pass never touches an entry the user owns: reviewed ones go as context only, and one reviewed while the model thinks is left alone", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard, instruction } = await setup(db, "pass-owned");
      const free = await journey(user.id, uobCard.id, "2026-12-20", "12:15", "Blk 233", "Bedok Mkt Pl", 1.28);
      const twin = await journey(user.id, uobCard.id, "2026-12-20", "12:15", "Blk 233", "Bedok Mkt Pl", 1.28);
      const reviewed = await journey(user.id, uobCard.id, "2026-12-20", "18:54", "Simei", "Blk 560A", 2.5);
      const edited = await journey(user.id, uobCard.id, "2026-12-20", "17:03", "Downtown East", "Blk 233", 1.75);
      await db.transaction.update({ where: { id: reviewed }, data: { reviewStatus: "reviewed", reviewedAt: new Date(), label: "MRT/Bus (Johan)" } });
      const editedRow = await db.transaction.findUniqueOrThrow({ where: { id: edited } });
      await db.transaction.update({ where: { id: edited }, data: { label: "MRT/Bus (Johan)", metadata: withUserEdits(editedRow.metadata, ["label"]) as Prisma.InputJsonValue } });

      let asked: PassRequest | null = null;
      const classify: PassCall = async (_userId, input) => {
        asked = input;
        // The user reviews the twin before the answer comes back.
        await db.transaction.update({ where: { id: twin }, data: { reviewStatus: "reviewed", reviewedAt: new Date() } });
        return {
          reply: reply([free, twin, reviewed, edited].map((id) => ({ id, label: "MRT/Bus (Madeline)", instructionIds: [instruction.id], reimbursable: { note: "Madeline" } }))),
        };
      };
      const result = await classifyJourneys(user.id, [free, twin, reviewed, edited], { db, request: classify });
      assert.deepEqual(result, { status: "ok", asked: 2, decided: 1, reimbursable: 1, left: 1 });
      const sent = asked as unknown as PassRequest;
      assert.deepEqual(sent.entries.filter((entry) => entry.decide).map((entry) => entry.id).sort(), [free, twin].sort());
      assert.deepEqual(sent.entries.filter((entry) => !entry.decide).map((entry) => [entry.id, entry.label]).sort(), [[edited, "MRT/Bus (Johan)"], [reviewed, "MRT/Bus (Johan)"]].sort());

      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: free } })).label, "MRT/Bus (Madeline)");
      for (const [id, label] of [[twin, "MRT/Bus"], [reviewed, "MRT/Bus (Johan)"], [edited, "MRT/Bus (Johan)"]]) {
        const row = await db.transaction.findUniqueOrThrow({ where: { id } });
        assert.deepEqual([row.label, row.reimbursable], [label, false]);
      }

      // A decision that names no instruction covering the entry isn't applied.
      const another = await journey(user.id, uobCard.id, "2026-12-21", "08:41", "Lakeside", "Blk 1", 2.07);
      const unnamed = await classifyJourneys(user.id, [another], { db, request: async () => ({ reply: reply([{ id: another, label: "MRT/Bus (Johan)", instructionIds: ["something-else"] }]) }) });
      assert.deepEqual(unnamed, { status: "ok", asked: 1, decided: 0, reimbursable: 0, left: 1 });
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: another } })).label, "MRT/Bus");
    }),
  ));

test("a note that is exactly a name already used in Owed by says who owes it; any other note leaves Owed by empty", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard, dbsCard, instruction } = await setup(db, "pass-owed-by");
      const ride = (from: string) => journey(user.id, uobCard.id, "2026-12-22", "08:21", from, "Townsville Pr Sch", 2.11);
      const saved = async (id: string) => {
        const row = await db.transaction.findUniqueOrThrow({ where: { id }, include: { reimbursableShares: true } });
        return [row.reimbursable, row.reimbursableNote, row.reimbursableOwedBy, row.reimbursableShares.map((share) => share.name)];
      };
      const decide = (decisions: Array<[string, { note?: string; owedBy?: string | null }]>) =>
        classifyJourneys(user.id, decisions.map(([id]) => id), {
          db,
          request: async () => ({
            reply: reply(decisions.map(([id, reimbursable]) => ({ id, label: "MRT/Bus (Madeline)", instructionIds: [instruction.id], reimbursable }))),
          }),
        });

      // No one owes anything as "Madeline" yet, and another user's names don't count.
      const other = await setup(db, "pass-owed-by-other");
      const theirs = await journey(other.user.id, other.dbsCard.id, "2026-12-22", "07:00", "Bedok", "Simei", 1.5);
      await setReimbursable(other.user.id, { ids: [theirs], owedBy: "Madeline" }, SIMPLYGO_ACTOR);
      const early = await ride("Simei");
      await decide([[early, { note: "Madeline" }]]);
      assert.deepEqual(await saved(early), [true, "Madeline", null, [null]]);

      for (const name of ["Madeline", "Ken"]) {
        const lent = await journey(user.id, dbsCard.id, "2026-12-22", "07:00", "Bedok", name, 1.5);
        await setReimbursable(user.id, { ids: [lent], owedBy: name }, SIMPLYGO_ACTOR);
      }
      const [named, spelled, sentence, unknown, none, given] = [await ride("A"), await ride("B"), await ride("C"), await ride("D"), await ride("E"), await ride("F")];
      const result = await decide([
        [named, { note: "Madeline", owedBy: null }],
        [spelled, { note: "madeline" }],
        [sentence, { note: "Madeline's ride" }],
        [unknown, { note: "Alice" }],
        [none, {}],
        [given, { note: "Madeline", owedBy: "Ken" }],
      ]);
      assert.deepEqual(result, { status: "ok", asked: 6, decided: 6, reimbursable: 6, left: 0 });
      assert.deepEqual(await saved(named), [true, "Madeline", "Madeline", ["Madeline"]]);
      assert.deepEqual(await saved(spelled), [true, "madeline", "Madeline", ["Madeline"]]);
      assert.deepEqual(await saved(sentence), [true, "Madeline's ride", null, [null]]);
      assert.deepEqual(await saved(unknown), [true, "Alice", null, [null]]);
      assert.deepEqual(await saved(none), [true, null, null, [null]]);
      assert.deepEqual(await saved(given), [true, "Madeline", "Ken", ["Ken"]]);
      // The entry marked before is left as it was.
      assert.deepEqual(await saved(early), [true, "Madeline", null, [null]]);
    }),
  ));

test("no covering instruction, no call; a failed call leaves the journeys flagged", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard, dbsCard, instruction } = await setup(db, "pass-none");
      let calls = 0;
      const elsewhere = await journey(user.id, dbsCard.id, "2026-12-21", "08:41", "Lakeside", "Blk 1", 2.07);
      assert.deepEqual(await classifyJourneys(user.id, [elsewhere], { db, request: async () => (calls++, { reply: "{}" }) }), { status: "not_covered" });
      assert.deepEqual(await classifyJourneys(user.id, [], { db, request: async () => (calls++, { reply: "{}" }) }), { status: "none" });
      assert.equal(calls, 0);

      const id = await journey(user.id, uobCard.id, "2026-12-21", "08:21", "Simei", "Townsville Pr Sch", 2.11);
      const failed = await classifyJourneys(user.id, [id], {
        db,
        request: async () => {
          throw new Error("Codex model catalog is unavailable. Try again shortly.");
        },
      });
      assert.equal(failed.status, "failed");
      const { row, decision } = await classification(db, id);
      assert.equal(row.label, "MRT/Bus");
      assert.deepEqual(decision.instructionPending, [instruction.id]);

      // An answer that isn't JSON decides nothing.
      const garbled = await classifyJourneys(user.id, [id], { db, request: async () => ({ reply: "Sure! Here you go." }) });
      assert.deepEqual(garbled, { status: "ok", asked: 1, decided: 0, reimbursable: 0, left: 1 });
      assert.deepEqual(parseDecisions('```json\n{"decisions":[{"id":"a","label":"L","instructionIds":["i"]},{"id":"b"}]}\n```').map((d) => d.id), ["a"]);
    }),
  ));

test("once: journeys from 15 Dec the backfill labelled plain MRT/Bus are decided again, reviewed or not, but never one whose label the user set", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard, transport, instruction } = await setup(db, "pass-relabel");
      // 19 Dec Orchard → Simei: the user labelled one Johan's; the backfill left the other plain MRT/Bus.
      const backfilled = await journey(user.id, uobCard.id, "2026-12-19", "10:00", "Orchard NSEW", "Simei", 2.15);
      const theirs = await journey(user.id, uobCard.id, "2026-12-19", "10:00", "Orchard NSEW", "Simei", 2.15);
      const handSet = await journey(user.id, uobCard.id, "2026-12-19", "18:00", "Simei", "Blk 457", 2.49);
      const before = await journey(user.id, uobCard.id, "2026-12-14", "10:00", "Simei", "Ang Mo Kio", 1.9);
      const reviewedAt = new Date("2026-12-19T10:46:00Z");
      for (const id of [backfilled, theirs, handSet, before]) {
        const row = await db.transaction.findUniqueOrThrow({ where: { id } });
        const edits = id === backfilled || id === before ? ["category" as const] : ["category" as const, "label" as const];
        await db.transaction.update({
          where: { id },
          data: {
            reviewStatus: "reviewed",
            reviewedAt,
            label: id === theirs ? "MRT/Bus (Johan)" : "MRT/Bus",
            metadata: withUserEdits(row.metadata, edits) as Prisma.InputJsonValue,
          },
        });
      }
      assert.deepEqual(await relabelCandidates(user.id, db), [backfilled]);

      const classify: PassCall = async (_userId, input) => {
        assert.deepEqual(input.entries.map((entry) => [entry.id, entry.decide, entry.sameAs !== null]).sort(), [[backfilled, true, true], [handSet, false, false], [theirs, false, true]].sort());
        return { reply: reply([{ id: backfilled, label: "MRT/Bus (Madeline)", category: "Food", reimbursable: { amount: null, note: "Madeline" }, instructionIds: [instruction.id], reason: "The other of the pair is Johan's" }]) };
      };
      const result = await classifyJourneys(user.id, [backfilled], { db, request: classify, relabel: new Set([backfilled]) });
      assert.deepEqual(result, { status: "ok", asked: 1, decided: 1, reimbursable: 1, left: 0 });
      const { row, decision } = await classification(db, backfilled);
      // Back in To review for the user to confirm; the category they set stays.
      assert.deepEqual([row.label, row.reimbursable, Number(row.reimbursableAmount), row.reimbursableNote], ["MRT/Bus (Madeline)", true, 2.15, "Madeline"]);
      assert.equal(row.categoryId, transport.id);
      assert.equal(row.reviewStatus, "to_review");
      assert.equal(decision.decidedBy, "instruction");
      assert.ok(row.reviewReasons.includes("assistant_category"));

      // Without the relabel, a reviewed entry is the user's.
      const reviewedAgain = await journey(user.id, uobCard.id, "2026-12-20", "12:15", "Blk 233", "Bedok Mkt Pl", 1.28);
      await db.transaction.update({ where: { id: reviewedAgain }, data: { reviewStatus: "reviewed", reviewedAt } });
      assert.deepEqual(await classifyJourneys(user.id, [reviewedAgain], { db, request: classify }), { status: "none" });
    }),
  ));
