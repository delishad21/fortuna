process.env.CHAT_ENCRYPTION_KEY_V1 ??= Buffer.alloc(32, 9).toString("base64");
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { AssistantEntries } from "../transactions/assistant-entries.service";
import { CreateEntrySchema } from "../transactions/assistant-entries";
import { TransactionService } from "../transactions/transactions.service";
import { buildReconcilePlan, type ReconcileEntry, type ReconcileRow } from "../imports/reconcile-plan";
import { API_URL, parseTrips, type CardInfo } from "./protocol";
import { checkNow, runUser, setEnabled, setStopped, signIn, simplygoStatus, submitCode, resendCode, signOut } from "./service";
import { linkCard } from "./cards";
import { applyBusMrtToPast, pastBusMrt, setBusMrtInternal } from "./bus-mrt";
import { sweepSimplyGo } from "./job";
import { ERROR_BACKOFF, MAX_REQUESTS } from "./schedule";
import { simplygoRouter } from "./simplygo.controller";

/**
 * The add-on against a disposable database and a fake SimplyGo (no request
 * leaves the test). The answers follow the 9.32.0 app's models, as in
 * protocol.test.ts; the riders and rides are made up.
 */

const SGT = 8 * 3_600_000;
const dec = (day: number, hhmm: string) => new Date(Date.UTC(2026, 11, day, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3))) - SGT);
const NOW = dec(15, "07:00");
const PASSWORD = "correct horse battery";
const EMAIL = "rider@example.test";
const UOB_TOKEN = "lta-tok-4591";
const EZLINK = "1000200030004000";

const t = (d: string) => `14/12/2026 ${d}`;
const trip = (mode: "Bus" | "Rail", from: string, to: string, start: string, end: string, fare: string, service: string | null = null) => ({
  transaction_type: mode,
  bus_service_no: service,
  entry_location_name: from,
  exit_location_name: to,
  entry_transaction_date: t(start),
  exit_transaction_date: t(end),
  fare,
});
const day = (transactions: unknown[]) => ({ transactions_by_date: [{ date: "14 Dec 2026", transactions }] });

/** 14 Dec on the UOB card: a morning journey (train then bus) and an evening one (bus then train). */
const UOB_TRIPS = day([
  { type: "Journey", trips: [trip("Rail", "Lakeside", "Redhill", "08:30 AM", "08:42 AM", "1.98"), trip("Bus", "Redhill Stn", "Blk 1", "08:50 AM", "08:57 AM", "0.09", "145")] },
  { type: "Journey", trips: [trip("Bus", "Opp Blk 1", "Redhill Stn", "05:31 PM", "05:40 PM", "1.28", "145"), trip("Rail", "Redhill", "Outram Park", "05:45 PM", "05:58 PM", "0.49")] },
]);
/** 14 Dec on the EZ-Link card: a top-up and a bus ride. */
const EZLINK_TRIPS = day([
  { type: "Top Up", fare: null, amount: "20.00", txn_display_time: t("09:00 AM"), trips: [] },
  { type: "Journey", trips: [trip("Bus", "Blk 233", "Bedok Mkt Pl", "01:10 PM", "01:18 PM", "1.28", "9")] },
]);
const UOB_CARD: CardInfo = { id: UOB_TOKEN, kind: "emv", card: { can: null, maskedPan: "5500 XXXX XXXX 4591" } };

type Call = { path: string; body: any; headers: Record<string, string> };

/** A SimplyGo that knows one account, emails "123456" to a new device, and answers from the trips above. */
function fakeSimplyGo(o: { knownDevice?: boolean } = {}) {
  const state = {
    knownDevice: o.knownDevice ?? false,
    password: PASSWORD,
    token: "tok-1",
    calls: [] as Call[],
    fail: null as null | number,
    trips: { [UOB_TOKEN]: UOB_TRIPS, [EZLINK]: EZLINK_TRIPS } as Record<string, unknown>,
    cards: [
      { can: UOB_TOKEN, type: "EMV", masked_pan: "5500 XXXX XXXX 4591" },
      { can: EZLINK, type: "ABT", masked_pan: null, created_at: "20250101", last_txn_at: "20261214", tokenized_date: "01022025" },
      { can: "9000", type: "CBT" },
    ] as unknown[],
  };
  const ok = (data: unknown) => new Response(JSON.stringify({ code: "", message: "", data }), { status: 200 });
  const no = (status: number, code: string, message: string, data: unknown = null) => new Response(JSON.stringify({ code, message, data }), { status });
  const session = () => ({ access_token: state.token, refresh_token: "ref-1", client_id: "client-42" });
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    const path = String(url).replace(API_URL, "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = init?.headers as Record<string, string>;
    state.calls.push({ path, body, headers });
    if (state.fail) return new Response("{}", { status: state.fail });
    if (path === "v2/users/login") {
      if (body.password !== state.password) return no(400, "E401", "Invalid email or password.");
      return state.knownDevice ? ok(session()) : no(400, "E412", "Two-factor authentication required", "client-42");
    }
    if (path === "v1/email-otp") return ok(null);
    if (path === "v1/users/authentication") {
      if (body.pin_code !== "123456") return no(400, "E403", "Invalid OTP.");
      state.knownDevice = true;
      return ok(session());
    }
    if (path === "v1/user/refresh_token") {
      state.token = "tok-2";
      return ok({ access_token: state.token });
    }
    if (headers["x-auth-token"] !== state.token) return no(401, "", "Unauthorized");
    if (path === "v2/cards") return ok({ success: [], failed: [], allCards: state.cards });
    const m = /^v5\/(abt|emv)\/([^/]+)\/transactions$/.exec(path);
    if (m) return ok(state.trips[decodeURIComponent(m[2])] ?? { transactions_by_date: [] });
    return no(404, "", "Not found");
  }) as typeof fetch;
  return { state, fetch: fetchFn, paths: () => state.calls.map((call) => call.path) };
}

async function setup(db: PrismaClient, name: string) {
  const user = await db.user.create({ data: { username: name } });
  await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
  const uob = await db.financialAccount.create({ data: { userId: user.id, name: "UOB One Card", type: "credit_card" } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountId: uob.id, accountIdentifier: "UOB-4591" } });
  const uobCard = await db.card.create({ data: { userId: user.id, accountId: uob.id, last4: "4591" } });
  const dbs = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", type: "savings" } });
  await db.card.create({ data: { userId: user.id, accountId: dbs.id, last4: "6640" } });
  const simplygo = await db.financialAccount.create({ data: { userId: user.id, name: "SimplyGo", type: "credit_card" } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountId: simplygo.id, accountIdentifier: "SimplyGo" } });
  return { user, uob, uobCard, dbs, simplygo };
}

/** Switched on and signed in with the emailed code: the first read happens with it. */
async function signedIn(db: PrismaClient, userId: string, sg: ReturnType<typeof fakeSimplyGo>, now = NOW) {
  await setEnabled(userId, true, { db, now });
  await signIn(userId, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now });
  return submitCode(userId, "123456", { db, fetch: sg.fetch, now });
}

const deps = (db: PrismaClient, sg: ReturnType<typeof fakeSimplyGo>, now = NOW) => ({ db, fetch: sg.fetch, now, random: () => 0.5 });
const keyOf = (index: number) => parseTrips(UOB_TRIPS, UOB_CARD)[index].key;

test("sign-in: one emailed code, kept sealed; the cards are listed and their journeys wait to be linked", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard } = await setup(db, "sg-signin");
      const sg = fakeSimplyGo();
      const on = await setEnabled(user.id, true, { db, now: NOW });
      assert.equal(on.state, "signed_out");
      assert.equal(on.askBusMrt, true);
      const asked = await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      assert.equal(asked.state, "otp");
      assert.deepEqual(sg.paths(), ["v2/users/login", "v1/email-otp"]);
      assert.equal(sg.state.calls[0].body.device_name, "Fortuna server");

      // Sealed at rest; nothing of them in the status.
      const row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.ok(!JSON.stringify(row).includes(PASSWORD));
      assert.ok(!JSON.stringify(asked).includes(PASSWORD));
      assert.ok(!JSON.stringify(asked).includes("client-42"));

      await assert.rejects(resendCode(user.id, { db, fetch: sg.fetch, now: NOW }), /Wait a minute/);
      await assert.rejects(submitCode(user.id, "111111", { db, fetch: sg.fetch, now: NOW }), /didn't take that code/);
      const status = await submitCode(user.id, "123456", deps(db, sg));
      assert.equal(status.state, "ok");
      assert.equal(status.signedIn, true);
      assert.ok(!JSON.stringify(status).includes("tok-1"));
      // The code, then the cards and both cards' history (the CBT card isn't one v5 serves).
      assert.deepEqual(sg.paths().slice(3), ["v1/users/authentication", "v2/cards", `v5/emv/${UOB_TOKEN}/transactions`, `v5/abt/${EZLINK}/transactions`]);
      assert.equal(sg.state.calls[5].body.start_date, "20261214");
      assert.equal(sg.state.calls[5].body.end_date, "20261215");

      const cards = status.cards;
      assert.deepEqual(cards.map((card) => [card.kind, card.label, card.link, card.excluded]), [
        ["emv", "Card ••4591", null, false],
        ["abt", "EZ-Link ••4000", null, false],
      ]);
      assert.equal(cards[0].suggestion?.cardId, uobCard.id);
      assert.equal(status.journeys.waitingLegs, 5);
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 0);
      assert.ok(status.nextCheckAt && new Date(status.nextCheckAt) > NOW);

      // Signing out forgets the email, password and session; the cards stay.
      const out = await signOut(user.id, { db });
      assert.equal(out.state, "signed_out");
      assert.equal(out.cards.length, 2);
      const after = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.equal(after.secret, null);
      assert.equal(after.session, null);
    }),
  ));

test("linking a card writes its journeys to the card's account, once; a refused sign-in keeps nothing", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uob, uobCard } = await setup(db, "sg-link");
      const sg = fakeSimplyGo();
      const refused = fakeSimplyGo();
      refused.state.password = "something else";
      await setEnabled(user.id, true, { db, now: NOW });
      await assert.rejects(signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: refused.fetch, now: NOW }), /refused the email or password/);
      assert.equal((await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } })).secret, null);

      const status = await signedIn(db, user.id, sg);
      const linked = await linkCard(user.id, status.cards[0].id, { action: "link", cardId: uobCard.id }, { db, now: NOW });
      assert.equal(linked.written.written, 2);
      const entries = await db.transaction.findMany({ where: { userId: user.id }, orderBy: { date: "asc" } });
      assert.deepEqual(
        entries.map((entry) => [entry.externalId, entry.description, Number(entry.amountOut), entry.accountId, entry.cardId, entry.reviewStatus, entry.entrySource]).sort(),
        [
          [`simplygo:history:${keyOf(0)}`, "SimplyGo: Lakeside - Blk 1", 2.07, uob.id, uobCard.id, "to_review", "assistant"],
          [`simplygo:history:${keyOf(2)}`, "SimplyGo: Opp Blk 1 - Outram Park", 1.77, uob.id, uobCard.id, "to_review", "assistant"],
        ].sort(),
      );
      const simplygo = (entries.find((entry) => entry.externalId?.endsWith(keyOf(2)))!.metadata as any).assistant.simplygo;
      assert.deepEqual(simplygo.legs.map((leg: any) => [leg.started, leg.ended, leg.mode, leg.line, leg.fare]), [["17:31", "17:40", "bus", "145", 1.28], ["17:45", "17:58", "train", null, 0.49]]);
      assert.deepEqual(simplygo.card, { kind: "emv", last4: "4591", maskedPan: "5500 XXXX XXXX 4591" });

      // The next run reads the same journeys: nothing is written again.
      const later = new Date(NOW.getTime() + 2 * 3_600_000);
      const again = await runUser(user.id, deps(db, sg, later));
      assert.equal(again.status, "ok");
      assert.equal((again as any).counts.written, 0);
      assert.equal((again as any).counts.unchanged, 2);
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 2);

      // An excluded card isn't read, and its journeys aren't written.
      await linkCard(user.id, status.cards[1].id, { action: "exclude" }, { db, now: NOW });
      sg.state.calls = [];
      await runUser(user.id, deps(db, sg, new Date(later.getTime() + 2 * 3_600_000)));
      assert.ok(!sg.paths().some((path) => path.includes(EZLINK)));
    }),
  ));

test("the journeys twee wrote are the same entries: its history ids, and its notification ids by card, time and fare", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uob, uobCard } = await setup(db, "sg-twee");
      const tweeEntry = (externalId: string, date: string, time: string, legs: Array<{ ended: string; fare: number; from: string; to: string }>, amount: number) =>
        AssistantEntries.upsert(
          user.id,
          CreateEntrySchema.parse({
            externalId,
            date,
            time,
            description: `SimplyGo: ${legs[0].from} - ${legs[legs.length - 1].to}`,
            amountOut: amount,
            currency: "SGD",
            account: "SimplyGo",
            metadata: { simplygo: { from: legs[0].from, to: legs[legs.length - 1].to, fare: amount, legs, groupedBy: "twee" } },
          }),
          { actorType: "assistant" },
        );
      // The morning journey from a fare alert, missing its bus leg; the evening one from the history, reviewed since.
      const notifId = "notif:sg.com.transitlink:0|sg.com.transitlink|0|FCM-Notification:7|10598:1765672960000";
      await tweeEntry(notifId, "2026-12-14", "08:42", [{ ended: "08:42", fare: 1.98, from: "Lakeside", to: "Redhill" }], 1.98);
      const historyId = `simplygo:history:${keyOf(2)}`;
      const reviewed = await tweeEntry(historyId, "2026-12-14", "17:40", [{ ended: "17:40", fare: 1.28, from: "Opp Blk 1", to: "Redhill Stn" }], 1.28);
      await db.transaction.update({ where: { id: reviewed.transaction!.id }, data: { reviewStatus: "reviewed", reviewedAt: NOW } });

      const sg = fakeSimplyGo();
      const status = await signedIn(db, user.id, sg);
      const linked = await linkCard(user.id, status.cards[0].id, { action: "link", cardId: uobCard.id }, { db, now: NOW });
      assert.equal(linked.written.adopted, 2);
      assert.equal(linked.written.kept, 1);
      assert.equal(linked.written.asked, 1);

      // Still two entries: no duplicates.
      const entries = await db.transaction.findMany({ where: { userId: user.id }, orderBy: { date: "asc" } });
      assert.equal(entries.length, 2);
      const morning = entries.find((entry) => entry.externalId === notifId)!;
      assert.equal(Number(morning.amountOut), 2.07);
      assert.equal(morning.accountId, uob.id);
      assert.equal((morning.metadata as any).assistant.simplygo.legs.length, 2);
      // The reviewed one is the user's: kept as it was, with a question about the new fare (fortu-2711).
      const evening = entries.find((entry) => entry.externalId === historyId)!;
      assert.equal(Number(evening.amountOut), 1.28);
      assert.equal(evening.reviewStatus, "to_review");
      assert.ok(evening.reviewReasons.includes("message_changed"));
      assert.equal((evening.questions as any[]).length, 1);
      const remembered = await db.simplyGoEntry.findMany({ where: { userId: user.id }, orderBy: { externalId: "asc" } });
      assert.deepEqual(remembered.map((row) => row.externalId).sort(), [notifId, historyId].sort());
    }),
  ));

test("an EZ-Link card is a wallet: journeys are spending, its top-up is a transfer in, and the bank's charge for it is Internal", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, dbs } = await setup(db, "sg-ezlink");
      const sg = fakeSimplyGo();
      const status = await signedIn(db, user.id, sg);
      await linkCard(user.id, status.cards[0].id, { action: "exclude" }, { db, now: NOW });
      const made = await linkCard(user.id, status.cards[1].id, { action: "create" }, { db, now: NOW });
      const wallet = await db.financialAccount.findFirstOrThrow({ where: { userId: user.id, institution: "EZ-Link" } });
      assert.equal(wallet.name, "EZ-Link ••4000");
      assert.equal(wallet.type, "other");
      assert.equal(made.status.cards[1].link?.accountId, wallet.id);
      const { internal } = await TransactionService.ensureReservedCategories(user.id);

      const rows = await db.transaction.findMany({ where: { userId: user.id, accountId: wallet.id }, orderBy: { date: "asc" } });
      const ride = rows.find((row) => row.description.startsWith("SimplyGo:"))!;
      const topUp = rows.find((row) => row.description.startsWith("EZ-Link top-up"))!;
      assert.equal(Number(ride.amountOut), 1.28);
      assert.notEqual(ride.categoryId, internal.id);
      assert.equal(Number(topUp.amountIn), 20);
      assert.equal(topUp.categoryId, internal.id);
      assert.equal((topUp.linkage as any)?.type, "internal");

      // The bank's charge for the top-up, from an email: Internal, paired with the wallet's side.
      const charge = await AssistantEntries.upsert(
        user.id,
        CreateEntrySchema.parse({ externalId: "email:ezlink-1@bank.example", date: "2026-12-14", description: "EZ-LINK PTE LTD TOP UP", amountOut: 20, currency: "SGD", account: dbs.id }),
        { actorType: "email_reader" },
      );
      const saved = await db.transaction.findUniqueOrThrow({ where: { id: charge.transaction!.id } });
      assert.equal(saved.categoryId, internal.id);
      assert.equal((saved.metadata as any).classification.structural.kind, "ezlink_topup");
      assert.equal((saved.metadata as any).classification.structural.counterpartId, topUp.id);

      // A charge with no top-up in the history: the wallet's side is written from it.
      await AssistantEntries.upsert(
        user.id,
        CreateEntrySchema.parse({ externalId: "email:ezlink-2@bank.example", date: "2026-12-12", description: "EZ-LINK AUTO TOP UP", amountOut: 10, currency: "SGD", account: dbs.id }),
        { actorType: "email_reader" },
      );
      const again = await runUser(user.id, deps(db, sg, new Date(NOW.getTime() + 2 * 3_600_000)));
      assert.equal(again.status, "ok");
      const fromBank = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: { startsWith: "simplygo:topup:bank:" } } });
      assert.equal(fromBank.accountId, wallet.id);
      assert.equal(Number(fromBank.amountIn), 10);
      assert.equal(fromBank.categoryId, internal.id);
      // A BUS/MRT fare isn't a top-up.
      const fare = await AssistantEntries.upsert(
        user.id,
        CreateEntrySchema.parse({ externalId: "email:busmrt-0@bank.example", date: "2026-12-14", description: "BUS/MRT 942796843 EZ-LINK", amountOut: 3.95, currency: "SGD", account: dbs.id }),
        { actorType: "email_reader" },
      );
      assert.notEqual((await db.transaction.findUniqueOrThrow({ where: { id: fare.transaction!.id } })).categoryId, internal.id);
    }),
  ));

test("BUS/MRT on linked cards: Internal from every source once the user says yes, past ones on request, and reconcile still matches", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uob, uobCard, dbs } = await setup(db, "sg-busmrt");
      const sg = fakeSimplyGo();
      const status = await signedIn(db, user.id, sg);
      await linkCard(user.id, status.cards[0].id, { action: "link", cardId: uobCard.id }, { db, now: NOW });
      const { internal } = await TransactionService.ensureReservedCategories(user.id);
      const busMrt = (id: string, date: string, account: string, amount = 3.95) =>
        AssistantEntries.upsert(
          user.id,
          CreateEntrySchema.parse({ externalId: `email:${id}@bank.example`, date, description: `BUS/MRT 94279684${id.slice(-1)}`, amountOut: amount, currency: "SGD", account }),
          { actorType: "email_reader" },
        );
      const before = await busMrt("bm-1", "2026-12-14", uob.id);
      assert.notEqual((await db.transaction.findUniqueOrThrow({ where: { id: before.transaction!.id } })).categoryId, internal.id);

      const answer = await setBusMrtInternal(user.id, true, db);
      assert.deepEqual(answer.accounts.map((account) => account.id), [uob.id]);
      assert.deepEqual(answer.past, { from: "2026-12-14", count: 1 });
      const rule = await db.importRule.findFirstOrThrow({ where: { userId: user.id, accountId: uob.id, matchValue: "BUS/MRT" } });
      assert.equal(rule.markInternal, true);

      // From the email reader or the assistant: Internal on the linked card's account, not elsewhere.
      const after = await busMrt("bm-2", "2026-12-15", uob.id);
      const elsewhere = await busMrt("bm-3", "2026-12-15", dbs.id);
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: after.transaction!.id } })).categoryId, internal.id);
      assert.notEqual((await db.transaction.findUniqueOrThrow({ where: { id: elsewhere.transaction!.id } })).categoryId, internal.id);
      // From a statement.
      const [row] = (await TransactionService.applyImportRules(user.id, "uob_credit_card", [
        { date: new Date("2026-12-15T00:00:00Z"), description: "BUS/MRT 942735373 SINGAPORE", amountOut: 2.56, amountIn: null, accountIdentifier: "UOB-4591" } as any,
      ])) as any[];
      assert.equal(row.linkage?.type, "internal");

      // Past ones, in the add-on's range.
      assert.deepEqual(await pastBusMrt(user.id, db), { from: "2026-12-14", count: 1 });
      assert.deepEqual(await applyBusMrtToPast(user.id, db), { from: "2026-12-14", updated: 1 });
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: before.transaction!.id } })).categoryId, internal.id);

      // No: the rules go.
      await setBusMrtInternal(user.id, false, db);
      assert.equal(await db.importRule.count({ where: { userId: user.id, matchValue: "BUS/MRT", accountId: uob.id } }), 0);

      // Reconcile pairs the bank's BUS/MRT line with the Internal entry as before.
      const statementRow: ReconcileRow = { rowId: "r1", rowIndex: 0, selected: true, accountId: uob.id, date: "2026-12-15", description: "BUS/MRT 942796842 SINGAPORE", amountIn: null, amountOut: 3.95 };
      const entry: ReconcileEntry = { id: after.transaction!.id, accountId: uob.id, date: "2026-12-15", description: "BUS/MRT 942796842", amountIn: null, amountOut: 3.95, entrySource: "assistant", categoryId: internal.id };
      const plan = buildReconcilePlan({ rows: [statementRow], entries: [entry] })!;
      assert.equal(plan.matched.length, 1);
    }),
  ));

test("the Monthly Transit Statement matches the journeys, wherever their card's account is, and leaves them there", () => {
  const transit = (rowId: string, date: string, description: string, amount: number): ReconcileRow => ({
    rowId,
    rowIndex: Number(rowId.slice(1)),
    selected: true,
    accountId: "acc-simplygo",
    date,
    description,
    amountIn: null,
    amountOut: amount,
    metadata: { statement: "SimplyGo Transit Statement", legs: [] },
  });
  const journey = (id: string, accountId: string, date: string, description: string, amount: number): ReconcileEntry => ({
    id,
    accountId,
    matchAccountId: accountId === "acc-simplygo" ? null : "acc-simplygo",
    date,
    description,
    amountIn: null,
    amountOut: amount,
    entrySource: "assistant",
  });
  const plan = buildReconcilePlan({
    rows: [transit("r0", "2026-12-14", "SimplyGo: Lakeside - Blk 1", 2.07), transit("r1", "2026-12-14", "SimplyGo: Opp Blk 1 - Outram Park", 1.77)],
    entries: [
      journey("j1", "acc-uob", "2026-12-14", "SimplyGo: Lakeside - Blk 1", 2.07),
      journey("j2", "acc-simplygo", "2026-12-14", "SimplyGo: Opp Blk 1 - Outram Park", 1.77),
      // Another card's journey isn't on this statement, and isn't left over on it either.
      journey("j3", "acc-ezlink", "2026-12-14", "SimplyGo: Blk 233 - Bedok Mkt Pl", 1.28),
    ],
  })!;
  assert.deepEqual(plan.matched.map((match) => [match.rowId, match.transactionId]), [["r0", "j1"], ["r1", "j2"]]);
  assert.deepEqual(plan.leftovers.map((item) => item.entry.id), []);
});

test("errors back off hard and the third in a row pauses; a refused sign-in pauses and forgets the session; the kill switch stops every request", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-backoff");
      const sg = fakeSimplyGo();
      await signedIn(db, user.id, sg);
      const hour = 3_600_000;

      sg.state.fail = 503;
      let now = new Date(NOW.getTime() + hour);
      const first = await runUser(user.id, deps(db, sg, now));
      assert.deepEqual([first.status, (first as any).kind], ["error", "network"]);
      let row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.equal(row.errors, 1);
      assert.equal(row.notBefore!.getTime(), now.getTime() + ERROR_BACKOFF[0]);
      assert.ok(row.nextRunAt! >= row.notBefore!);
      assert.equal((await simplygoStatus(user.id, { db, now })).state, "backoff");
      // The job doesn't run it before then.
      sg.state.calls = [];
      assert.equal(await sweepSimplyGo(db, new Date(now.getTime() + hour), { fetch: sg.fetch }), 0);
      assert.equal(sg.state.calls.length, 0);

      for (const step of [2, 3]) {
        now = new Date(now.getTime() + 30 * hour);
        await runUser(user.id, deps(db, sg, now));
        row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        assert.equal(row.errors, step);
      }
      assert.equal((row.pause as any).reason, "errors");
      const paused = await simplygoStatus(user.id, { db, now });
      assert.equal(paused.state, "paused");
      assert.match(paused.lastError!.message, /SimplyGo answered 503/);
      sg.state.calls = [];
      assert.deepEqual(await runUser(user.id, deps(db, sg, new Date(now.getTime() + hour))), { status: "skipped", reason: "paused" });
      assert.equal(sg.state.calls.length, 0);

      // Check now (the user acting) clears it; the session has expired, so it's refreshed once, as the app does.
      sg.state.fail = null;
      sg.state.token = "tok-new";
      now = new Date(now.getTime() + 2 * hour);
      const checked = await checkNow(user.id, deps(db, sg, now));
      assert.equal(checked.result.status, "ok");
      assert.ok(sg.paths().includes("v1/user/refresh_token"));
      assert.ok(sg.state.calls.length <= MAX_REQUESTS);
      await assert.rejects(checkNow(user.id, deps(db, sg, new Date(now.getTime() + 30_000))), /a moment ago/);

      // The password was changed on SimplyGo: the session is gone and the sign-in refused, so it pauses for a week.
      sg.state.password = "changed";
      sg.state.token = "tok-other";
      sg.state.knownDevice = true;
      await db.simplyGoConnection.update({ where: { userId: user.id }, data: { cardsAt: null } });
      now = new Date(now.getTime() + 2 * hour);
      sg.state.calls = [];
      const refusing = (async (url: string | URL, init?: RequestInit) =>
        String(url).endsWith("v1/user/refresh_token")
          ? new Response(JSON.stringify({ code: "E401", message: "Invalid refresh token", data: null }), { status: 401 })
          : sg.fetch(url, init)) as typeof fetch;
      const refused = await runUser(user.id, { db, fetch: refusing, now, random: () => 0.5 });
      assert.deepEqual([refused.status, (refused as any).kind], ["error", "login"]);
      row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.equal((row.pause as any).reason, "login");
      assert.equal(row.session, null);
      assert.equal(new Date((row.pause as any).until).getTime() - now.getTime(), 7 * 24 * hour);
      // It tries again only after the week (or when the user signs in again).
      assert.ok(row.nextRunAt! >= new Date((row.pause as any).until));

      // The kill switch: nothing is asked of SimplyGo, by the job or by Check now.
      await signIn(user.id, { email: EMAIL, password: "changed" }, deps(db, sg, now));
      await setStopped(user.id, true, { db, now });
      sg.state.calls = [];
      assert.deepEqual(await runUser(user.id, deps(db, sg, new Date(now.getTime() + 5 * hour))), { status: "skipped", reason: "stopped" });
      assert.equal(await sweepSimplyGo(db, new Date(now.getTime() + 5 * hour), { fetch: sg.fetch }), 0);
      await assert.rejects(checkNow(user.id, deps(db, sg, new Date(now.getTime() + 5 * hour))), /kill switch/);
      assert.equal(sg.state.calls.length, 0);
      assert.equal((await simplygoStatus(user.id, { db, now })).state, "stopped");
      // The add-on switched off: the same.
      await setStopped(user.id, false, { db, now });
      await setEnabled(user.id, false, { db, now });
      assert.deepEqual(await runUser(user.id, deps(db, sg, new Date(now.getTime() + 6 * hour))), { status: "skipped", reason: "off" });
      assert.equal(sg.state.calls.length, 0);
    }),
  ));

test("a code not given in time pauses it without asking SimplyGo again", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-otp-late");
      const sg = fakeSimplyGo();
      await setEnabled(user.id, true, { db, now: NOW });
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      const late = new Date(NOW.getTime() + 16 * 60_000);
      sg.state.calls = [];
      const status = await simplygoStatus(user.id, { db, now: late });
      assert.equal(status.state, "paused");
      assert.equal(status.pause?.reason, "otp");
      const row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.ok(row.nextRunAt && row.nextRunAt >= new Date(status.pause!.until));
      await assert.rejects(submitCode(user.id, "123456", { db, fetch: sg.fetch, now: late }), /isn't waiting for a code/);
      assert.equal(sg.state.calls.length, 0);
    }),
  ));

test("the SimplyGo API: read scopes for status, cards and journeys, accounts:write to change it, and no secrets in answers", () =>
  withChatDb(async (db) => {
    const { user, uobCard } = await withDatabase(db, () => setup(db, "sg-api"));
    const sg = fakeSimplyGo();
    await withDatabase(db, async () => {
      const status = await signedIn(db, user.id, sg, new Date());
      await linkCard(user.id, status.cards[0].id, { action: "link", cardId: uobCard.id }, { db, now: NOW });
    });
    const token = async (id: string, scopes: string[]) => {
      await db.apiToken.create({ data: { id, userId: user.id, name: id, secretHash: hashApiTokenSecret(`${id}-secret`), scopes } });
      return { Authorization: `Bearer pfa_${id}.${id}-secret`, "Content-Type": "application/json" };
    };
    const reader = await token("sgread01", ["transactions:review"]);
    const writer = await token("sgwrite1", ["accounts:write"]);
    const other = await token("sgothr01", ["analytics:read"]);
    const app = express();
    app.use(express.json());
    app.use((_request, _response, next) => void withDatabase(db, async () => next()));
    app.use("/api/agent/simplygo", simplygoRouter);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/agent/simplygo`;
    try {
      assert.equal((await fetch(`${base}/status`)).status, 401);
      assert.equal((await fetch(`${base}/status`, { headers: other })).status, 403);
      const raw = await (await fetch(`${base}/status`, { headers: reader })).text();
      const status = JSON.parse(raw);
      assert.equal(status.enabled, true);
      assert.equal(status.cards.length, 2);
      assert.equal(status.cards[0].ref, undefined);
      assert.match(status.risk, /terms of use/);
      for (const secret of [PASSWORD, "tok-1", "ref-1", "client-42", UOB_TOKEN]) assert.ok(!raw.includes(secret), `status has ${secret}`);
      const journeys = (await (await fetch(`${base}/journeys?days=60`, { headers: reader })).json()) as any;
      assert.equal(journeys.journeys.length, 2);
      assert.equal(journeys.journeys[0].legs.length, 2);
      assert.equal(journeys.journeys[0].writtenBy, "fortuna");
      // Changing it takes accounts:write.
      assert.equal((await fetch(`${base}/stopped`, { method: "POST", headers: reader, body: JSON.stringify({ stopped: true }) })).status, 403);
      const stopped = (await (await fetch(`${base}/stopped`, { method: "POST", headers: writer, body: JSON.stringify({ stopped: true }) })).json()) as any;
      assert.equal(stopped.state, "stopped");
      assert.equal((await fetch(`${base}/code`, { method: "POST", headers: writer, body: JSON.stringify({ code: "123456" }) })).status, 409);
    } finally {
      server.close();
    }
  }));
