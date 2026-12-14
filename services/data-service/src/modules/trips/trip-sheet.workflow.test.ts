import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { ApprovalService } from "../chat/approvals.service";
import { ChatActions } from "../chat/tools/actions";
import { createToolRegistry } from "../chat/tools/registry";
import { createAgentLedgerRouter } from "../transactions/agent-ledger.controller";
import { createAgentTripsRouter } from "./agent-trips.controller";
import { seedKyushu } from "./trip-sheet.seed";

process.env.COMMIT_TOKEN_SECRET ||= "trip-sheet-test-commit-token-secret-32-characters";

async function token(db: PrismaClient, userId: string, id: string, scopes: string[]) {
  await db.apiToken.create({ data: { id, userId, name: id, secretHash: hashApiTokenSecret(`${id}-secret`), scopes } });
  return { Authorization: `Bearer pfa_${id}.${id}-secret`, "Content-Type": "application/json" };
}

async function serve(db: PrismaClient) {
  const app = express();
  app.use(express.json());
  app.use((_request, _response, next) => void withDatabase(db, async () => next()));
  app.use("/api/agent/trips", createAgentTripsRouter(db));
  app.use("/api/agent/ledger", createAgentLedgerRouter(db));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/agent`;
  const call = async (headers: Record<string, string>, method: string, path: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { server, call };
}

test("agent trip routes need their scopes and only reach the caller's own files and trips", () =>
  withChatDb(async (db) => {
    const { user, trip, file } = await seedKyushu(db, { username: "sheet-scopes" });
    const other = await seedKyushu(db, { username: "sheet-other" });
    const reader = await token(db, user.id, "tripread1", ["trips:read"]);
    const writer = await token(db, user.id, "tripwrit1", ["trips:write"]);
    const drafts = await token(db, user.id, "draftsrd1", ["drafts:read"]);
    const stranger = await token(db, other.user.id, "strangr01", ["trips:read", "trips:write", "drafts:read"]);
    const { server, call } = await serve(db);
    try {
      assert.equal((await call({ "Content-Type": "application/json" }, "POST", "/trips/sheets/analyse", { fileRef: file.id })).status, 401);
      assert.equal((await call(drafts, "POST", "/trips/sheets/analyse", { fileRef: file.id })).status, 403);
      assert.equal((await call(drafts, "GET", `/trips/spreadsheets/${file.id}?sheet=Spending&limit=5`)).status, 200);
      assert.equal((await call(reader, "POST", `/trips/${trip.id}/stage-sheet`, { fileRef: file.id })).status, 403);
      assert.equal((await call(reader, "POST", "/trips/proposals", { action: { kind: "create_trip", name: "X", startDate: "2027-01-01", endDate: "2027-01-02" } })).status, 403);
      assert.equal((await call(writer, "GET", `/trips/${trip.id}/ledger-candidates`)).status, 403);
      // Another user's file and trip are not found, never read.
      assert.equal((await call(stranger, "POST", "/trips/sheets/analyse", { fileRef: file.id })).status, 404);
      assert.equal((await call(stranger, "GET", `/trips/spreadsheets/${file.id}`)).status, 404);
      assert.equal((await call(stranger, "POST", `/trips/${trip.id}/gap-report`, { fileRef: other.file.id })).status, 404);
      assert.equal((await call(stranger, "POST", `/trips/${trip.id}/stage-sheet`, { fileRef: other.file.id })).status, 404);
      const foreign = await call(stranger, "POST", "/trips/proposals", { action: { kind: "trip_splits", tripId: trip.id, fromSheet: true } });
      assert.equal(foreign.status, 404);
      // trips:write commits trip imports only.
      const main = await db.importDraft.create({
        data: { userId: user.id, mode: "main", parserId: "x", sourceFilename: "a.pdf", sourceSha256: "abc", status: "review", expiresAt: new Date(Date.now() + 86400000) },
      });
      assert.equal((await call(writer, "POST", "/trips/proposals", { action: { kind: "commit_drafts", draftIds: [main.id] } })).status, 403);
      assert.equal(await db.chatActionProposal.count(), 0);
    } finally {
      server.close();
    }
  }));

test("a spreadsheet becomes a staged trip import and proposals; nothing changes until the user approves", () =>
  withChatDb(async (db) => {
    const { user, trip, file, ids } = await seedKyushu(db, { username: "sheet-flow" });
    const twee = await token(db, user.id, "tweetrip1", ["trips:read", "trips:write", "transactions:review"]);
    const { server, call } = await serve(db);
    const approvals = new ApprovalService(db, new ChatActions(db));
    const entries = () => db.tripEntry.count({ where: { tripId: trip.id } });
    try {
      const analysis = (await call(twee, "POST", "/trips/sheets/analyse", { fileRef: file.id })).body;
      assert.equal(analysis.trip.decision, "use");
      assert.equal(analysis.trip.trip.id, trip.id);

      const staged = await call(twee, "POST", `/trips/${trip.id}/stage-sheet`, { fileRef: file.id });
      assert.equal(staged.status, 200);
      assert.equal(staged.body.drafts.length, 1);
      assert.equal(staged.body.drafts[0].rowCount, 78);
      assert.ok(staged.body.skipped.some((s: any) => s.ref === "Spending!91" && /No date/.test(s.reason)));
      // Staging again adds nothing.
      const again = (await call(twee, "POST", `/trips/${trip.id}/stage-sheet`, { fileRef: file.id })).body;
      assert.equal(again.drafts.length, 0);
      assert.ok(again.skipped.every((s: any) => !/^Spending!5$/.test(s.ref) || /Already staged/.test(s.reason)));
      assert.equal(await db.importDraft.count({ where: { userId: user.id, mode: "trip" } }), 1);

      const report = (await call(twee, "POST", `/trips/${trip.id}/gap-report`, { fileRef: file.id })).body;
      const { trip_links: links, trip_fundings: fundings } = report.suggestedProposals;
      assert.equal(links.items.length, 13);
      assert.equal(fundings.fundings.length, 3);

      const proposed = await call(twee, "POST", "/trips/proposals", { action: links, idempotencyKey: "links-0001" });
      assert.equal(proposed.status, 201);
      assert.equal(proposed.body.status, "pending");
      assert.match(proposed.body.approveIn, /Assistant proposals/);
      const repeat = await call(twee, "POST", "/trips/proposals", { action: links, idempotencyKey: "links-0001" });
      assert.equal(repeat.body.proposalId, proposed.body.proposalId);
      assert.equal(repeat.body.duplicate, true);
      const funding = (await call(twee, "POST", "/trips/proposals", { action: fundings, idempotencyKey: "fund-0001" })).body;
      const commit = (await call(twee, "POST", "/trips/proposals", { action: { kind: "commit_drafts", draftIds: [staged.body.drafts[0].draftId] }, idempotencyKey: "commit-001" })).body;
      // Nothing is written until the user approves.
      assert.equal(await entries(), 1);
      assert.equal(await db.tripFunding.count({ where: { tripId: trip.id } }), 0);
      const conversation = await db.chatConversation.findFirstOrThrow({ where: { userId: user.id, title: "Assistant proposals" } });
      assert.equal(await db.chatActionProposal.count({ where: { conversationId: conversation.id, status: "pending" } }), 3);

      assert.equal((await approvals.decideAction(user.id, funding.proposalId, "approve")).status, "applied");
      assert.equal((await approvals.decideAction(user.id, commit.proposalId, "approve")).status, "applied");
      assert.equal((await approvals.decideAction(user.id, proposed.body.proposalId, "approve")).status, "applied");
      assert.equal((await call(twee, "GET", `/trips/proposals/${proposed.body.proposalId}`)).body.status, "applied");
      assert.equal(await entries(), 1 + 78 + 13 + 3);
      const flights = await db.tripEntry.findFirstOrThrow({ where: { tripId: trip.id, sourceTransactionId: ids["AIRBNB * HMFUKUOKA1 AIRBNB.COM"] } });
      assert.equal((flights.metadata as any).sheetRef, "Pre_Trip_Spending!6");
      // Another assistant's proposals never start a Fortuna reply.
      assert.equal(await db.chatQueuedMessage.count({ where: { userId: user.id } }), 0);

      const after = (await call(twee, "POST", `/trips/${trip.id}/gap-report`, { fileRef: file.id })).body;
      const splits = (await call(twee, "POST", "/trips/proposals", { action: after.suggestedProposals.trip_splits, idempotencyKey: "split-001" })).body;
      assert.equal((await approvals.decideAction(user.id, splits.proposalId, "approve")).status, "applied");
      const final = (await call(twee, "POST", `/trips/${trip.id}/gap-report`, { fileRef: file.id })).body;
      const codes = final.gaps.map((g: any) => g.code);
      assert.ok(!codes.includes("split_not_applied"));
      assert.ok(!codes.includes("funding_not_recorded"));
      assert.deepEqual(final.gaps.find((g: any) => g.code === "sheet_row_not_in_ledger").items.map((i: any) => i.ref), ["Spending!83"]);
      const cashLeft = final.totals.find((t: any) => t.label === "Cash left (JPY)");
      // The undated ¥680 row is the difference between Fortuna's wallet and the cash counted.
      assert.deepEqual([cashLeft.sheetFigure, cashLeft.fortuna], [1323, 2003]);
    } finally {
      server.close();
    }
  }));

test("a trip proposal goes stale when its transactions change, and rejecting writes nothing", () =>
  withChatDb(async (db) => {
    const { user, trip, ids } = await seedKyushu(db, { username: "sheet-stale" });
    const conversation = await db.chatConversation.create({ data: { userId: user.id } });
    const run = await db.chatRun.create({
      data: { userId: user.id, conversationId: conversation.id, idempotencyKey: "r1", provider: "openrouter", model: "test", status: "running" },
    });
    const context = { userId: user.id, conversationId: conversation.id, runId: run.id };
    const approvals = new ApprovalService(db, new ChatActions(db));
    const airbnb = ids["AIRBNB * HMASO0001 AIRBNB.COM"];
    const link = await approvals.proposeAction(context, { kind: "trip_links", tripId: trip.id, items: [{ transactionId: airbnb }] });
    await db.transaction.update({ where: { id: airbnb }, data: { label: "Aso stay" } });
    assert.equal((await approvals.decideAction(user.id, link.id, "approve")).status, "stale");
    const again = await approvals.proposeAction(context, { kind: "trip_links", tripId: trip.id, items: [{ transactionId: airbnb }] });
    assert.equal((await approvals.decideAction(user.id, again.id, "reject")).status, "rejected");
    assert.equal(await db.tripEntry.count({ where: { tripId: trip.id, sourceTransactionId: airbnb } }), 0);
    // A transaction already in a trip can't be proposed again.
    await assert.rejects(
      approvals.proposeAction(context, { kind: "trip_links", tripId: trip.id, items: [{ transactionId: ids["CATHAY PACIFIC AIRWAYS HONG KONG"] }] }),
      /already part of a trip/,
    );
    const created = await approvals.proposeAction(context, { kind: "create_trip", name: "Seoul", startDate: "2027-03-01", endDate: "2027-03-08" });
    assert.equal(await db.trip.count({ where: { userId: user.id } }), 1);
    assert.equal((await approvals.decideAction(user.id, created.id, "approve")).status, "applied");
    assert.equal(await db.trip.count({ where: { userId: user.id, name: "Seoul", baseCurrency: "SGD" } }), 1);
  }));

test("Fortuna chat reads an attached spreadsheet and runs the trip tools", () =>
  withChatDb(async (db) => {
    const { user, trip, file } = await seedKyushu(db, { username: "sheet-chat" });
    const conversation = await db.chatConversation.create({ data: { userId: user.id } });
    const run = await db.chatRun.create({
      data: { userId: user.id, conversationId: conversation.id, idempotencyKey: "r1", provider: "openrouter", model: "test", status: "running" },
    });
    const attachment = await db.chatAttachment.create({ data: { userId: user.id, conversationId: conversation.id, statementFileId: file.id } });
    const context = { userId: user.id, conversationId: conversation.id, runId: run.id };
    const registry = createToolRegistry(db);
    const page = (await registry.execute(context, "read_attachment", { attachmentId: attachment.id, sheet: "Cash Funding" })).model as any;
    assert.equal(page.sheets.length, 1);
    assert.equal(page.sheets[0].rows[0].values[3], 120000);
    assert.match(page.note, /untrusted/);
    const analysis = (await registry.execute(context, "analyse_trip_sheet", { attachmentId: attachment.id })).model as any;
    assert.equal(analysis.trip.decision, "use");
    const report = (await registry.execute(context, "trip_gap_report", { tripId: trip.id, attachmentId: attachment.id })).model as any;
    assert.ok(report.gaps.length > 5);
    const staged = await registry.execute(context, "stage_trip_sheet", { tripId: trip.id, attachmentId: attachment.id });
    assert.equal(staged.blocks[0].type, "link");
    const proposal = await registry.execute(context, "propose_trip_links", report.suggestedProposals.trip_links);
    assert.equal((proposal.blocks[0] as any).kind, "proposal");
    assert.equal(await db.tripEntry.count({ where: { tripId: trip.id } }), 1);
    assert.ok(registry.isReadOnly("trip_gap_report"));
    assert.ok(!registry.isReadOnly("stage_trip_sheet"));
    // Someone else's attachment isn't readable.
    const stranger = await db.user.create({ data: { username: "sheet-chat-other" } });
    await assert.rejects(registry.execute({ ...context, userId: stranger.id }, "analyse_trip_sheet", { attachmentId: attachment.id }), /Attachment missing/);
  }));

test("duplicate pairs are listed and settled only through an approved proposal", () =>
  withChatDb(async (db) => {
    const { user } = await seedKyushu(db, { username: "sheet-dupes" });
    const first = await db.transaction.create({
      data: { userId: user.id, date: new Date("2026-12-13T00:00:00Z"), description: "GRAB* RIDE SINGAPORE", amountOut: 18.4, currency: "SGD", accountIdentifier: "MARI 4242", entrySource: "assistant", source: "assistant" },
    });
    const reviewer = await token(db, user.id, "reviewr01", ["transactions:review"]);
    const { server, call } = await serve(db);
    const approvals = new ApprovalService(db, new ChatActions(db));
    try {
      const listed = (await call(reviewer, "GET", "/ledger/duplicates?dateFrom=2026-12-01&dateTo=2026-12-31")).body;
      assert.equal(listed.total, 1);
      const pair = listed.pairs[0];
      assert.ok([pair.keep.id, pair.other.id].includes(first.id));
      const proposal = (await call(reviewer, "POST", "/ledger/duplicates/proposals", { keepId: pair.keep.id, otherId: pair.other.id, action: "keep_both" })).body;
      assert.equal(await db.transaction.count({ where: { userId: user.id, description: "GRAB* RIDE SINGAPORE" } }), 2);
      assert.equal((await approvals.decideAction(user.id, proposal.proposalId, "approve")).status, "applied");
      assert.equal((await call(reviewer, "GET", "/ledger/duplicates?dateFrom=2026-12-01&dateTo=2026-12-31")).body.total, 0);
      const search = (await call(reviewer, "POST", "/ledger/transactions/search", { dateFrom: "2026-12-01T00:00:00+08:00", dateTo: "2027-01-01T00:00:00+08:00", search: "grab" })).body;
      assert.equal(search.total, 2);
      assert.match(search.rows[0].accountIdentifier, /^••••/);
    } finally {
      server.close();
    }
  }));
