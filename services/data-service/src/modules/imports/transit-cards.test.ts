import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { HermesWorkflowService } from "./hermes-workflow.service";

const actor = { actorType: "user" as const };

async function seed(db: PrismaClient) {
  process.env.COMMIT_TOKEN_SECRET = "transit-cards-test-secret-at-least-32-characters";
  const user = await db.user.create({ data: { username: `transit-${Date.now()}-${Math.random()}` } });
  // The statement's own identifier, on the account journeys used to be booked to (archived since).
  const simplygo = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "SimplyGo" } });
  await db.financialAccount.update({ where: { id: simplygo.accountId! }, data: { archived: true } });
  const uob = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "4265-****-****-4591" } });
  const card = await db.card.create({ data: { userId: user.id, accountId: uob.accountId!, last4: "4591" } });
  return { user, simplygoAccountId: simplygo.accountId!, uobAccountId: uob.accountId!, cardId: card.id };
}

const transitRow = (date: string, route: string, amount: number, cardLast4?: string) => ({
  date,
  description: `SimplyGo: ${route}`,
  label: `SimplyGo: ${route}`,
  amountOut: amount,
  currency: "SGD",
  accountIdentifier: "SimplyGo",
  metadata: {
    route,
    legs: [],
    statement: "SimplyGo Transit Statement",
    distinctWithinDraft: true,
    ...(cardLast4 ? { cardLast4 } : {}),
  },
});

function stage(db: PrismaClient, userId: string, payloads: Record<string, unknown>[]) {
  return db.importDraft.create({
    data: {
      userId,
      mode: "main",
      parserId: "simplygo_transit_statement",
      sourceFilename: `simplygo-${Math.random()}.pdf`,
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
  });
}

async function commit(userId: string, draftId: string) {
  const selection = await HermesWorkflowService.prepareSelection(userId, [draftId], actor);
  assert.equal(selection.valid, true, JSON.stringify(selection.validations.map((v) => v.validation.errors)));
  const [result] = await HermesWorkflowService.commitDrafts(
    userId,
    selection.validations.map(({ draftId, validation }) => ({
      draftId,
      confirmationToken: (validation as any).confirmationToken,
    })),
    true,
    actor,
  );
  return result;
}

test("a transit statement's unmatched journeys go to the linked card's account; matched ones stay put", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, simplygoAccountId, uobAccountId, cardId } = await seed(db);
      await db.simplyGoCard.create({
        data: { userId: user.id, ref: "token-4591", kind: "emv", last4: "4591", accountId: uobAccountId, cardId },
      });
      // A journey the add-on already wrote to the card.
      const journey = await db.transaction.create({
        data: {
          userId: user.id,
          entrySource: "assistant",
          externalId: "simplygo:history:abc",
          date: new Date("2026-12-12"),
          description: "SimplyGo: Simei - Tanjong Pagar",
          amountOut: 1.82,
          currency: "SGD",
          cardId,
        } as never,
      });
      const draft = await stage(db, user.id, [
        transitRow("2026-12-01", "Simei - Paya Lebar", 1.4, "4591"),
        transitRow("2026-12-12", "Simei - Tanjong Pagar", 1.82, "4591"),
      ]);
      const result = await commit(user.id, draft.id);
      assert.equal((result as any).reconciled?.matched, 1);

      const added = await db.transaction.findMany({
        where: { userId: user.id, importBatchId: result.batchId as string, id: { not: journey.id } },
      });
      assert.deepEqual(
        added.map((row) => [row.description, row.accountId, row.cardId, row.accountIdentifier]),
        [["SimplyGo: Simei - Paya Lebar", uobAccountId, cardId, "4265-****-****-4591"]],
      );
      const confirmed = await db.transaction.findUniqueOrThrow({ where: { id: journey.id } });
      assert.equal(confirmed.reconciled, true);
      assert.equal(confirmed.accountId, uobAccountId);
      assert.equal(await db.transaction.count({ where: { userId: user.id, accountId: simplygoAccountId } }), 0);
    }),
  ));

test("without a linked SimplyGo card the Fortuna card with the last 4 decides; no card keeps the statement's account", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, simplygoAccountId, uobAccountId, cardId } = await seed(db);
      const draft = await stage(db, user.id, [
        transitRow("2026-12-01", "Simei - Paya Lebar", 1.4, "4591"),
        transitRow("2026-12-02", "Bedok - Simei", 1.1),
        transitRow("2026-12-03", "Tampines - Simei", 1.2, "0000"),
      ]);
      const result = await commit(user.id, draft.id);
      const saved = await db.transaction.findMany({
        where: { userId: user.id, importBatchId: result.batchId as string },
        orderBy: { date: "asc" },
      });
      assert.deepEqual(
        saved.map((row) => [row.description, row.accountId, row.cardId]),
        [
          ["SimplyGo: Simei - Paya Lebar", uobAccountId, cardId],
          ["SimplyGo: Bedok - Simei", simplygoAccountId, null],
          ["SimplyGo: Tampines - Simei", simplygoAccountId, null],
        ],
      );
    }),
  ));

test("an excluded SimplyGo card isn't booked to, even when a Fortuna card has its last 4", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobAccountId, cardId } = await seed(db);
      await db.simplyGoCard.create({
        data: { userId: user.id, ref: "token-4591", kind: "emv", last4: "4591", accountId: uobAccountId, cardId, excluded: true },
      });
      const draft = await stage(db, user.id, [transitRow("2026-12-01", "Simei - Paya Lebar", 1.4, "4591")]);
      const result = await commit(user.id, draft.id);
      const [saved] = await db.transaction.findMany({ where: { userId: user.id, importBatchId: result.batchId as string } });
      // An excluded card's journeys are none of the add-on's business, but the
      // Fortuna card with the same digits is still the card that paid.
      assert.equal(saved.accountId, uobAccountId);
    }),
  ));
