import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { createAgentTransactionsRouter } from "./agent-transactions.controller";

// SimplyGo journeys reach Fortuna from twee's server, written in code with no
// decision: before, a learned pattern or history decided them silently and the
// user's SimplyGo instruction was never followed or recorded.

async function token(db: PrismaClient, userId: string, id: string, scopes: string[]) {
  await db.apiToken.create({ data: { id, userId, name: id, secretHash: hashApiTokenSecret(`${id}-secret`), scopes } });
  return { Authorization: `Bearer pfa_${id}.${id}-secret`, "Content-Type": "application/json" };
}

async function serve(db: PrismaClient) {
  const app = express();
  app.use(express.json());
  app.use((_request, _response, next) => void withDatabase(db, async () => next()));
  app.use("/api/agent/transactions", createAgentTransactionsRouter(db));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/agent/transactions`;
  const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const response = await fetch(`${base}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { server, call };
}

async function setup(db: PrismaClient, name: string) {
  const user = await db.user.create({ data: { username: name } });
  await db.userSettings.create({ data: { userId: user.id, currency: "SGD", autoLabelEnabled: true } });
  const simplygo = await db.financialAccount.create({ data: { userId: user.id, name: "SimplyGo (UOB Credit Card)", type: "credit_card" } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "SimplyGo", accountId: simplygo.id } });
  const dbs = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", type: "savings" } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "2723489251", accountId: dbs.id } });
  const transport = await db.category.create({ data: { userId: user.id, name: "Transportation" } });
  await db.category.create({ data: { userId: user.id, name: "Food" } });
  const instruction = await db.classificationInstruction.create({
    data: {
      userId: user.id,
      text: "Journeys between Simei, Townsville and AMK are usually Madeline's. Use labels “MRT/Bus (Madeline)” and “MRT/Bus (Johan)”.",
      scopeType: "account",
      accountId: simplygo.id,
      kind: "lasting",
      author: "user",
    },
  });
  // A general one (no scope) never holds an entry back on its own.
  const general = await db.classificationInstruction.create({
    data: { userId: user.id, text: "Prefer short labels.", kind: "lasting", author: "user" },
  });
  // The learned pattern that labelled Lakeside journeys with a variant.
  await db.classificationPattern.create({
    data: {
      userId: user.id,
      patternType: "description_exact",
      patternValue: "simplygo lakeside blk 1",
      label: "MRT/BUS (Johan) ",
      categoryId: transport.id,
      confidence: 0.95,
      supportCount: 25,
      matchCount: 25,
      status: "auto_apply",
    },
  });
  const writer = await token(db, user.id, `${name.slice(0, 6)}w`, ["transactions:write"]);
  return { user, simplygo, instruction, general, writer };
}

const journey = (externalId: string, description: string, extra: Record<string, unknown> = {}) => ({
  externalId,
  date: "2026-12-11",
  time: "13:13",
  description,
  amountOut: 1.28,
  account: "SimplyGo",
  metadata: { simplygo: { groupedBy: "twee" } },
  ...extra,
});

test("a journey written without a decision is flagged instruction_pending, not silently decided", () =>
  withChatDb(async (db) => {
    const { writer, instruction, general } = await setup(db, "sg-pending");
    const { server, call } = await serve(db);
    try {
      const written = await call("POST", "", writer, journey("sg-1", "SimplyGo: Lakeside - Blk 1"));
      assert.equal(written.status, 201, JSON.stringify(written.body));
      const entry = written.body.transaction;
      assert.deepEqual(entry.instructionIds.sort(), [general.id, instruction.id].sort(), "the instruction applies to the journey");
      assert.equal(entry.classification.decidedBy, "learned_pattern", "the pattern's result stays as a suggestion");
      assert.equal(entry.label, "MRT/BUS (Johan) ");
      assert.deepEqual(entry.classification.instructionPending, [instruction.id], "only the scoped instruction holds it back");
      assert.ok(entry.reviewReasons.includes("instruction_pending"));

      // Elsewhere only the unscoped instruction applies: nothing is held back.
      const lunch = await call("POST", "", writer, { externalId: "e-1", date: "2026-12-11", description: "KOPITIAM", amountOut: 5, account: "2723489251" });
      assert.equal(lunch.status, 201, JSON.stringify(lunch.body));
      assert.equal(lunch.body.transaction.classification.instructionPending, undefined);
      assert.ok(!lunch.body.transaction.reviewReasons.includes("instruction_pending"));
    } finally {
      server.close();
    }
  }));

test("the assistant decides a flagged journey by the instruction: decidedBy instruction with its id", () =>
  withChatDb(async (db) => {
    const { writer, instruction } = await setup(db, "sg-decide");
    const { server, call } = await serve(db);
    try {
      const written = await call("POST", "", writer, journey("sg-2", "SimplyGo: Simei - Townsville Pr Sch"));
      const id = written.body.transaction.id;
      const decided = await call("PATCH", `/${id}`, writer, {
        decision: {
          category: "Transportation",
          label: "MRT/Bus (Madeline)",
          reason: "Simei to Townsville is Madeline's, per the SimplyGo instruction",
          confidence: 0.85,
          instructionIds: [instruction.id],
        },
      });
      assert.equal(decided.status, 200, JSON.stringify(decided.body));
      const entry = decided.body.transaction;
      assert.equal(entry.label, "MRT/Bus (Madeline)");
      assert.equal(entry.category.name, "Transportation");
      assert.equal(entry.classification.decidedBy, "instruction");
      assert.equal(entry.classification.instructionId, instruction.id);
      assert.equal(entry.classification.assistant.reason, "Simei to Townsville is Madeline's, per the SimplyGo instruction");
      assert.equal(entry.classification.instructionPending, undefined);
      assert.ok(!entry.reviewReasons.includes("instruction_pending"));

      // twee's server sends the journey again (a later leg): the instruction's decision stays.
      const again = await call("POST", "", writer, journey("sg-2", "SimplyGo: Simei - Townsville Pr Sch", { amountOut: 2.07 }));
      assert.ok([200, 201].includes(again.status), JSON.stringify(again.body));
      assert.equal(again.body.transaction.classification.decidedBy, "instruction");
      assert.equal(again.body.transaction.label, "MRT/Bus (Madeline)");
    } finally {
      server.close();
    }
  }));

test("the instruction beats a learned pattern's label; an instruction that doesn't apply is not recorded", () =>
  withChatDb(async (db) => {
    const { user, writer, instruction } = await setup(db, "sg-beats");
    const other = await db.classificationInstruction.create({
      data: { userId: user.id, text: "Grab is Transport.", scopeType: "merchant", merchantPattern: "GRAB", kind: "lasting", author: "user" },
    });
    const { server, call } = await serve(db);
    try {
      const written = await call("POST", "", writer, journey("sg-3", "SimplyGo: Lakeside - Blk 1", {
        decision: { category: "Transportation", label: "MRT/Bus (Johan)", reason: "Johan's commute", confidence: 0.9, instructionIds: [instruction.id, other.id] },
      }));
      assert.equal(written.status, 201, JSON.stringify(written.body));
      const entry = written.body.transaction;
      assert.equal(entry.label, "MRT/Bus (Johan)", "not the pattern's “MRT/BUS (Johan) ”");
      assert.equal(entry.classification.decidedBy, "instruction");
      assert.deepEqual(entry.classification.instructionIds, [instruction.id]);
      assert.ok(written.body.warnings.some((warning: string) => warning.includes(other.id)));
    } finally {
      server.close();
    }
  }));
