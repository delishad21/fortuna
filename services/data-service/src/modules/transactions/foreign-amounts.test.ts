import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { createAgentTransactionsRouter } from "./agent-transactions.controller";
import { analyticsRouter } from "../analytics/analytics.controller";
import { HermesWorkflowService } from "../imports/hermes-workflow.service";
import { estimateAmount, impliedRate, parseLocalAmount, readForeign, rowOriginal } from "./foreign-amounts";
import { scoreReconcilePair } from "../duplicates/reconcile-scoring";
import { buildReconcilePlan } from "../imports/reconcile-plan";

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

test("the implied rate weighs each sample by its foreign amount", () => {
  assert.equal(impliedRate([]), null);
  const rate = impliedRate([
    { date: day("2026-12-09"), originalAmount: 1030, localAmount: 8.28 },
    { date: day("2026-12-09"), originalAmount: 2717, localAmount: 21.83 },
    // A ¥1 card check at S$0.01 barely moves it.
    { date: day("2026-12-10"), originalAmount: 1, localAmount: 0.01 },
    { date: day("2026-12-10"), originalAmount: 0, localAmount: 5 },
  ])!;
  assert.equal(rate.samples, 3);
  assert.equal(rate.from, "2026-12-09");
  assert.equal(rate.to, "2026-12-10");
  assert.ok(Math.abs(rate.rate - 30.12 / 3748) < 1e-9);
  assert.equal(estimateAmount(777, rate.rate), 6.24);
  assert.equal(estimateAmount(0.1, rate.rate), 0.01);
});

test("answers read as amounts; a foreign currency sent as the amount becomes the original", () => {
  assert.equal(parseLocalAmount("8.28"), 8.28);
  assert.equal(parseLocalAmount("S$1,234.50"), 1234.5);
  assert.equal(parseLocalAmount("SGD 5"), 5);
  assert.equal(parseLocalAmount("about 5"), null);
  assert.equal(parseLocalAmount("0"), null);

  const legacy = readForeign({ amountOut: 1030, currency: "JPY" }, "SGD");
  assert.deepEqual(
    { ...legacy, warnings: legacy.warnings.length },
    { originalCurrency: "JPY", originalAmount: 1030, amountIn: null, amountOut: null, direction: "out", warnings: 1 },
  );
  const local = readForeign({ originalCurrency: "sgd", originalAmount: 12 }, "SGD");
  assert.equal(local.originalCurrency, null);
  assert.equal(local.amountOut, 12);
  const both = readForeign({ originalCurrency: "hkd", originalAmount: 32, amountOut: 5.28 }, "SGD");
  assert.equal(both.originalCurrency, "HKD");
  assert.equal(both.amountOut, 5.28);
});

test("statement rows give their original amount in either form", () => {
  assert.deepEqual(rowOriginal({ metadata: { originalCurrency: "jpy", originalAmount: "821" } }), { originalCurrency: "JPY", originalAmount: 821 });
  assert.deepEqual(rowOriginal({ metadata: { foreignCurrency: "USD", foreignAmount: 2.75 } }), { originalCurrency: "USD", originalAmount: 2.75 });
  assert.deepEqual(rowOriginal({ metadata: { foreignCurrency: "USD" } }), {});
});

test("reconcile scoring matches foreign entries by their original amount", () => {
  const statement = { date: "2026-12-11", description: "LAWSON KYOTO JP", amountIn: null, amountOut: 6.58 };
  // The estimate is far off, but the original amounts agree.
  const estimated = {
    date: "2026-12-09",
    description: "LAWSON",
    amountIn: null,
    amountOut: 9.9,
    originalCurrency: "JPY",
    originalAmount: 821,
    sgdAmountStatus: "estimated",
  };
  const byOriginal = scoreReconcilePair({ ...statement, originalCurrency: "JPY", originalAmount: 821 }, estimated);
  assert.ok(byOriginal);
  assert.equal(byOriginal.foreignAmount, true);
  assert.ok(byOriginal.reasons.includes("Same foreign amount (JPY 821.00)"));
  // Another original amount is another purchase.
  assert.equal(scoreReconcilePair({ ...statement, originalCurrency: "JPY", originalAmount: 777 }, estimated), null);
  // Without an original on the statement the estimate has to be close.
  assert.equal(scoreReconcilePair(statement, estimated), null);
  assert.ok(scoreReconcilePair(statement, { ...estimated, amountOut: 6.6 }));
  // A missing amount matches on date and merchant alone.
  const missing = { ...estimated, amountOut: null, sgdAmountStatus: "missing", metadata: { direction: "out" } };
  const byMerchant = scoreReconcilePair({ ...statement, date: "2026-12-09" }, missing);
  assert.ok(byMerchant);
  assert.ok(byMerchant.reasons.includes("SGD amount not known yet"));
  assert.equal(scoreReconcilePair({ ...statement, date: "2026-12-09", description: "FAMILYMART" }, missing), null);

  const plan = buildReconcilePlan({
    rows: [{ rowId: "r1", rowIndex: 0, selected: true, accountId: "a", ...statement }],
    entries: [{ id: "e1", accountId: "a", entrySource: "assistant", ...estimated, amountOut: 6.6 }],
  })!;
  assert.equal(plan.matched.length, 1);
  assert.match(plan.matched[0].warnings[0], /replaces the estimate/);
  assert.equal(plan.summary.amountWarnings, 0);
});

async function token(db: PrismaClient, userId: string, id: string, scopes: string[]) {
  await db.apiToken.create({
    data: { id, userId, name: id, secretHash: hashApiTokenSecret(`${id}-secret`), scopes },
  });
  return { Authorization: `Bearer pfa_${id}.${id}-secret`, "Content-Type": "application/json" };
}

async function serve(db: PrismaClient) {
  const app = express();
  app.use(express.json());
  app.use((_request, _response, next) => void withDatabase(db, async () => next()));
  app.use("/api/agent/transactions", createAgentTransactionsRouter(db));
  app.use("/api/analytics", analyticsRouter);
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) =>
    void response.status(500).json({ error: error.stack }),
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const call = async (method: string, route: string, headers: Record<string, string>, body?: unknown) => {
    const response = await fetch(`${base}${route}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { server, call };
}

const ENTRIES = "/api/agent/transactions";

async function setup(db: PrismaClient, name: string) {
  const user = await db.user.create({ data: { username: `${name}-${Date.now()}-${Math.random()}` } });
  await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
  const mari = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "MARI-2124", label: "MariBank" } });
  await db.category.create({ data: { userId: user.id, name: "Food" } });
  const writer = await token(db, user.id, `w${Math.random().toString(36).slice(2, 10)}`, ["transactions:write"]);
  const reviewer = await token(db, user.id, `r${Math.random().toString(36).slice(2, 10)}`, ["transactions:review"]);
  return { user, accountId: mari.accountId as string, writer, reviewer };
}

const foreignEntry = (externalId: string, extra: Record<string, unknown> = {}) => ({
  externalId,
  date: "2026-12-09",
  description: "LAWSON",
  account: "MARI-2124",
  originalCurrency: "JPY",
  originalAmount: 777,
  ...extra,
});

test("a foreign entry without its SGD amount is estimated from the user's own transactions, or missing", () =>
  withChatDb(async (db) => {
    const { user, writer, reviewer } = await setup(db, "fx-estimate");
    const { server, call } = await serve(db);
    try {
      // Nothing in HKD yet: missing, both amounts empty, and a question.
      const hkd = await call("POST", ENTRIES, writer, foreignEntry("fx-hkd", { description: "CHAGEE", originalCurrency: "HKD", originalAmount: 32 }));
      assert.equal(hkd.status, 201, JSON.stringify(hkd.body));
      const missing = hkd.body.transaction;
      assert.equal(missing.sgdAmountStatus, "missing");
      assert.equal(missing.amountOut, null);
      assert.equal(missing.amountIn, null);
      assert.equal(missing.originalCurrency, "HKD");
      assert.equal(missing.originalAmount, 32);
      assert.equal(missing.currency, "SGD");
      assert.equal(missing.direction, "out");
      assert.ok(missing.reviewReasons.includes("sgd_amount"));
      const asked = missing.questions.find((item: any) => item.field === "sgdAmount");
      assert.equal(asked.prompt, "SGD amount?");
      assert.equal(asked.context.estimate, null);
      assert.deepEqual(asked.options, []);

      // A statement row with both amounts and an answered entry make the JPY rate.
      await db.transaction.create({
        data: {
          userId: user.id, date: day("2026-11-30"), description: "DON QUIJOTE", amountOut: 21.83, accountIdentifier: "MARI-2124",
          entrySource: "statement", reconciled: true, originalCurrency: "JPY", originalAmount: 2717, sgdAmountSource: "statement",
        },
      });
      await db.transaction.create({
        data: {
          userId: user.id, date: day("2026-12-08"), description: "ASHIYU", amountOut: 8.28, accountIdentifier: "MARI-2124",
          entrySource: "assistant", originalCurrency: "JPY", originalAmount: 1030, sgdAmountSource: "user",
        },
      });
      // An estimate is no sample.
      await db.transaction.create({
        data: {
          userId: user.id, date: day("2026-12-08"), description: "FAMILYMART", amountOut: 50, accountIdentifier: "MARI-2124",
          entrySource: "assistant", originalCurrency: "JPY", originalAmount: 936, sgdAmountStatus: "estimated", sgdAmountSource: "estimate",
        },
      });
      const jpy = await call("POST", ENTRIES, writer, foreignEntry("fx-jpy"));
      assert.equal(jpy.status, 201, JSON.stringify(jpy.body));
      const estimated = jpy.body.transaction;
      const rate = (21.83 + 8.28) / (2717 + 1030);
      assert.equal(estimated.sgdAmountStatus, "estimated");
      assert.equal(estimated.sgdAmountSource, "estimate");
      assert.equal(estimated.amountOut, Math.round(777 * rate * 100) / 100);
      assert.equal(estimated.sgdEstimate.samples, 2);
      const prefilled = estimated.questions.find((item: any) => item.field === "sgdAmount");
      assert.equal(prefilled.context.estimate, estimated.amountOut);
      assert.deepEqual(prefilled.options.map((option: any) => option.id), ["estimate"]);

      // The message's own SGD amount is known; the old form (currency + amount) becomes the original.
      const given = await call("POST", ENTRIES, writer, foreignEntry("fx-given", { originalAmount: 821, amountOut: 6.58 }));
      assert.equal(given.body.transaction.sgdAmountStatus, "known");
      assert.equal(given.body.transaction.sgdAmountSource, "message");
      assert.equal(given.body.transaction.questions.length, 0);
      const legacy = await call("POST", ENTRIES, writer, { externalId: "fx-legacy", date: "2026-12-10", description: "LAWSON", account: "MARI-2124", amountOut: 576, currency: "JPY" });
      assert.equal(legacy.body.transaction.originalAmount, 576);
      assert.equal(legacy.body.transaction.sgdAmountStatus, "estimated");
      assert.ok(legacy.body.transaction.amountOut < 10);
      assert.equal(legacy.body.warnings.length, 1);

      // The review queue returns the fields and filters by the reason.
      const queue = await call("GET", `${ENTRIES}/review?reasons=sgd_amount`, reviewer);
      assert.equal(queue.status, 200);
      assert.ok(queue.body.reasons.sgd_amount >= 3);
      assert.ok(queue.body.transactions.every((entry: any) => entry.sgdAmountStatus !== "known"));

      // Missing amounts are counted on the dashboard.
      const overview = await call("GET", `/api/analytics/daily-overview?userId=${user.id}&today=2026-12-12`, {});
      assert.equal(overview.status, 200, JSON.stringify(overview.body));
      assert.equal(overview.body.attention.sgdAmounts.missing, 1);
      assert.equal(overview.body.attention.sgdAmounts.estimated, 3);
    } finally {
      server.close();
    }
  }));

test("answering the SGD amount question makes it known, records the source, and estimates the rest", () =>
  withChatDb(async (db) => {
    const { writer, reviewer } = await setup(db, "fx-answer");
    const { server, call } = await serve(db);
    try {
      const first = (await call("POST", ENTRIES, writer, foreignEntry("fx-a1", { description: "CHAGEE", originalCurrency: "HKD", originalAmount: 32 }))).body.transaction;
      const second = (await call("POST", ENTRIES, writer, foreignEntry("fx-a2", { description: "TAXI", originalCurrency: "HKD", originalAmount: 64 }))).body.transaction;
      assert.equal(second.sgdAmountStatus, "missing");
      const question = first.questions.find((item: any) => item.field === "sgdAmount");

      const bad = await call("POST", `${ENTRIES}/review/questions/answer`, reviewer, {
        transactionId: first.id, questionId: question.id, value: "about five",
      });
      assert.equal(bad.status, 400);

      const answered = await call("POST", `${ENTRIES}/review/questions/answer`, reviewer, {
        transactionId: first.id, questionId: question.id, value: "5.28", amountSource: "app", markReviewed: true,
      });
      assert.equal(answered.status, 200, answered.body.error ?? JSON.stringify(answered.body));
      const entry = answered.body.transaction;
      assert.equal(entry.amountOut, 5.28);
      assert.equal(entry.sgdAmountStatus, "known");
      assert.equal(entry.sgdAmountSource, "app");
      assert.equal(entry.questions.length, 0);
      assert.ok(!entry.reviewReasons.includes("sgd_amount"));
      assert.equal(entry.reviewStatus, "reviewed");
      assert.deepEqual(answered.body.applied.sgdAmount, {
        amount: 5.28, direction: "out", source: "app", originalCurrency: "HKD", originalAmount: 32,
      });
      const saved = await db.transaction.findUniqueOrThrow({ where: { id: first.id } });
      assert.equal((saved.metadata as any).previousSgdAmount.status, "missing");
      assert.equal((saved.metadata as any).previousSgdAmount.replacedBy, "app");

      // The other HKD entry is estimated from the answer now, and its question prefilled.
      const refreshed = (await call("GET", `${ENTRIES}/${second.id}`, writer)).body;
      const other = refreshed.transaction ?? refreshed;
      assert.equal(other.sgdAmountStatus, "estimated");
      assert.equal(other.amountOut, 10.56);
      const prefilled = other.questions.find((item: any) => item.field === "sgdAmount");
      assert.equal(prefilled.id, second.questions.find((item: any) => item.field === "sgdAmount").id);
      assert.equal(prefilled.context.estimate, 10.56);

      // Re-reading the alert (no SGD amount) leaves a known amount alone.
      const reread = await call("POST", ENTRIES, writer, foreignEntry("fx-a1", { description: "CHAGEE", originalCurrency: "HKD", originalAmount: 32 }));
      assert.equal(reread.body.transaction.amountOut, 5.28);
      assert.equal(reread.body.transaction.sgdAmountStatus, "known");

      // Accepting the estimate as it is.
      const accepted = await call("POST", `${ENTRIES}/review/questions/answer`, reviewer, {
        transactionId: second.id, questionId: prefilled.id, option: "estimate",
      });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      assert.equal(accepted.body.transaction.amountOut, 10.56);
      assert.equal(accepted.body.transaction.sgdAmountSource, "user");

      // A correction sets it too, for one foreign entry only.
      const corrected = await call("POST", `${ENTRIES}/review/correct`, reviewer, {
        ids: [second.id], sgdAmount: 10.6, sgdAmountSource: "statement", markReviewed: false,
      });
      assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
      assert.equal(corrected.body.transactions[0].amountOut, 10.6);
      assert.equal(corrected.body.transactions[0].sgdAmountSource, "statement");
      const two = await call("POST", `${ENTRIES}/review/correct`, reviewer, { ids: [first.id, second.id], sgdAmount: 3 });
      assert.equal(two.status, 400);
      const local = (await call("POST", ENTRIES, writer, { externalId: "fx-sgd", date: "2026-12-09", description: "KOPI", account: "MARI-2124", amountOut: 2 })).body.transaction;
      const notForeign = await call("POST", `${ENTRIES}/review/correct`, reviewer, { ids: [local.id], sgdAmount: 3 });
      assert.equal(notForeign.status, 400);
    } finally {
      server.close();
    }
  }));

test("sgdAmount: null puts an answered SGD amount back to an estimate, or missing", () =>
  withChatDb(async (db) => {
    const { user, writer, reviewer } = await setup(db, "fx-undo");
    const { server, call } = await serve(db);
    const undo = (id: string, extra: Record<string, unknown> = {}) =>
      call("POST", `${ENTRIES}/review/correct`, reviewer, { ids: [id], sgdAmount: null, ...extra });
    const answer = async (entry: any, value: string, amountSource = "user") => {
      const asked = entry.questions.find((item: any) => item.field === "sgdAmount");
      const answered = await call("POST", `${ENTRIES}/review/questions/answer`, reviewer, {
        transactionId: entry.id, questionId: asked.id, value, amountSource, markReviewed: true,
      });
      assert.equal(answered.status, 200, JSON.stringify(answered.body));
      return answered.body.transaction;
    };
    const stored = (id: string) => db.transaction.findUniqueOrThrow({ where: { id } });
    try {
      // HKD: the only known amount is the answer, so undoing it leaves no rate.
      const first = (await call("POST", ENTRIES, writer, foreignEntry("fx-u1", { description: "CHAGEE", originalCurrency: "HKD", originalAmount: 32 }))).body.transaction;
      const second = (await call("POST", ENTRIES, writer, foreignEntry("fx-u2", { description: "TAXI", originalCurrency: "HKD", originalAmount: 64 }))).body.transaction;
      await answer(first, "5.28", "app");
      assert.equal((await stored(second.id)).sgdAmountStatus, "estimated");

      const reset = await undo(first.id);
      assert.equal(reset.status, 200, JSON.stringify(reset.body));
      const missing = reset.body.transactions[0];
      assert.equal(missing.sgdAmountStatus, "missing");
      assert.equal(missing.sgdAmountSource, null);
      assert.equal(missing.amountOut, null);
      assert.equal(missing.direction, "out");
      assert.equal(missing.reviewStatus, "to_review");
      assert.ok(missing.reviewReasons.includes("sgd_amount"));
      const askedAgain = missing.questions.find((item: any) => item.field === "sgdAmount");
      assert.equal(askedAgain.context.estimate, null);
      // It had no previousSgdAmount before the answer.
      assert.equal((record((await stored(first.id)).metadata) as any).previousSgdAmount, undefined);
      // The other HKD entry's estimate came from that answer: it is missing too.
      const other = await stored(second.id);
      assert.equal(other.sgdAmountStatus, "missing");
      assert.equal(other.amountOut, null);
      assert.equal((other.metadata as any).direction, "out");
      assert.equal((other.metadata as any).sgdEstimate, undefined);

      // JPY: a statement row makes the rate; the entry itself isn't a sample.
      await db.transaction.create({
        data: {
          userId: user.id, date: day("2026-11-30"), description: "DON QUIJOTE", amountOut: 21.83, accountIdentifier: "MARI-2124",
          entrySource: "statement", reconciled: true, originalCurrency: "JPY", originalAmount: 2717, sgdAmountSource: "statement",
        },
      });
      const jpy = (await call("POST", ENTRIES, writer, foreignEntry("fx-u3"))).body.transaction;
      const estimate = jpy.amountOut;
      await answer(jpy, "6.00", "app");
      const changed = await call("POST", `${ENTRIES}/review/correct`, reviewer, { ids: [jpy.id], sgdAmount: 6.5, markReviewed: true });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
      assert.equal((record((await stored(jpy.id)).metadata) as any).previousSgdAmount.previous.status, "estimated");

      const back = await undo(jpy.id, { markReviewed: true });
      assert.equal(back.status, 200, JSON.stringify(back.body));
      const estimated = back.body.transactions[0];
      assert.equal(estimated.sgdAmountStatus, "estimated");
      assert.equal(estimated.sgdAmountSource, "estimate");
      assert.equal(estimated.amountOut, estimate);
      assert.equal(estimated.reviewStatus, "to_review");
      assert.equal(estimated.questions.filter((item: any) => item.field === "sgdAmount").length, 1);
      assert.equal(estimated.questions.find((item: any) => item.field === "sgdAmount").context.estimate, estimate);
      // previousSgdAmount is the app answer's record again, as it was before the user's correction.
      const meta = (await stored(jpy.id)).metadata as any;
      assert.equal(meta.previousSgdAmount.replacedBy, "app");
      assert.equal(meta.previousSgdAmount.status, "estimated");
      assert.equal(meta.previousSgdAmount.previous, undefined);
      assert.equal(meta.sgdEstimate.samples, 1);

      // Amounts from the message or a statement are the real amount.
      const given = (await call("POST", ENTRIES, writer, foreignEntry("fx-u4", { originalAmount: 821, amountOut: 6.58 }))).body.transaction;
      assert.equal((await undo(given.id)).status, 400);
      const statementRow = await db.transaction.findFirstOrThrow({ where: { userId: user.id, description: "DON QUIJOTE" } });
      assert.equal((await undo(statementRow.id)).status, 400);
      // One entry at a time, a foreign one, and no source.
      assert.equal((await undo(jpy.id, { ids: [jpy.id, first.id] })).status, 400);
      assert.equal((await undo(jpy.id, { sgdAmountSource: "user" })).status, 400);
      const local = (await call("POST", ENTRIES, writer, { externalId: "fx-u5", date: "2026-12-09", description: "KOPI", account: "MARI-2124", amountOut: 2 })).body.transaction;
      assert.equal((await undo(local.id)).status, 400);
    } finally {
      server.close();
    }
  }));

const record = (value: unknown) => (value && typeof value === "object" ? value : {});

type Payload = Record<string, unknown>;

function stage(db: PrismaClient, userId: string, payloads: Payload[]) {
  return db.importDraft.create({
    data: {
      userId,
      mode: "main",
      parserId: "mari_credit_card",
      sourceFilename: `mari-${Math.random()}.pdf`,
      sourceSha256: `sha-${Math.random()}`,
      status: "review",
      expiresAt: new Date("2099-01-01"),
      rows: {
        create: payloads.map((payload, rowIndex) => ({
          rowIndex,
          parsedPayload: payload as never,
          currentPayload: payload as never,
          reviewStatus: "accepted",
        })),
      },
    },
    include: { rows: { orderBy: { rowIndex: "asc" } } },
  });
}

test("a reconciled statement row's SGD amount replaces an estimate, a missing amount or an answer", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      process.env.COMMIT_TOKEN_SECRET = "foreign-amounts-test-secret-at-least-32-characters";
      const { user } = await setup(db, "fx-reconcile");
      const logged = (data: Payload) =>
        db.transaction.create({
          data: {
            userId: user.id, entrySource: "assistant", reviewStatus: "to_review", reviewReasons: ["sgd_amount", "question"],
            accountIdentifier: "MARI-2124", currency: "SGD", originalCurrency: "JPY", ...data,
          } as never,
        });
      const question = (estimate: number | null) => [{ id: `q${Math.random()}`.slice(0, 8), field: "sgdAmount", prompt: "SGD amount?", options: [], allowOther: true, source: "sgd_amount", context: { estimate }, createdAt: new Date().toISOString() }];
      const estimated = await logged({
        date: day("2026-12-09"), description: "LAWSON", amountOut: 9.9, originalAmount: 821, sgdAmountStatus: "estimated", sgdAmountSource: "estimate", questions: question(9.9),
      });
      const missing = await logged({
        date: day("2026-12-09"), description: "MEGADONQUIJOTE KIRISHI", originalAmount: 2717, sgdAmountStatus: "missing", questions: question(null), metadata: { direction: "out" },
      });
      const answered = await logged({
        date: day("2026-12-10"), description: "ENEOS-SS", amountOut: 0.01, originalAmount: 1, sgdAmountSource: "user", reviewReasons: [],
      });
      const draft = await stage(db, user.id, [
        { date: "2026-12-11", description: "LAWSON KIRISHIMA JP", accountIdentifier: "MARI-2124", currency: "SGD", amountOut: 6.58, metadata: { originalCurrency: "JPY", originalAmount: 821 } },
        { date: "2026-12-10", description: "MEGADONQUIJOTE KIRISHI JP", accountIdentifier: "MARI-2124", currency: "SGD", amountOut: 21.83 },
        { date: "2026-12-12", description: "ENEOS-SS KAGOSHIMA", accountIdentifier: "MARI-2124", currency: "SGD", amountOut: 0.4 },
      ]);
      const read = await HermesWorkflowService.getDraft(user.id, draft.id);
      assert.ok(read.reconcile);
      assert.deepEqual(
        read.reconcile.matched.map((match: any) => [match.rowIndex, match.transactionId]),
        [[0, estimated.id], [1, missing.id], [2, answered.id]],
      );
      assert.equal(read.reconcile.gaps.length, 0);

      const selection = await HermesWorkflowService.prepareSelection(user.id, [draft.id], { actorType: "user" });
      assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v: any) => v.validation.errors)));
      await HermesWorkflowService.commitDrafts(
        user.id,
        selection.validations.map(({ draftId, validation }: any) => ({ draftId, confirmationToken: validation.confirmationToken })),
        true,
        { actorType: "user" },
      );
      const rows = await db.transaction.findMany({ where: { userId: user.id }, orderBy: { date: "asc" } });
      assert.equal(rows.length, 3, "matched rows aren't added again");
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const [id, amount, previous] of [
        [estimated.id, 6.58, { amount: 9.9, status: "estimated", source: "estimate" }],
        [missing.id, 21.83, { amount: null, status: "missing", source: null }],
        [answered.id, 0.4, { amount: 0.01, status: "known", source: "user" }],
      ] as const) {
        const row = byId.get(id)!;
        assert.equal(Number(row.amountOut), amount);
        assert.equal(row.sgdAmountStatus, "known");
        assert.equal(row.sgdAmountSource, "statement");
        assert.equal(row.reconciled, true);
        assert.deepEqual(row.questions, []);
        assert.ok(!row.reviewReasons.includes("sgd_amount"));
        const meta = row.metadata as any;
        assert.deepEqual(
          { amount: meta.previousSgdAmount.amount, status: meta.previousSgdAmount.status, source: meta.previousSgdAmount.source },
          previous,
        );
        assert.equal(meta.previousSgdAmount.replacedBy, "statement");
        assert.ok(meta.statementDescription);
      }
    }),
  ));

/** The data part of the migration: everything after its column and index changes. */
function migrationDataStatements() {
  const file = path.join(__dirname, "../../../prisma/migrations/20261212000100_foreign_currency_amounts/migration.sql");
  const sql = readFileSync(file, "utf8");
  const data = sql.slice(sql.indexOf("-- Move what is already recorded"));
  return data
    .split(/;\s*\n/)
    .map((statement) => statement.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
}

test("the migration moves metadata and foreign-currency amounts into the columns", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: `fx-migration-${Math.random()}` } });
    await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
    const base = { userId: user.id, date: day("2026-12-09"), description: "LAWSON", entrySource: "assistant" };
    // As ops-9b62 wrote them: SGD amount, originals in the assistant's metadata.
    const fixed = await db.transaction.create({
      data: {
        ...base, amountOut: 6.24, currency: "SGD",
        metadata: { time: "18:32", assistant: { bank: "maribank", originalCurrency: "JPY", originalAmount: 777, sgdAmount: 6.24, sgdSource: "maribank-app" } },
      },
    });
    // At the top level, without a source.
    const top = await db.transaction.create({
      data: { ...base, amountOut: 5.28, currency: "SGD", metadata: { originalCurrency: "hkd", originalAmount: "32.00" } },
    });
    // Saved in yen: the amount is the original one and the SGD amount is missing.
    const yen = await db.transaction.create({
      data: { ...base, amountOut: 1030, currency: "JPY", questions: [], reviewStatus: "reviewed", metadata: { assistant: { alertType: "card_purchase_foreign" } } },
    });
    // Saved in yen with the SGD amount in metadata.
    const yenGiven = await db.transaction.create({
      data: { ...base, amountOut: 936, currency: "JPY", metadata: { assistant: { sgdAmount: 7.53 } } },
    });
    const plain = await db.transaction.create({ data: { ...base, amountOut: 4.5, currency: "SGD", metadata: { note: "kopi" } } });

    for (const statement of migrationDataStatements()) await db.$executeRawUnsafe(statement);

    const get = (id: string) => db.transaction.findUniqueOrThrow({ where: { id } });
    const a = await get(fixed.id);
    assert.deepEqual(
      [a.originalCurrency, Number(a.originalAmount), Number(a.amountOut), a.currency, a.sgdAmountStatus, a.sgdAmountSource],
      ["JPY", 777, 6.24, "SGD", "known", "app"],
    );
    assert.deepEqual((a.metadata as any).assistant, { bank: "maribank" });
    assert.equal((a.metadata as any).time, "18:32");

    const b = await get(top.id);
    assert.deepEqual(
      [b.originalCurrency, Number(b.originalAmount), Number(b.amountOut), b.sgdAmountStatus, b.sgdAmountSource],
      ["HKD", 32, 5.28, "known", "message"],
    );
    assert.equal((b.metadata as any).originalCurrency, undefined);

    const c = await get(yen.id);
    assert.deepEqual(
      [c.originalCurrency, Number(c.originalAmount), c.amountOut, c.amountIn, c.currency, c.sgdAmountStatus, c.sgdAmountSource],
      ["JPY", 1030, null, null, "SGD", "missing", null],
    );
    assert.equal((c.metadata as any).direction, "out");
    assert.equal((c.metadata as any).foreignAmountMigrated.currency, "JPY");
    assert.equal(c.reviewStatus, "to_review");
    assert.ok(c.reviewReasons.includes("sgd_amount"));
    const asked = (c.questions as any[])[0];
    assert.equal(asked.field, "sgdAmount");
    assert.equal(asked.source, "sgd_amount");
    assert.equal(asked.context.originalAmount, 1030);

    const d = await get(yenGiven.id);
    assert.deepEqual([Number(d.amountOut), d.sgdAmountStatus, d.currency, Number(d.originalAmount)], [7.53, "known", "SGD", 936]);

    const e = await get(plain.id);
    assert.deepEqual([e.originalCurrency, e.sgdAmountStatus, Number(e.amountOut)], [null, "known", 4.5]);
    assert.deepEqual(e.metadata, { note: "kopi" });
  }));

test("editing a transaction confirms its SGD amount only when the amount changes", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "fx-edit");
      const { TransactionService } = await import("./transactions.service");
      const entry = await db.transaction.create({
        data: {
          userId: user.id, date: day("2026-12-09"), description: "LAWSON", amountOut: 6.3, accountIdentifier: "MARI-2124",
          entrySource: "assistant", originalCurrency: "JPY", originalAmount: 777, sgdAmountStatus: "estimated", sgdAmountSource: "estimate",
          reviewReasons: ["sgd_amount", "question"],
          questions: [{ id: "q1", field: "sgdAmount", prompt: "SGD amount?", options: [], allowOther: true, source: "sgd_amount", createdAt: "2026-12-09T00:00:00Z" }],
        },
      });
      // The edit form sends the amount back unchanged with another field.
      await TransactionService.updateTransaction(entry.id, user.id, { label: "Snacks", amountOut: 6.3, amountIn: null });
      let saved = await db.transaction.findUniqueOrThrow({ where: { id: entry.id } });
      assert.equal(saved.sgdAmountStatus, "estimated");
      assert.equal((saved.questions as unknown[]).length, 1);

      await TransactionService.updateTransaction(entry.id, user.id, { amountOut: 6.24, amountIn: null });
      saved = await db.transaction.findUniqueOrThrow({ where: { id: entry.id } });
      assert.equal(saved.sgdAmountStatus, "known");
      assert.equal(saved.sgdAmountSource, "user");
      assert.deepEqual(saved.questions, []);
      assert.deepEqual(saved.reviewReasons, []);
      assert.equal((saved.metadata as any).previousSgdAmount.amount, 6.3);
    }),
  ));
