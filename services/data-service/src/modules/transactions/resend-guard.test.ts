import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { createAgentTransactionsRouter } from "./agent-transactions.controller";
import { transactionRouter } from "./transactions.controller";
import {
  editedFieldsOf,
  factConflicts,
  ownership,
  sameFacts,
  userEditedFields,
  withUserEdits,
} from "./resend-guard";

describe("who owns an entry", () => {
  it("is the user's once reviewed, corrected, edited by hand or reviewed before", () => {
    assert.equal(ownership({ reviewStatus: "to_review", metadata: {} }), null);
    assert.equal(ownership({ reviewStatus: "to_review", metadata: { classification: { decidedBy: "assistant" } } }), null);
    assert.equal(ownership({ reviewStatus: "reviewed", metadata: {} }), "reviewed");
    assert.equal(ownership({ reviewStatus: "to_review", metadata: { classification: { decidedBy: "correction" } } }), "corrected");
    assert.equal(ownership({ reviewStatus: "to_review", metadata: withUserEdits({}, ["label"]) }), "edited");
    assert.equal(ownership({ reviewStatus: "to_review", metadata: { reviewedBefore: "2026-12-12T00:00:00.000Z" } }), "reviewed_before");
  });

  it("records hand edits by field, once each", () => {
    const once = withUserEdits({ time: "12:00" }, ["label", "category"]);
    const twice = withUserEdits(once, ["label", "reimbursable"]);
    assert.equal((twice as any).time, "12:00");
    assert.deepEqual(userEditedFields(twice), ["category", "label", "reimbursable"]);
    assert.deepEqual(editedFieldsOf({ userId: "u", categoryId: "c", label: null, accountId: "a", amountOut: 3 }), [
      "category",
      "label",
      "account",
      "amount",
    ]);
  });
});

describe("what a message sent again disagrees with", () => {
  const entry = {
    date: new Date("2026-12-12T00:00:00Z"),
    amountIn: null,
    amountOut: 10,
    originalCurrency: null,
    originalAmount: null,
    sgdAmountSource: null,
  };

  it("the amount or the day, to the cent", () => {
    assert.deepEqual(factConflicts(entry, { date: "2026-12-12", amountIn: null, amountOut: 10.001 }), []);
    assert.deepEqual(factConflicts(entry, { date: "2026-12-12", amountIn: null, amountOut: 12.3 }), ["amount"]);
    assert.deepEqual(factConflicts(entry, { date: "2026-12-13", amountIn: null, amountOut: 10 }), ["date"]);
    assert.deepEqual(factConflicts(entry, { date: "2026-12-12", amountIn: 10, amountOut: null }), ["amount"]);
  });

  it("a foreign purchase by its own amount; its SGD amount only when a message gave it", () => {
    const foreign = { ...entry, amountOut: 8.3, originalCurrency: "JPY", originalAmount: 1000, sgdAmountSource: "estimate" };
    const facts = { date: "2026-12-12", amountIn: null, amountOut: null, originalCurrency: "JPY", originalAmount: 1000 };
    assert.deepEqual(factConflicts(foreign, facts), []);
    assert.deepEqual(factConflicts(foreign, { ...facts, amountOut: 9 }), []);
    assert.deepEqual(factConflicts({ ...foreign, sgdAmountSource: "message" }, { ...facts, amountOut: 9 }), ["amount"]);
    assert.deepEqual(factConflicts(foreign, { ...facts, originalAmount: 1200 }), ["originalAmount"]);
  });

  it("knows the facts it already asked about", () => {
    const facts = { date: "2026-12-12", amountIn: null, amountOut: 12.3 };
    assert.equal(sameFacts({ date: "2026-12-12", amountIn: null, amountOut: 12.3, description: "X" }, facts), true);
    assert.equal(sameFacts({ date: "2026-12-12", amountIn: null, amountOut: 10 }, facts), false);
    assert.equal(sameFacts(null, facts), false);
  });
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
  app.use("/api/transactions", transactionRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, base: `http://127.0.0.1:${(server.address() as any).port}/api` };
}

test("a message sent again leaves a reviewed or hand-edited entry alone and asks about changed facts", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: "resend-guard" } });
    await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
    await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS 123" } });
    await db.category.createMany({
      data: [
        { userId: user.id, name: "Shopping", color: "#00ff00" },
        { userId: user.id, name: "Food", color: "#ff0000" },
      ],
    });
    const headers = await token(db, user.id, "resend01", ["transactions:write", "transactions:review"]);
    const { server, base } = await serve(db);
    const post = async (body: Record<string, unknown>) => {
      const response = await fetch(`${base}/agent/transactions`, { method: "POST", body: JSON.stringify(body), headers });
      return { status: response.status, body: (await response.json()) as any };
    };
    const review = (path: string, body: Record<string, unknown>) =>
      fetch(`${base}/agent/transactions/review/${path}`, { method: "POST", body: JSON.stringify(body), headers });
    const alert = {
      externalId: "email:alert-1@dbs.com",
      date: "2026-12-12T10:15:00+08:00",
      description: "AMAZON MARKETPLACE",
      amountOut: 84.5,
      account: "DBS 123",
      decision: { category: "Shopping", label: "Amazon order", confidence: 0.9 },
    };
    try {
      // Not found is a plain answer, told apart from an error.
      const missing = await fetch(`${base}/agent/transactions/external/${encodeURIComponent(alert.externalId)}`, { headers });
      assert.equal(missing.status, 404);
      assert.deepEqual(await missing.json(), { error: "Transaction not found", code: "not_found", found: false });

      const created = await post(alert);
      assert.equal(created.status, 201);
      assert.equal(created.body.status, "created");
      const id = created.body.transaction.id;

      // The user reviews it and labels it.
      assert.equal(
        (await review("correct", { ids: [id], label: "Parts for Home Server", markReviewed: true })).status,
        200,
      );
      const reviewed = await db.transaction.findUniqueOrThrow({ where: { id } });
      assert.equal(reviewed.reviewStatus, "reviewed");

      // The same alert again, even with another decision: nothing the user owns changes.
      const again = await post({ ...alert, decision: { category: "Food", label: "Something else" } });
      assert.equal(again.status, 200);
      assert.equal(again.body.created, false);
      assert.equal(again.body.status, "unchanged");
      assert.match(again.body.reason, /reviewed/);
      assert.equal(again.body.conflict, undefined);
      const kept = await db.transaction.findUniqueOrThrow({ where: { id }, include: { category: true } });
      assert.equal(kept.reviewStatus, "reviewed");
      assert.equal(kept.reviewedAt?.toISOString(), reviewed.reviewedAt?.toISOString());
      assert.equal(kept.label, "Parts for Home Server");
      assert.equal(kept.category?.name, "Shopping");
      assert.deepEqual(kept.metadata, reviewed.metadata);
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 1);

      // The alert now says another amount: a question, not an overwrite.
      const changed = await post({ ...alert, amountOut: 92.1 });
      assert.equal(changed.body.status, "unchanged");
      assert.deepEqual(changed.body.conflict.fields, ["amount"]);
      let row = await db.transaction.findUniqueOrThrow({ where: { id }, include: { category: true } });
      assert.equal(Number(row.amountOut), 84.5);
      assert.equal(row.label, "Parts for Home Server");
      assert.equal(row.category?.name, "Shopping");
      assert.equal(row.reviewStatus, "to_review");
      assert.ok(row.reviewReasons.includes("message_changed"));
      const asked = (row.questions as any[]).filter((item) => item.source === "message_changed");
      assert.equal(asked.length, 1);
      assert.match(asked[0].prompt, /now says \$92\.10; you reviewed it as \$84\.50/);

      // Sent again with the same facts: still the user's, and no second question.
      const repeated = await post({ ...alert, amountOut: 92.1, decision: { category: "Food" } });
      assert.equal(repeated.body.status, "unchanged");
      assert.equal(repeated.body.conflict, undefined);
      row = await db.transaction.findUniqueOrThrow({ where: { id }, include: { category: true } });
      assert.equal(row.category?.name, "Shopping");
      assert.equal((row.questions as any[]).filter((item) => item.source === "message_changed").length, 1);

      // The user takes the message's amount: the category and label stay theirs.
      const answered = await review("questions/answer", {
        transactionId: id,
        questionId: asked[0].id,
        option: "use_message",
        markReviewed: true,
      });
      assert.equal(answered.status, 200);
      row = await db.transaction.findUniqueOrThrow({ where: { id }, include: { category: true } });
      assert.equal(Number(row.amountOut), 92.1);
      assert.equal(row.label, "Parts for Home Server");
      assert.equal(row.category?.name, "Shopping");
      assert.equal(row.reviewStatus, "reviewed");
      assert.deepEqual(row.reviewReasons, []);

      // An entry nobody has looked at is still updated and classified again.
      const fresh = await post({ ...alert, externalId: "email:alert-2@dbs.com", description: "GRAB FOOD", decision: { category: "Shopping" } });
      const updated = await post({
        ...alert,
        externalId: "email:alert-2@dbs.com",
        description: "GRAB FOOD",
        amountOut: 12.4,
        decision: { category: "Food", label: "Dinner" },
      });
      assert.equal(updated.body.status, "updated");
      assert.equal(updated.body.transaction.id, fresh.body.transaction.id);
      assert.equal(updated.body.transaction.amountOut, 12.4);
      assert.equal(updated.body.transaction.category.name, "Food");
      assert.equal(updated.body.transaction.label, "Dinner");
      assert.equal(updated.body.transaction.reviewStatus, "to_review");

      // Edited by hand in the app (still to review): the user's too. Empty fields are filled.
      const third = await post({ ...alert, externalId: "email:alert-3@dbs.com", date: "2026-12-13", decision: { category: "Shopping" } });
      const thirdId = third.body.transaction.id;
      const edit = await fetch(`${base}/transactions/${thirdId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, categoryId: (await db.category.findFirstOrThrow({ where: { userId: user.id, name: "Food" } })).id }),
      });
      assert.equal(edit.status, 200);
      const handEdited = await post({
        ...alert,
        externalId: "email:alert-3@dbs.com",
        date: "2026-12-13",
        decision: { category: "Shopping", label: "Amazon", merchant: "Amazon" },
      });
      assert.equal(handEdited.body.status, "unchanged");
      assert.match(handEdited.body.reason, /edited the entry by hand/);
      assert.deepEqual(handEdited.body.filled, ["label", "merchant"]);
      assert.equal(handEdited.body.transaction.category.name, "Food");
      assert.equal(handEdited.body.transaction.label, "Amazon");
      assert.equal(handEdited.body.transaction.reviewStatus, "to_review");

      // Idempotent throughout: one row per message.
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 3);
      assert.equal(await db.transactionSourceReport.count({ where: { userId: user.id } }), 3);
    } finally {
      server.close();
    }
  }));
