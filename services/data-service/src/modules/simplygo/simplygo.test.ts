process.env.CHAT_ENCRYPTION_KEY_V1 ??= Buffer.alloc(32, 9).toString("base64");
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import { Prisma, type PrismaClient } from "@prisma/client";
import { openCredential } from "../chat/credentials";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { hashApiTokenSecret } from "../auth/api-token";
import { AssistantEntries } from "../transactions/assistant-entries.service";
import { CreateEntrySchema } from "../transactions/assistant-entries";
import { TransactionService } from "../transactions/transactions.service";
import { buildReconcilePlan, type ReconcileEntry, type ReconcileRow } from "../imports/reconcile-plan";
import { API_URL, compareVersions, forgetLearnedVersion, parseTrips, type CardInfo } from "./protocol";
import {
  checkNow,
  expiredCodeText,
  liftForcedUpdatePauses,
  refreshCheck,
  runUser,
  setEnabled,
  setStopped,
  signIn,
  simplygoStatus,
  submitCode,
  resendCode,
  signOut,
  SimplyGoServiceError,
} from "./service";
import { linkCard } from "./cards";
import { applyBusMrtToPast, pastBusMrt, setBusMrtInternal } from "./bus-mrt";
import { JOURNEY_RULE, syncJourneyRule } from "./journey-rule";
import { Rules } from "../rules/rules.service";
import { withUserEdits } from "../transactions/resend-guard";
import { sweepSimplyGo } from "./job";
import { CHECK_BACKOFF, ERROR_BACKOFF, MAX_REQUESTS, PAUSE_MS, REFRESH_MS } from "./schedule";
import { simplygoRouter } from "./simplygo.controller";
import type { PassCall } from "./instruction-pass";
import type { PassRequest } from "./instruction-pass.core";

/**
 * The add-on against a disposable database and a fake SimplyGo (no request
 * leaves the test). The answers follow the 9.32.0 app's models, as in
 * protocol.test.ts, and the sign-in the sequence confirmed live on 22 Dec 2026;
 * the riders and rides are made up.
 */

const SGT = 8 * 3_600_000;
const dec = (day: number, hhmm: string) => new Date(Date.UTC(2026, 11, day, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3))) - SGT);
const NOW = dec(15, "07:00");
const PASSWORD = "correct horse battery";
const EMAIL = "rider@example.test";
const MOBILE = "+65 9123 4567";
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
const FORCED_UPDATE_SAID = "A newer version of the app is available. To continue using this service, please update to the latest version and try again.";

/** A SimplyGo that knows one account, emails "123456" to a new device, and answers from the trips above. */
function fakeSimplyGo(o: { knownDevice?: boolean } = {}) {
  const state = {
    knownDevice: o.knownDevice ?? false,
    password: PASSWORD,
    token: "tok-1",
    calls: [] as Call[],
    fail: null as null | number,
    /** Turns away an older x-app-version with the BFF's forced update (null: any). */
    minVersion: null as null | string,
    /** What the App Store lookup says (null: it fails); each lookup is counted. */
    storeVersion: null as null | string,
    lookups: 0,
    /** The client id E412 gives a new sign-in; the pending code sign-ins SimplyGo has dropped. */
    clientId: "client-42",
    gone: new Set<string>(),
    /** Every code check answers 401 "session has expired", however fresh the sign-in. */
    codeStepBroken: false,
    /** The code that's taken, and what a wrong one gets: a refusal in words, or E412 again with this client id. */
    code: "123456",
    wrongCode: "E403" as "E403" | { e412: string | null },
    /** v2/cards answers this status instead of the list. */
    cardsStatus: null as null | number,
    trips: { [UOB_TOKEN]: UOB_TRIPS, [EZLINK]: EZLINK_TRIPS } as Record<string, unknown>,
    cards: [
      { can: UOB_TOKEN, type: "EMV", masked_pan: "5500 XXXX XXXX 4591" },
      { can: EZLINK, type: "ABT", masked_pan: null, created_at: "20250101", last_txn_at: "20261214", tokenized_date: "01022025" },
      { can: "9000", type: "CBT" },
    ] as unknown[],
  };
  const ok = (data: unknown) => new Response(JSON.stringify({ code: "", message: "", data }), { status: 200 });
  const no = (status: number, code: string, message: string, data: unknown = null) => new Response(JSON.stringify({ code, message, data }), { status });
  const session = () => ({ access_token: state.token, refresh_token: "ref-1", client_id: state.clientId });
  const fetchFn = (async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith("https://itunes.apple.com/lookup")) {
      state.lookups++;
      return state.storeVersion
        ? new Response(JSON.stringify({ resultCount: 1, results: [{ trackId: 667933103, version: state.storeVersion }] }), { status: 200 })
        : new Response("Service Unavailable", { status: 503 });
    }
    const path = String(url).replace(API_URL, "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = init?.headers as Record<string, string>;
    state.calls.push({ path, body, headers });
    assert.ok(!/^v[12]\/users\/authentication/.test(path), `${path} isn't asked any more`);
    if (state.fail) return new Response("{}", { status: state.fail });
    if (state.minVersion && compareVersions(headers["x-app-version"], state.minVersion) < 0)
      return new Response(JSON.stringify({ code: null, data: null, message: FORCED_UPDATE_SAID }), { status: 400 });
    if (path === "v2/users/login") {
      if (body.password !== state.password) return no(400, "E401", "Invalid email or password.");
      if (body.pin_code !== undefined) {
        if (state.codeStepBroken || state.gone.has(headers["x-client-id"])) return no(401, "", "Your session has expired, please log in again.");
        if (body.pin_code !== state.code)
          return state.wrongCode === "E403" ? no(400, "E403", "Invalid OTP.") : no(401, "E412", "Two-factor authentication required", state.wrongCode.e412);
        state.knownDevice = true;
        return ok(session());
      }
      if (state.knownDevice) return ok(session());
      const asked = no(401, "E412", "Two-factor authentication required", state.clientId);
      asked.headers.set("x-request-id", "req-secret-1");
      asked.headers.append("set-cookie", "AWSALB=cookie-secret-1; Path=/");
      return asked;
    }
    if (path === "v1/email-otp" || path === "v1/mobile-otp") return ok(null);
    if (path === "v1/user/refresh_token") {
      state.token = "tok-2";
      return ok({ access_token: state.token });
    }
    if (headers["x-auth-token"] !== state.token) return no(401, "", "Unauthorized");
    if (path === "v2/cards" && state.cardsStatus) return no(state.cardsStatus, "", "Unauthorized");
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
      assert.deepEqual(sg.paths().slice(3), ["v2/users/login", "v2/cards", `v5/emv/${UOB_TOKEN}/transactions`, `v5/abt/${EZLINK}/transactions`]);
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

/** An entry as twee wrote it from fare alerts (notif: id, legs without card or start), to the SimplyGo account; reviewed if asked. */
async function tweeAlertEntry(db: PrismaClient, userId: string, externalId: string, legs: Array<Record<string, unknown> & { ended: string; fare: number; from: string; to: string }>, o: { reviewed?: boolean } = {}) {
  const amount = Number(legs.reduce((n, leg) => n + leg.fare, 0).toFixed(2));
  const written = await AssistantEntries.upsert(
    userId,
    CreateEntrySchema.parse({
      externalId,
      date: "2026-12-14",
      time: legs[0].ended,
      description: `SimplyGo: ${legs[0].from} - ${legs[legs.length - 1].to}`,
      amountOut: amount,
      currency: "SGD",
      account: "SimplyGo",
      metadata: { simplygo: { from: legs[0].from, to: legs[legs.length - 1].to, fare: amount, legs, groupedBy: "twee" } },
    }),
    { actorType: "assistant" },
  );
  if (o.reviewed) await db.transaction.update({ where: { id: written.transaction!.id }, data: { reviewStatus: "reviewed", reviewedAt: NOW } });
  return written.transaction!.id;
}

const NOTIF_14_DEC = "notif:sg.com.transitlink:0|sg.com.transitlink|0|FCM-Notification:710608624|10598:1797209079094";
/** 14 Dec's morning as twee's two fare alerts made it, and as it was reviewed. */
const TWEE_14_DEC_LEGS = [
  { to: "Redhill", fare: 1.98, from: "Lakeside", line: null, mode: "train", ended: "08:44" },
  { to: "Blk 1", fare: 0.09, from: "Redhill Stn", line: "145", mode: "bus", ended: "08:56" },
];
const MORNING_TRAIN = trip("Rail", "Lakeside", "Redhill", "08:21 AM", "08:44 AM", "1.98");
const morningBus = (service = "145") => trip("Bus", "Redhill Stn", "Blk 1", "08:45 AM", "08:56 AM", "0.09", service);

/** A SimplyGo whose UOB card has these trips, and the EZ-Link card none. */
function fakeSimplyGoWith(trips: unknown, o: { knownDevice?: boolean } = {}) {
  const sg = fakeSimplyGo(o);
  sg.state.trips[UOB_TOKEN] = trips;
  sg.state.trips[EZLINK] = { transactions_by_date: [] };
  return sg;
}

/** Signed in, the UOB card linked, with this history on it: what the first run wrote. */
async function linkWith(db: PrismaClient, userId: string, cardId: string, trips: unknown) {
  const sg = fakeSimplyGoWith(trips);
  const status = await signedIn(db, userId, sg);
  return (await linkCard(userId, status.cards[0].id, { action: "link", cardId }, { db, now: NOW })).written;
}

const simplygoEntries = (db: PrismaClient, userId: string) => db.transaction.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

test("14 Dec (fortu-c7e7): the history's train and bus are both in the reviewed entry twee made from alerts, so nothing new is written", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      for (const [name, trips] of [
        // As the brief gives it, and as SimplyGo really answered: Bus "145A" where the alert said "145".
        ["sg-14dec", day([{ type: "Journey", trips: [MORNING_TRAIN, morningBus()] }])],
        ["sg-14dec-145a", day([{ type: "Journey", trips: [MORNING_TRAIN, morningBus("145A")] }])],
        // Only the bus leg read: a journey whose start looks missing, which twee wrote as the $0.09 entry.
        ["sg-14dec-bus", day([{ type: "Journey", trips: [morningBus("145A")] }])],
        // The train's tap-out on SimplyGo's clock 5 minutes off the alert's: the bus still finds the entry.
        ["sg-14dec-late", day([{ type: "Journey", trips: [trip("Rail", "Lakeside", "Redhill", "08:21 AM", "08:49 AM", "1.98"), morningBus()] }])],
      ] as const) {
        const { user, uobCard } = await setup(db, name);
        const id = await tweeAlertEntry(db, user.id, NOTIF_14_DEC, TWEE_14_DEC_LEGS, { reviewed: true });
        const written = await linkWith(db, user.id, uobCard.id, trips);
        const entries = await simplygoEntries(db, user.id);
        assert.deepEqual(entries.map((entry) => [entry.id, entry.externalId, entry.description, Number(entry.amountOut), entry.reviewStatus]), [[id, NOTIF_14_DEC, "SimplyGo: Lakeside - Blk 1", 2.07, "reviewed"]], name);
        assert.deepEqual(entries[0].questions ?? [], [], name);
        assert.equal(written.asked, 0, name);
        if (name === "sg-14dec" || name === "sg-14dec-145a") assert.equal(written.adopted, 1, name);
        else assert.equal(written.skipped, 1, name);
      }
    }),
  ));

const THREE_LEGS = [
  trip("Rail", "Lakeside", "Redhill", "08:21 AM", "08:44 AM", "1.98"),
  trip("Bus", "Redhill Stn", "Opp Blk 1", "08:45 AM", "08:56 AM", "0.09", "145"),
  trip("Bus", "Blk 1", "Blk 3", "09:02 AM", "09:10 AM", "0.05", "61"),
];
/** The same journey from the alerts, the middle bus leg's alert missed. */
const WITHOUT_MIDDLE = [
  { to: "Redhill", fare: 1.98, from: "Lakeside", line: null, mode: "train", ended: "08:44" },
  { to: "Blk 3", fare: 0.05, from: "Blk 1", line: "61", mode: "bus", ended: "09:10" },
];

test("a leg the alerts missed fills the unreviewed entry it belongs to; a reviewed one gets a question, never a second entry", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const open = await setup(db, "sg-middle");
      const openId = await tweeAlertEntry(db, open.user.id, NOTIF_14_DEC, WITHOUT_MIDDLE);
      const filled = await linkWith(db, open.user.id, open.uobCard.id, day([{ type: "Journey", trips: THREE_LEGS }]));
      assert.equal(filled.adopted, 1);
      const [entry, ...more] = await simplygoEntries(db, open.user.id);
      assert.equal(more.length, 0);
      assert.equal(entry.id, openId);
      assert.equal(entry.externalId, NOTIF_14_DEC);
      assert.equal(Number(entry.amountOut), 2.12);
      assert.equal(entry.description, "SimplyGo: Lakeside - Blk 3");
      assert.deepEqual((entry.metadata as any).assistant.simplygo.legs.map((leg: any) => [leg.ended, leg.fare]), [["08:44", 1.98], ["08:56", 0.09], ["09:10", 0.05]]);

      const owned = await setup(db, "sg-middle-reviewed");
      const ownedId = await tweeAlertEntry(db, owned.user.id, NOTIF_14_DEC, WITHOUT_MIDDLE, { reviewed: true });
      const asked = await linkWith(db, owned.user.id, owned.uobCard.id, day([{ type: "Journey", trips: THREE_LEGS }]));
      assert.equal(asked.kept, 1);
      assert.equal(asked.asked, 1);
      const [kept, ...none] = await simplygoEntries(db, owned.user.id);
      assert.equal(none.length, 0);
      assert.equal(kept.id, ownedId);
      assert.equal(Number(kept.amountOut), 2.03);
      assert.equal(kept.reviewStatus, "to_review");
      assert.ok(kept.reviewReasons.includes("message_changed"));
      assert.equal((kept.questions as any[]).length, 1);

      // The next run asks nothing more and writes nothing new.
      const again = await runUser(owned.user.id, deps(db, fakeSimplyGoWith(day([{ type: "Journey", trips: THREE_LEGS }]), { knownDevice: true }), new Date(NOW.getTime() + 2 * 3_600_000)));
      assert.equal((again as any).counts.unchanged, 1);
      assert.equal(await db.transaction.count({ where: { userId: owned.user.id } }), 1);
    }),
  ));

test("two riders with identical legs on one card are still two journeys, when one of them is already an entry", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard } = await setup(db, "sg-two-riders");
      const id = await tweeAlertEntry(db, user.id, NOTIF_14_DEC, TWEE_14_DEC_LEGS);
      const journey = { type: "Journey", trips: [MORNING_TRAIN, morningBus()] };
      const written = await linkWith(db, user.id, uobCard.id, day([journey, journey]));
      assert.equal(written.adopted, 1);
      assert.equal(written.skipped, 0);
      const entries = await simplygoEntries(db, user.id);
      assert.deepEqual(entries.map((entry) => [entry.description, Number(entry.amountOut)]), [["SimplyGo: Lakeside - Blk 1", 2.07], ["SimplyGo: Lakeside - Blk 1", 2.07]]);
      assert.equal(entries[0].id, id);
      assert.match(entries[1].externalId!, /^simplygo:history:/);

      // And with no entry before them, two entries.
      const fresh = await setup(db, "sg-two-riders-fresh");
      const both = await linkWith(db, fresh.user.id, fresh.uobCard.id, day([journey, journey]));
      assert.equal(both.written, 2);
      assert.equal(await db.transaction.count({ where: { userId: fresh.user.id } }), 2);
    }),
  ));

test("after a sync, the new journeys a scoped instruction covers are decided by it in one model call; a failed call leaves them flagged", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uob, uobCard } = await setup(db, "sg-pass");
      const transport = await db.category.create({ data: { userId: user.id, name: "Transportation" } });
      const instruction = await db.classificationInstruction.create({
        data: {
          userId: user.id,
          text: "Exact duplicate journeys mean both rode, one each. Labels “MRT/Bus (Madeline)” and “MRT/Bus (Johan)”; Madeline's are reimbursable in full with the note “Madeline”.",
          scopeType: "account",
          accountId: uob.id,
          kind: "lasting",
          author: "user",
        },
      });
      const journey = { type: "Journey", trips: [MORNING_TRAIN, morningBus()] };
      const evening = { type: "Journey", trips: [trip("Bus", "Opp Blk 1", "Redhill Stn", "05:31 PM", "05:40 PM", "1.28", "145")] };
      const sg = fakeSimplyGoWith(day([journey, journey, evening]));
      // The first read, before the card is linked, writes nothing.
      const status = await signedIn(db, user.id, sg);
      // The one-off relabel had nothing to do (no journeys from 15 Dec), so it's done.
      assert.ok((await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } })).journeysRelabelledAt);
      await db.simplyGoCard.update({ where: { id: status.cards[0].id }, data: { accountId: uob.id, cardId: uobCard.id, linkedAt: NOW } });

      // The model (mocked): one each for the duplicate pair; the evening bus left open.
      const calls: PassRequest[] = [];
      const classify: PassCall = async (_userId, input) => {
        calls.push(input);
        const [a, b] = input.entries.filter((entry) => entry.description === "SimplyGo: Lakeside - Blk 1");
        return {
          reply: JSON.stringify({
            decisions: [
              { id: a.id, label: "MRT/Bus (Johan)", category: "Transportation", reimbursable: null, instructionIds: [instruction.id], reason: "One each", confidence: 0.9 },
              { id: b.id, label: "MRT/Bus (Madeline)", category: null, reimbursable: { amount: null, note: "Madeline" }, instructionIds: [instruction.id], reason: "One each", confidence: 0.9 },
            ],
          }),
        };
      };
      const later = new Date(NOW.getTime() + 2 * 3_600_000);
      const run = await runUser(user.id, { ...deps(db, sg, later), classify });
      assert.equal(run.status, "ok");
      assert.equal((run as any).counts.written, 3);
      assert.equal((run as any).counts.classified, 2);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].instructions.map((item) => item.id), [instruction.id]);
      assert.equal(calls[0].entries.filter((entry) => entry.decide).length, 3);
      const pair = calls[0].entries.filter((entry) => entry.description === "SimplyGo: Lakeside - Blk 1");
      assert.ok(pair[0].sameAs && pair[0].sameAs === pair[1].sameAs);
      const open = calls[0].entries.find((entry) => entry.description.startsWith("SimplyGo: Opp Blk 1"))!;
      assert.equal(open.sameAs, null);

      const rows = new Map((await db.transaction.findMany({ where: { userId: user.id } })).map((row) => [row.id, row]));
      const johan = rows.get(pair[0].id)!;
      const madeline = rows.get(pair[1].id)!;
      for (const row of [johan, madeline]) {
        const classification = (row.metadata as any).classification;
        assert.equal(classification.decidedBy, "instruction");
        assert.equal(classification.instructionId, instruction.id);
        assert.equal(classification.instructionPending, undefined);
        assert.equal(row.categoryId, transport.id);
        assert.equal(row.reviewStatus, "to_review");
        assert.ok(row.reviewReasons.includes("assistant_category"));
        assert.ok(!row.reviewReasons.includes("instruction_pending"));
      }
      assert.deepEqual([johan.label, johan.reimbursable], ["MRT/Bus (Johan)", false]);
      assert.deepEqual([madeline.label, madeline.reimbursable, Number(madeline.reimbursableAmount), madeline.reimbursableNote], ["MRT/Bus (Madeline)", true, 2.07, "Madeline"]);
      // Left open: the rule's label and category as a fallback, still waiting for the instruction.
      const left = rows.get(open.id)!;
      assert.deepEqual([left.label, left.categoryId], ["MRT/Bus", transport.id]);
      assert.equal((left.metadata as any).classification.decidedBy, "rule");
      assert.deepEqual((left.metadata as any).classification.instructionPending, [instruction.id]);
      assert.ok(left.reviewReasons.includes("instruction_pending"));

      // Nothing new on the next run: no call.
      await runUser(user.id, { ...deps(db, sg, new Date(later.getTime() + 2 * 3_600_000)), classify });
      assert.equal(calls.length, 1);

      // A new journey and a failed call (the model isn't on the account): the run goes on, and the journey stays flagged.
      sg.state.trips[UOB_TOKEN] = day([journey, journey, evening, { type: "Journey", trips: [trip("Rail", "Outram Park", "Lakeside", "09:10 PM", "09:40 PM", "2.10")] }]);
      const failing: PassCall = async () => {
        throw new Error("gpt-6.2-sol is unavailable for this account.");
      };
      const failed = await runUser(user.id, { ...deps(db, sg, new Date(later.getTime() + 4 * 3_600_000)), classify: failing });
      assert.equal(failed.status, "ok");
      assert.equal((failed as any).counts.written, 1);
      assert.equal((failed as any).counts.classified, 0);
      const added = await db.transaction.findFirstOrThrow({ where: { userId: user.id, description: "SimplyGo: Outram Park - Lakeside" } });
      assert.equal(added.label, "MRT/Bus");
      assert.deepEqual((added.metadata as any).classification.instructionPending, [instruction.id]);
      assert.ok(added.reviewReasons.includes("instruction_pending"));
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

test("journeys are labelled MRT/Bus as Transportation by a rule on the Rules page that follows the add-on; a label set by hand stays, top-ups aren't touched", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, uobCard } = await setup(db, "sg-journey-rule");
      const transport = await db.category.create({ data: { userId: user.id, name: "Transportation" } });
      const { internal } = await TransactionService.ensureReservedCategories(user.id);
      const sg = fakeSimplyGo();

      // Switched on: one ordinary rule, listed with the others.
      const status = await signedIn(db, user.id, sg);
      const listed = (await Rules.list(user.id)).rules.filter((rule) => rule.name === JOURNEY_RULE.name);
      assert.equal(listed.length, 1);
      assert.deepEqual(
        [listed[0].enabled, listed[0].origin, listed[0].matchType, listed[0].matchValue, listed[0].caseSensitive, listed[0].setLabel, listed[0].setCategoryName, listed[0].markInternal],
        [true, "user", "description_contains", "SimplyGo:", true, "MRT/Bus", "Transportation", false],
      );
      const ruleId = listed[0].id;
      assert.equal((await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } })).journeyRuleId, ruleId);

      // New journeys, on the bank card and the EZ-Link wallet: MRT/Bus, Transportation. The top-up stays a transfer in, unlabelled.
      await linkCard(user.id, status.cards[0].id, { action: "link", cardId: uobCard.id }, { db, now: NOW });
      await linkCard(user.id, status.cards[1].id, { action: "create" }, { db, now: NOW });
      const rows = await db.transaction.findMany({ where: { userId: user.id }, orderBy: { description: "asc" } });
      const journeys = rows.filter((row) => row.description.startsWith("SimplyGo:"));
      assert.deepEqual(
        journeys.map((row) => [row.description, row.label, row.categoryId]),
        [
          ["SimplyGo: Blk 233 - Bedok Mkt Pl", "MRT/Bus", transport.id],
          ["SimplyGo: Lakeside - Blk 1", "MRT/Bus", transport.id],
          ["SimplyGo: Opp Blk 1 - Outram Park", "MRT/Bus", transport.id],
        ],
      );
      assert.equal((journeys[0].metadata as any).classification.ruleId, ruleId);
      const topUp = rows.find((row) => row.description.startsWith("EZ-Link top-up"))!;
      assert.equal(topUp.label, null);
      assert.equal(topUp.categoryId, internal.id);
      assert.equal((topUp.linkage as any)?.type, "internal");

      // Whose ride it was, set by hand: kept when SimplyGo's fare for it changes and it's written again.
      const evening = journeys.find((row) => row.description === "SimplyGo: Opp Blk 1 - Outram Park")!;
      await db.transaction.update({ where: { id: evening.id }, data: { label: "MRT/Bus (Madeline)", metadata: withUserEdits(evening.metadata, ["label"]) as Prisma.InputJsonValue } });
      sg.state.trips[UOB_TOKEN] = day([
        { type: "Journey", trips: [trip("Rail", "Lakeside", "Redhill", "08:30 AM", "08:42 AM", "1.98"), trip("Bus", "Redhill Stn", "Blk 1", "08:50 AM", "08:57 AM", "0.09", "145")] },
        { type: "Journey", trips: [trip("Bus", "Opp Blk 1", "Redhill Stn", "05:31 PM", "05:40 PM", "1.38", "145"), trip("Rail", "Redhill", "Outram Park", "05:45 PM", "05:58 PM", "0.49")] },
      ]);
      const later = new Date(NOW.getTime() + 2 * 3_600_000);
      assert.equal((await runUser(user.id, deps(db, sg, later))).status, "ok");
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: evening.id } })).label, "MRT/Bus (Madeline)");

      // The rule as the user edits it is left as it is; deleted, it isn't made again while the add-on stays on.
      await Rules.update(user.id, ruleId, { setLabel: "MRT/Bus (Johan)" }, { actorType: "trusted_service" });
      await runUser(user.id, deps(db, sg, new Date(later.getTime() + 2 * 3_600_000)));
      const kept = await db.importRule.findMany({ where: { userId: user.id, matchValue: "SimplyGo:" } });
      assert.deepEqual(kept.map((rule) => [rule.id, rule.setLabel]), [[ruleId, "MRT/Bus (Johan)"]]);
      await db.importRule.delete({ where: { id: ruleId } });
      assert.equal(await syncJourneyRule(user.id, db), ruleId);
      assert.equal(await db.importRule.count({ where: { userId: user.id, matchValue: "SimplyGo:" } }), 0);

      // Off and on again: made afresh. Off: gone, and the BUS/MRT rules' sync leaves it alone while it's there.
      await setEnabled(user.id, false, { db, now: NOW });
      await setEnabled(user.id, true, { db, now: NOW });
      const fresh = await db.importRule.findFirstOrThrow({ where: { userId: user.id, matchValue: "SimplyGo:" } });
      assert.equal(fresh.setLabel, "MRT/Bus");
      await setBusMrtInternal(user.id, true, db);
      assert.equal(await db.importRule.count({ where: { id: fresh.id } }), 1);
      await setEnabled(user.id, false, { db, now: NOW });
      assert.equal(await db.importRule.count({ where: { userId: user.id, matchValue: "SimplyGo:" } }), 0);
      assert.equal((await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } })).journeyRuleId, null);
    }),
  ));

test("the backfill labels the journeys already there MRT/Bus and Uncategorized ones Transportation, once, and nothing else", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, simplygo } = await setup(db, "sg-journey-backfill");
      const transport = await db.category.create({ data: { userId: user.id, name: "Transportation" } });
      const food = await db.category.create({ data: { userId: user.id, name: "Food" } });
      const { uncategorized, internal } = await TransactionService.ensureReservedCategories(user.id);
      const row = (externalId: string | null, description: string, data: Record<string, unknown> = {}) =>
        db.transaction.create({
          data: { userId: user.id, accountId: simplygo.id, accountIdentifier: "SimplyGo", date: new Date("2026-12-20T00:00:00Z"), description, amountOut: 1.28, externalId, ...data },
        });
      const empty = await row("simplygo:history:k1", "SimplyGo: Blk 233 - Bedok Mkt Pl", { categoryId: uncategorized.id, reviewStatus: "reviewed" });
      const blank = await row("simplygo:history:k2", "SimplyGo: Simei - Blk 560A", { label: " ", categoryId: transport.id, reviewStatus: "to_review" });
      const twee = await row("notif:sg.com.transitlink:0|x|1", "SimplyGo: Downtown East - Blk 233");
      const manual = await row("simplygo:history:k3", "SimplyGo: Promenade - Simei", { label: "MRT/Bus (Johan)", categoryId: food.id });
      const asInternal = await row("simplygo:history:k4", "SimplyGo: Lakeside - Blk 1", { categoryId: internal.id, linkage: { type: "internal" } });
      const topUp = await row("simplygo:topup:k5", "EZ-Link top-up ••4000", { amountOut: null, amountIn: 20 });
      const statement = await row(null, "SimplyGo: Orchard NSEW - Simei");

      const sql = readFileSync(path.join(__dirname, "../../../prisma/migrations/20261220000200_simplygo_journey_rule/migration.sql"), "utf8")
        .replace(/--.*$/gm, "")
        .split(";")
        .map((statement) => statement.trim())
        .filter((statement) => statement.startsWith("UPDATE"));
      assert.equal(sql.length, 2);
      for (const statement of sql) await db.$executeRawUnsafe(statement);

      const after = async (id: string) => {
        const saved = await db.transaction.findUniqueOrThrow({ where: { id } });
        return [saved.label, saved.categoryId];
      };
      assert.deepEqual(await after(empty.id), ["MRT/Bus", transport.id]);
      assert.deepEqual(await after(blank.id), ["MRT/Bus", transport.id]);
      assert.deepEqual(await after(twee.id), ["MRT/Bus", transport.id]);
      assert.deepEqual(await after(manual.id), ["MRT/Bus (Johan)", food.id]);
      assert.deepEqual(await after(asInternal.id), ["MRT/Bus", internal.id]);
      assert.deepEqual(await after(topUp.id), [null, null]);
      assert.deepEqual(await after(statement.id), [null, null]);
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

test("pull-to-refresh: runs only when the job would, at most once in 10 minutes, and never clears a pause, the backoff or the kill switch", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-refresh");
      const sg = fakeSimplyGo();
      const minute = 60_000;
      const hour = 60 * minute;
      const at = (ms: number) => new Date(NOW.getTime() + ms);
      const row = () => db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      const pull = async (now: Date) => {
        sg.state.calls = [];
        const { result } = await refreshCheck(user.id, deps(db, sg, now));
        return { result, calls: sg.state.calls.length };
      };

      // Off, then signed out: skipped, nothing asked.
      assert.deepEqual(await pull(at(hour)), { result: { status: "skipped", reason: "off" }, calls: 0 });
      await setEnabled(user.id, true, { db, now: NOW });
      assert.deepEqual(await pull(at(hour)), { result: { status: "skipped", reason: "signed_out" }, calls: 0 });

      // Waiting for the emailed code: skipped, and the code is still waited for.
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      assert.deepEqual(await pull(at(minute)), { result: { status: "skipped", reason: "otp" }, calls: 0 });
      assert.notEqual((await row()).otp, null);
      await submitCode(user.id, "123456", deps(db, sg));

      // Just read (with the code): within 10 minutes, a pull doesn't ask SimplyGo.
      assert.deepEqual(await pull(at(minute)), { result: { status: "skipped", reason: "recent" }, calls: 0 });
      assert.deepEqual(await pull(at(REFRESH_MS - minute)), { result: { status: "skipped", reason: "recent" }, calls: 0 });

      // After 10 minutes it reads, as a run does; two pulls a minute apart ask SimplyGo once.
      const first = await pull(at(REFRESH_MS + minute));
      assert.equal(first.result.status, "ok");
      assert.ok(first.calls > 0 && first.calls <= MAX_REQUESTS);
      assert.equal((await row()).lastCheckAt!.getTime(), at(REFRESH_MS + minute).getTime());
      assert.deepEqual(await pull(at(REFRESH_MS + 2 * minute)), { result: { status: "skipped", reason: "recent" }, calls: 0 });

      // Backing off after an error: skipped until the backoff ends, which stays as it was.
      sg.state.fail = 503;
      let now = at(hour);
      assert.equal((await runUser(user.id, deps(db, sg, now))).status, "error");
      const notBefore = (await row()).notBefore!;
      assert.equal(notBefore.getTime(), now.getTime() + ERROR_BACKOFF[0]);
      sg.state.fail = null;
      assert.deepEqual(await pull(new Date(now.getTime() + hour)), { result: { status: "skipped", reason: "backoff" }, calls: 0 });
      assert.equal((await row()).notBefore!.getTime(), notBefore.getTime());
      assert.equal((await row()).errors, 1);

      // Paused after a failure: skipped, and the pause stays (only Check now clears it).
      now = new Date(notBefore.getTime() + hour);
      const pause = { reason: "changed", message: "SimplyGo answered 418.", at: now.toISOString(), until: new Date(now.getTime() + PAUSE_MS.changed).toISOString() };
      await db.simplyGoConnection.update({ where: { userId: user.id }, data: { pause, notBefore: null, errors: 0 } });
      assert.deepEqual(await pull(new Date(now.getTime() + hour)), { result: { status: "skipped", reason: "paused" }, calls: 0 });
      assert.deepEqual((await row()).pause, pause);
      assert.equal((await simplygoStatus(user.id, { db, now: new Date(now.getTime() + hour) })).state, "paused");

      // Stopped by the kill switch: skipped, still stopped.
      await db.simplyGoConnection.update({ where: { userId: user.id }, data: { pause: Prisma.DbNull } });
      await setStopped(user.id, true, { db, now });
      assert.deepEqual(await pull(new Date(now.getTime() + hour)), { result: { status: "skipped", reason: "stopped" }, calls: 0 });
      assert.equal((await row()).stopped, true);

      // Off again on the server: skipped.
      await setStopped(user.id, false, { db, now });
      process.env.SIMPLYGO = "off";
      try {
        assert.deepEqual(await pull(new Date(now.getTime() + hour)), { result: { status: "skipped", reason: "disabled" }, calls: 0 });
      } finally {
        delete process.env.SIMPLYGO;
      }

      // Nothing holding it back: it reads.
      const ok = await pull(new Date(now.getTime() + hour));
      assert.equal(ok.result.status, "ok");
      assert.ok(ok.calls > 0);
    }),
  ));

test("a forced update: the App Store's version is looked up and the run goes on with it; without one it pauses for hours, saying why", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      forgetLearnedVersion();
      try {
        const { user } = await setup(db, "sg-outdated");
        const sg = fakeSimplyGo();
        await signedIn(db, user.id, sg);
        const hour = 3_600_000;

        // SimplyGo now wants 9.36.0 and the App Store can't be reached: one request, then a short pause.
        sg.state.minVersion = "9.36.0";
        sg.state.calls = [];
        let now = new Date(NOW.getTime() + hour);
        const refused = await runUser(user.id, deps(db, sg, now));
        assert.deepEqual([refused.status, (refused as any).kind], ["error", "outdated"]);
        assert.equal(sg.state.calls.length, 1);
        assert.equal(sg.state.lookups, 1);
        let row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        assert.equal((row.pause as any).reason, "outdated");
        assert.equal(new Date((row.pause as any).until).getTime() - now.getTime(), PAUSE_MS.outdated);
        assert.ok(PAUSE_MS.outdated <= 6 * hour);
        assert.ok(row.nextRunAt! >= new Date((row.pause as any).until));
        assert.notEqual(row.session, null);
        const paused = await simplygoStatus(user.id, { db, now });
        assert.equal(paused.state, "paused");
        assert.equal(paused.pause?.reason, "outdated");
        assert.match(paused.lastError!.message, /SimplyGo needs a newer app version than 9\.34\.0; Fortuna will retry/);
        assert.equal(paused.lastError!.said, FORCED_UPDATE_SAID);

        // After the pause the App Store has it: the request goes again with 9.36.0, and the run reads as before.
        sg.state.storeVersion = "9.36.0";
        sg.state.calls = [];
        now = new Date(new Date((row.pause as any).until).getTime() + hour);
        const ok = await runUser(user.id, deps(db, sg, now));
        assert.equal(ok.status, "ok");
        assert.equal(sg.state.lookups, 2);
        assert.deepEqual(
          sg.state.calls.map((call) => call.headers["x-app-version"]),
          sg.state.calls.map((_, index) => (index === 0 ? "9.34.0" : "9.36.0")),
        );
        row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        assert.equal(row.pause, null);
        assert.equal(row.lastError, null);
        // The next run sends it from the start, without looking it up again.
        sg.state.calls = [];
        await runUser(user.id, deps(db, sg, new Date(now.getTime() + 2 * hour)));
        assert.equal(sg.state.lookups, 2);
        assert.ok(sg.state.calls.every((call) => call.headers["x-app-version"] === "9.36.0"));
      } finally {
        forgetLearnedVersion();
      }
    }),
  ));

test("at startup, a 3-day pause that was really SimplyGo's forced update is lifted, and no other pause", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const hour = 3_600_000;
      const forced = await setup(db, "sg-lift-forced");
      const other = await setup(db, "sg-lift-other");
      const off = await setup(db, "sg-lift-off");
      const sgForced = fakeSimplyGo();
      await signedIn(db, forced.user.id, sgForced);
      await signedIn(db, other.user.id, fakeSimplyGo());
      await signedIn(db, off.user.id, fakeSimplyGo());
      const at = new Date(NOW.getTime() + hour);
      const until = new Date(at.getTime() + 3 * 24 * hour);
      // As fortu-ef11 left it on 19 Dec: "changed", with the forced update in the last error.
      const pausedBy = (said: string, message = "SimplyGo answered 400.") => ({
        pause: { reason: "changed", message, at: at.toISOString(), until: until.toISOString() },
        lastError: { at: at.toISOString(), message, said, shape: "{code:null,data:null,message:string}" },
        nextRunAt: until,
      });
      await db.simplyGoConnection.update({ where: { userId: forced.user.id }, data: pausedBy(FORCED_UPDATE_SAID) });
      await db.simplyGoConnection.update({ where: { userId: other.user.id }, data: pausedBy("Something else went wrong.", "SimplyGo answered 418.") });
      await db.simplyGoConnection.update({ where: { userId: off.user.id }, data: { ...pausedBy(FORCED_UPDATE_SAID), enabled: false } });

      const now = new Date(at.getTime() + 2 * hour);
      assert.equal(await liftForcedUpdatePauses(db, now), 2);
      const lifted = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: forced.user.id } });
      assert.equal(lifted.pause, null);
      assert.equal(lifted.nextRunAt!.getTime(), now.getTime());
      const kept = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: other.user.id } });
      assert.equal((kept.pause as any).reason, "changed");
      assert.equal(kept.nextRunAt!.getTime(), until.getTime());
      // Switched off: the pause goes, but nothing is scheduled.
      const switchedOff = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: off.user.id } });
      assert.equal(switchedOff.pause, null);
      assert.equal(switchedOff.nextRunAt, null);
      // Running it again changes nothing.
      assert.equal(await liftForcedUpdatePauses(db, now), 0);

      // The next sweep reads the lifted one at once, with the new version.
      sgForced.state.calls = [];
      assert.equal(await sweepSimplyGo(db, now, { fetch: sgForced.fetch, random: () => 0.5 }), 1);
      assert.ok(sgForced.state.calls.length > 0);
      assert.ok(sgForced.state.calls.every((call) => call.headers["x-app-version"] === "9.34.0"));
      const after = await simplygoStatus(forced.user.id, { db, now });
      assert.equal(after.state, "ok");
      assert.equal(after.lastError, null);
    }),
  ));

test("a code not given in time ends the sign-in without asking SimplyGo again", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-otp-late");
      const sg = fakeSimplyGo();
      await setEnabled(user.id, true, { db, now: NOW });
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      const late = new Date(NOW.getTime() + 16 * 60_000);
      sg.state.calls = [];
      // A first sign-in that wasn't finished keeps no password: signed out, and nothing is due.
      const status = await simplygoStatus(user.id, { db, now: late });
      assert.equal(status.state, "signed_out");
      assert.equal(status.lastError?.message, "No code was entered in time.");
      const row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.deepEqual([row.email, row.secret, row.session, row.otp, row.nextRunAt], [null, null, null, null, null]);
      await assert.rejects(submitCode(user.id, "123456", { db, fetch: sg.fetch, now: late }), /isn't waiting for a code/);
      assert.equal(sg.state.calls.length, 0);
    }),
  ));

test("22 Dec 2026: a code whose sign-in SimplyGo dropped signs in afresh and emails a new code; no pause, no refused password", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-otp-expired");
      const sg = fakeSimplyGo();
      await setEnabled(user.id, true, { db, now: NOW });
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      // SimplyGo drops the pending sign-in; a new one gets another client id.
      sg.state.gone.add("client-42");
      sg.state.clientId = "client-43";
      sg.state.calls = [];
      const later = new Date(NOW.getTime() + 5 * 60_000);
      await assert.rejects(submitCode(user.id, "123456", { db, fetch: sg.fetch, now: later }), (e: SimplyGoServiceError) => e.message === expiredCodeText("email") && e.status === 409);
      assert.deepEqual(sg.paths(), ["v2/users/login", "v2/users/login", "v1/email-otp"]);
      assert.equal(sg.state.calls[2].headers["x-client-id"], "client-43");
      const waiting = await simplygoStatus(user.id, { db, now: later });
      assert.equal(waiting.state, "otp");
      assert.equal(waiting.pause, null);
      assert.equal(waiting.lastError, null);
      assert.equal(waiting.otp?.triesLeft, 3);
      assert.equal(waiting.otp?.until, new Date(later.getTime() + 10 * 60_000).toISOString());
      // The newest code, under the new sign-in, signs in.
      const done = await submitCode(user.id, "123456", deps(db, sg, later));
      assert.equal(done.state, "ok");
      assert.equal(sg.state.calls[3].headers["x-client-id"], "client-43");
      const row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.ok(!JSON.stringify(row).includes(PASSWORD));

      // Every sign-in dropped: after 3 fresh starts it pauses as a code problem (3 days), never as a refused password.
      const other = await setup(db, "sg-otp-expired-again");
      const always = fakeSimplyGo();
      await setEnabled(other.user.id, true, { db, now: NOW });
      await signIn(other.user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: always.fetch, now: NOW });
      always.state.gone.add("client-42");
      const step = (i: number) => new Date(NOW.getTime() + (i + 1) * 5 * 60_000);
      for (let i = 0; i < 3; i++)
        await assert.rejects(submitCode(other.user.id, "123456", { db, fetch: always.fetch, now: step(i) }), (e: Error) => e.message === expiredCodeText("email"));
      await assert.rejects(submitCode(other.user.id, "123456", { db, fetch: always.fetch, now: step(3) }), /kept expiring/);
      const paused = await simplygoStatus(other.user.id, { db, now: step(3) });
      assert.equal(paused.pause?.reason, "otp");
    }),
  ));

test("the code step answers 'session has expired' 14 s after a fresh sign-in: it stops (no more codes emailed), paused as a code problem with the sign-in's trace, never as a refused password", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-code-step-broken");
      const sg = fakeSimplyGo();
      sg.state.codeStepBroken = true;
      await setEnabled(user.id, true, { db, now: NOW });
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      sg.state.calls = [];
      const soon = new Date(NOW.getTime() + 14_000);
      await assert.rejects(submitCode(user.id, "123456", { db, fetch: sg.fetch, now: soon }), /ended the sign-in before its code could be used.*isn't your password.*Sign in again/);
      // Asked once; no new sign-in and no new email: they'd only fail the same way.
      assert.deepEqual(sg.paths(), ["v2/users/login"]);
      const status = await simplygoStatus(user.id, { db, now: soon });
      assert.equal(status.state, "signed_out");
      assert.equal(status.pause?.reason, "otp");
      assert.ok(new Date(status.pause!.until).getTime() - soon.getTime() === PAUSE_MS.otp);
      assert.equal(status.lastError?.said, "Your session has expired, please log in again.");
      // What each sign-in request answered, by shape and names: the login's E412 with its header and cookie names, the email, the code check.
      const shape = status.lastError?.shape ?? "";
      assert.match(shape, /^v2\/users\/login 401 \{code:string,message:string,data:string\} headers\[[^\]]*x-request-id[^\]]*\] cookies\[AWSALB\]/);
      assert.match(shape, / \| v1\/email-otp 200 /);
      assert.match(shape, / \| v2\/users\/login \(code\) 401 \{code:string,message:string,data:null\}/);
      for (const secret of [PASSWORD, "123456", "client-42", "req-secret-1", "cookie-secret-1", EMAIL]) assert.ok(!shape.includes(secret), secret);
      // Signing in again from Settings clears it.
      sg.state.codeStepBroken = false;
      const again = await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: soon });
      assert.equal(again.state, "otp");
      assert.equal(again.pause, null);
    }),
  ));

test("Resend within the code's window emails another code for the same sign-in; after it, signs in afresh; a refusal then is the password's", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-resend");
      const sg = fakeSimplyGo();
      await setEnabled(user.id, true, { db, now: NOW });
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

      // Within the window: v1/email-otp under the same client id, and the code's time starts again (unchanged).
      sg.state.calls = [];
      const resent = await resendCode(user.id, { db, fetch: sg.fetch, now: at(2) });
      assert.deepEqual(sg.paths(), ["v1/email-otp"]);
      assert.equal(sg.state.calls[0].headers["x-client-id"], "client-42");
      assert.equal(resent.otp?.since, NOW.toISOString());
      assert.equal(resent.otp?.until, at(12).toISOString());

      // The sign-in started 11 minutes ago: a fresh sign-in, and its own code under the client id it gives.
      sg.state.clientId = "client-43";
      sg.state.calls = [];
      const fresh = await resendCode(user.id, { db, fetch: sg.fetch, now: at(11) });
      assert.deepEqual(sg.paths(), ["v2/users/login", "v1/email-otp"]);
      assert.equal(sg.state.calls[1].headers["x-client-id"], "client-43");
      assert.equal(fresh.state, "otp");
      assert.equal(fresh.otp?.since, at(11).toISOString());
      assert.equal(fresh.otp?.until, at(21).toISOString());
      assert.equal(fresh.otp?.tries, 0);
      const done = await submitCode(user.id, "123456", deps(db, sg, at(12)));
      assert.equal(done.state, "ok");

      // 22 Dec: a page left open long past the code's time; Resend signs in afresh rather than emailing a code for a dead sign-in.
      const { user: late } = await setup(db, "sg-resend-late");
      const stale = fakeSimplyGo();
      await setEnabled(late.id, true, { db, now: NOW });
      await signIn(late.id, { email: EMAIL, password: PASSWORD }, { db, fetch: stale.fetch, now: NOW });
      stale.state.calls = [];
      const again = await resendCode(late.id, { db, fetch: stale.fetch, now: at(95) });
      assert.deepEqual(stale.paths(), ["v2/users/login", "v1/email-otp"]);
      assert.equal(again.state, "otp");
      assert.equal(again.pause, null);

      // The password changed meanwhile: that refusal at v2/users/login is a real one, paused a week.
      const { user: changed } = await setup(db, "sg-resend-refused");
      const refusing = fakeSimplyGo();
      await setEnabled(changed.id, true, { db, now: NOW });
      await signIn(changed.id, { email: EMAIL, password: PASSWORD }, { db, fetch: refusing.fetch, now: NOW });
      refusing.state.password = "a new password";
      await assert.rejects(resendCode(changed.id, { db, fetch: refusing.fetch, now: at(30) }), /refused the email or password/);
      const refused = await simplygoStatus(changed.id, { db, now: at(30) });
      assert.equal(refused.pause?.reason, "login");
      assert.equal(refused.otp, null);
    }),
  ));

test("a mobile number: the code by SMS, Resend and the fresh sign-in too; kept as +65…, shown masked, never in the trace", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-mobile");
      const sg = fakeSimplyGo();
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      await setEnabled(user.id, true, { db, now: NOW });
      await assert.rejects(signIn(user.id, { email: "6123 4567", password: PASSWORD }, { db, fetch: sg.fetch, now: NOW }), /email or Singapore mobile number/);
      assert.deepEqual(sg.paths(), []);

      const asked = await signIn(user.id, { email: MOBILE, password: PASSWORD }, { db, fetch: sg.fetch, now: NOW });
      assert.deepEqual(sg.paths(), ["v2/users/login", "v1/mobile-otp"]);
      assert.deepEqual([asked.state, asked.signInBy, asked.account, asked.email], ["otp", "mobile", "+65 •••• 4567", null]);
      assert.ok(!JSON.stringify(asked).includes("9123"));
      // Not the active account yet, and the number isn't readable in what's kept meanwhile.
      const waiting = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      assert.equal(waiting.email, null);
      assert.ok(!JSON.stringify(waiting).includes("91234567"));
      await assert.rejects(submitCode(user.id, "x", { db, fetch: sg.fetch, now: NOW }), /sent you by SMS/);

      // Resend within the window, then after it (a fresh sign-in): both by SMS.
      sg.state.calls = [];
      await resendCode(user.id, { db, fetch: sg.fetch, now: at(2) });
      assert.deepEqual(sg.paths(), ["v1/mobile-otp"]);
      sg.state.calls = [];
      await resendCode(user.id, { db, fetch: sg.fetch, now: at(11) });
      assert.deepEqual(sg.paths(), ["v2/users/login", "v1/mobile-otp"]);

      // A dropped sign-in is started again, and says the new code comes by SMS.
      sg.state.gone.add("client-42");
      sg.state.clientId = "client-43";
      await assert.rejects(submitCode(user.id, "123456", { db, fetch: sg.fetch, now: at(15) }), new RegExp(expiredCodeText("mobile")));
      const done = await submitCode(user.id, "123456", deps(db, sg, at(16)));
      assert.equal(done.state, "ok");
      assert.equal((await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } })).email, "+6591234567");

      // Broken at once: the trace has the mobile route, without the number.
      sg.state.knownDevice = false;
      sg.state.codeStepBroken = true;
      await signIn(user.id, { email: MOBILE, password: PASSWORD }, { db, fetch: sg.fetch, now: at(20) });
      await assert.rejects(submitCode(user.id, "123456", { db, fetch: sg.fetch, now: at(21) }), /before its code could be used.*Your earlier sign-in is kept/);
      const status = await simplygoStatus(user.id, { db, now: at(21) });
      assert.deepEqual([status.state, status.pause], ["ok", null]);
      assert.match(status.lastError!.shape!, / \| v1\/mobile-otp 200 .* \| v2\/users\/login \(code\) 401 /);
      assert.ok(!JSON.stringify(status).includes("9123"));

      const wrong = fakeSimplyGo();
      wrong.state.password = "something else";
      await assert.rejects(signIn(user.id, { email: MOBILE, password: PASSWORD }, { db, fetch: wrong.fetch, now: at(22) }), /refused the mobile number or password/);
    }),
  ));

/** Who the active sign-in is, opened as the service does. */
async function activeOf(db: PrismaClient, userId: string) {
  const row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId } });
  return {
    email: row.email,
    password: row.secret ? openCredential(userId, row.secret as any, "simplygo-password") : null,
    token: row.session ? JSON.parse(openCredential(userId, row.session as any, "simplygo-session")).token : null,
  };
}

/** Another SimplyGo account, on a device it doesn't know: its own password, token, client id and card. */
function otherSimplyGo() {
  const sg = fakeSimplyGo();
  Object.assign(sg.state, { password: "another password", token: "tok-other", clientId: "client-99", cards: [{ can: "lta-other", type: "EMV", masked_pan: "4000 XXXX XXXX 7777" }] });
  return sg;
}
const OTHER = { email: MOBILE, password: "another password" };
const FIRST = { email: EMAIL, password: PASSWORD, token: "tok-1" };
const SECOND = { email: "+6591234567", password: "another password", token: "tok-other" };

test("signing in to another account: nothing of the active sign-in changes until the cards are read with the new session, then all of it at once", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-switch");
      const first = fakeSimplyGo();
      await signedIn(db, user.id, first);
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      const row = () => db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
      const before = await row();

      const sg = otherSimplyGo();
      const asked = await signIn(user.id, OTHER, deps(db, sg, at(30)));
      assert.deepEqual([asked.state, asked.account], ["otp", "+65 •••• 4567"]);
      const waiting = await row();
      assert.deepEqual([waiting.email, waiting.secret, waiting.session], [before.email, before.secret, before.session]);
      for (const secret of ["91234567", "another password"]) assert.ok(!JSON.stringify(waiting).includes(secret), secret);
      // While the code is waited for, the old session isn't used either.
      first.state.calls = [];
      assert.deepEqual(await runUser(user.id, deps(db, first, at(31))), { status: "skipped", reason: "otp" });
      assert.equal(first.state.calls.length, 0);

      // At the moment of the card check, the active sign-in is still the old one.
      sg.state.calls = [];
      let during: unknown;
      const watching = (async (url: string | URL, init?: RequestInit) => {
        if (String(url).endsWith("v2/cards")) during = await activeOf(db, user.id);
        return sg.fetch(url, init);
      }) as typeof fetch;
      const done = await submitCode(user.id, "123456", { ...deps(db, sg, at(32)), fetch: watching });
      assert.deepEqual(during, FIRST);
      assert.deepEqual(await activeOf(db, user.id), SECOND);
      assert.equal((await row()).otp, null);
      assert.deepEqual([done.state, done.account, done.lastError], ["ok", "+65 •••• 4567", null]);
      // The list that proved the session is the one used: v2/cards once, with the new token, then the new account's card alone.
      assert.deepEqual(sg.paths(), ["v2/users/login", "v2/cards", "v5/emv/lta-other/transactions"]);
      assert.ok(sg.state.calls.slice(1).every((call) => call.headers["x-auth-token"] === "tok-other" && call.headers["x-client-id"] === "client-99"));
      assert.deepEqual(done.cards.filter((card) => card.present).map((card) => card.last4), ["7777"]);
    }),
  ));

test("a new sign-in that isn't finished, is refused or fails its card check leaves the old one as it was, and its checks carry on", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      const cases: Array<[string, (userId: string, sg: ReturnType<typeof fakeSimplyGo>) => Promise<void>]> = [
        [
          "wrong codes, in words",
          async (userId, sg) => {
            for (const code of ["111111", "222222"]) await assert.rejects(submitCode(userId, code, deps(db, sg, at(31))), /didn't take that code.*newest one and try again/);
            assert.deepEqual(await activeOf(db, userId), FIRST);
            await assert.rejects(submitCode(userId, "333333", deps(db, sg, at(31))), /didn't take 3 codes\. Your earlier sign-in is kept/);
          },
        ],
        [
          "wrong codes, as E412",
          async (userId, sg) => {
            sg.state.wrongCode = { e412: null };
            for (const code of ["111111", "222222", "333333"]) await assert.rejects(submitCode(userId, code, deps(db, sg, at(35))), /didn't take/);
          },
        ],
        [
          "SimplyGo says the sign-in is over",
          async (userId, sg) => {
            sg.state.codeStepBroken = true;
            await assert.rejects(submitCode(userId, "123456", deps(db, sg, at(31))), /ended the sign-in before.*Your earlier sign-in is kept/);
          },
        ],
        [
          "the password refused when signing in afresh",
          async (userId, sg) => {
            sg.state.password = "changed since";
            await assert.rejects(resendCode(userId, deps(db, sg, at(50))), /refused the mobile number or password.*Your earlier sign-in is kept/);
          },
        ],
        ["the card check refused (401)", async (userId, sg) => {
          sg.state.cardsStatus = 401;
          await assert.rejects(submitCode(userId, "123456", deps(db, sg, at(31))), /refused its card list, so it wasn't kept\. Your earlier sign-in is kept/);
        }],
        ["the card check refused (403)", async (userId, sg) => {
          sg.state.cardsStatus = 403;
          await assert.rejects(submitCode(userId, "123456", deps(db, sg, at(31))), (e: SimplyGoServiceError) => e.status === 400 && /refused its card list/.test(e.message));
        }],
        // Nobody opens Settings again: the job itself goes back to the old session once the code's time is up.
        ["abandoned", async () => undefined],
      ];
      for (const [index, [name, fails]] of cases.entries()) {
        const { user } = await setup(db, `sg-keep-${index}`);
        const first = fakeSimplyGo();
        await signedIn(db, user.id, first);
        const before = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        const sg = otherSimplyGo();
        await signIn(user.id, OTHER, deps(db, sg, at(30)));
        sg.state.calls = [];
        await fails(user.id, sg);
        // However it was refused, SimplyGo wasn't asked for another code.
        assert.ok(!sg.paths().some((path) => path.includes("otp")), name);
        assert.ok(!sg.paths().includes("v1/user/refresh_token"), name);

        first.state.calls = [];
        const due = (await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } })).nextRunAt!;
        assert.ok(due.getTime() <= at(3 * 60).getTime(), `${name}: next check at ${due.toISOString()}`);
        await sweepSimplyGo(db, new Date(Math.max(due.getTime(), at(41).getTime())), { fetch: first.fetch, random: () => 0.5 });
        assert.ok(first.state.calls.length > 0, name);
        assert.ok(first.state.calls.every((call) => call.path.startsWith("v5/") && call.headers["x-auth-token"] === "tok-1"), name);
        const after = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        assert.deepEqual([after.email, after.secret, after.session, after.otp, after.pause], [before.email, before.secret, before.session, null, null], name);
        assert.equal(after.lastSuccessAt!.getTime() > before.lastSuccessAt!.getTime(), true, name);
      }
    }),
  ));

test("a wrong code answered with E412: entered again under the client id it gives, no other code sent; a code with a leading zero is sent whole", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-e412");
      const sg = fakeSimplyGo();
      sg.state.code = "012345";
      sg.state.wrongCode = { e412: "client-43" };
      await setEnabled(user.id, true, { db, now: NOW });
      await signIn(user.id, { email: EMAIL, password: PASSWORD }, deps(db, sg));
      const later = new Date(NOW.getTime() + 5 * 60_000);
      sg.state.calls = [];
      await assert.rejects(submitCode(user.id, "12345", deps(db, sg, later)), (e: SimplyGoServiceError) => e.status === 400 && /didn't take that code/.test(e.message));
      const status = await simplygoStatus(user.id, { db, now: later });
      assert.deepEqual([status.state, status.otp?.triesLeft, status.otp?.since], ["otp", 2, NOW.toISOString()]);
      // Not reached: the code isn't counted as tried.
      sg.state.fail = 503;
      await assert.rejects(submitCode(user.id, "012345", deps(db, sg, later)), (e: SimplyGoServiceError) => e.status === 502);
      sg.state.fail = null;
      assert.equal((await simplygoStatus(user.id, { db, now: later })).otp?.triesLeft, 2);
      assert.equal((await submitCode(user.id, "012345", deps(db, sg, later))).state, "ok");
      assert.deepEqual(sg.paths().slice(0, 4), ["v2/users/login", "v2/users/login", "v2/users/login", "v2/cards"]);
      assert.deepEqual(sg.state.calls.slice(0, 3).map((call) => [call.body.pin_code, call.headers["x-client-id"]]), [["12345", "client-42"], ["012345", "client-43"], ["012345", "client-43"]]);
    }),
  ));

test("the card check isn't answered: the sign-in is kept sealed and checked again without another code, by Check now or the job; refused later, it's dropped", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      for (const [name, old] of [["sg-check-first", false], ["sg-check-over", true]] as const) {
        const { user } = await setup(db, name);
        const row = () => db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        const nobody = { email: null, password: null, token: null };
        if (old) await signedIn(db, user.id, fakeSimplyGo());
        else await setEnabled(user.id, true, { db, now: NOW });
        const sg = otherSimplyGo();
        const begin = async (minutes: number) => {
          sg.state.knownDevice = false;
          sg.state.cardsStatus = 503;
          await signIn(user.id, OTHER, deps(db, sg, at(minutes)));
          await assert.rejects(submitCode(user.id, "123456", deps(db, sg, at(minutes))), (e: SimplyGoServiceError) => e.status === 502 && /no new code is needed.*press Check now/.test(e.message));
        };

        await begin(30);
        assert.deepEqual(await activeOf(db, user.id), old ? FIRST : nobody);
        const kept = await row();
        assert.equal(kept.nextRunAt!.getTime(), at(30).getTime() + CHECK_BACKOFF[0]);
        for (const secret of ["tok-other", "another password", "91234567", '"123456"']) assert.ok(!JSON.stringify(kept).includes(secret), secret);
        const status = await simplygoStatus(user.id, { db, now: at(60) });
        assert.deepEqual([status.state, status.signedIn, status.otp, status.account], ["backoff", true, null, "+65 •••• 4567"]);
        assert.match(status.lastError!.shape!, /^v2\/users\/login 401 .* \| v1\/mobile-otp 200 .* \| v2\/users\/login \(code\) 200 .* \| v2\/cards \(check\) 503 /);
        await assert.rejects(submitCode(user.id, "123456", deps(db, sg, at(31))), /isn't waiting for a code/);

        // Paused by the user and back on: still kept. Check now makes the check, and no sign-in.
        await setStopped(user.id, true, { db, now: at(31) });
        assert.equal((await setStopped(user.id, false, { db, now: at(32) })).state, "backoff");
        sg.state.cardsStatus = null;
        sg.state.calls = [];
        const checked = await checkNow(user.id, deps(db, sg, at(33)));
        assert.deepEqual([checked.result.status, checked.status.state], ["ok", "ok"]);
        assert.deepEqual(sg.paths(), ["v2/cards", "v5/emv/lta-other/transactions"]);
        assert.deepEqual(await activeOf(db, user.id), SECOND);
        assert.equal((await row()).otp, null);

        // The same by the job, for a connection signed out before.
        await signOut(user.id, { db });
        await begin(100);
        sg.state.cardsStatus = null;
        sg.state.calls = [];
        assert.equal(await sweepSimplyGo(db, at(105), { fetch: sg.fetch }), 0);
        assert.equal(await sweepSimplyGo(db, at(111), { fetch: sg.fetch }), 1);
        assert.deepEqual(sg.paths(), ["v2/cards", "v5/emv/lta-other/transactions"]);
        assert.deepEqual(await activeOf(db, user.id), SECOND);

        // Refused at the next check: dropped, the one before stays.
        await begin(200);
        sg.state.cardsStatus = 401;
        const refused = await runUser(user.id, deps(db, sg, at(215)));
        assert.deepEqual([refused.status, (refused as any).signIn], ["error", "dropped"]);
        assert.equal((await row()).otp, null);
        assert.deepEqual(await activeOf(db, user.id), SECOND);

        // Signing out forgets a sign-in waiting for its check too.
        await begin(300);
        assert.equal((await signOut(user.id, { db })).state, "signed_out");
        const out = await row();
        assert.deepEqual([out.email, out.secret, out.session, out.otp, out.nextRunAt], [null, null, null, null, null]);
      }
    }),
  ));

test("signed out while the code or the card check is on its way: the sign-in doesn't come back", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      for (const [index, step] of ["v2/users/login", "v2/cards"].entries()) {
        const { user } = await setup(db, `sg-out-meanwhile-${index}`);
        const sg = fakeSimplyGo();
        await setEnabled(user.id, true, { db, now: NOW });
        await signIn(user.id, { email: EMAIL, password: PASSWORD }, deps(db, sg));
        const leaving = (async (url: string | URL, init?: RequestInit) => {
          const answer = await sg.fetch(url, init);
          if (String(url).endsWith(step)) await signOut(user.id, { db });
          return answer;
        }) as typeof fetch;
        await submitCode(user.id, "123456", { ...deps(db, sg), fetch: leaving }).catch((e) => assert.match(e.message, /replaced or cancelled/));
        const row = await db.simplyGoConnection.findUniqueOrThrow({ where: { userId: user.id } });
        assert.deepEqual([row.email, row.secret, row.session, row.otp], [null, null, null, null], step);
      }
    }),
  ));

test("a connection with an account but no session, paused by a failed code step (22 Dec 2026), signs in from Settings; a device SimplyGo knows is checked too", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user } = await setup(db, "sg-paused");
      const sg = fakeSimplyGo();
      await signedIn(db, user.id, sg);
      const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
      const pause = { reason: "otp", message: "SimplyGo turned down the code step.", at: NOW.toISOString(), until: at(3 * 24 * 60).toISOString() };
      await db.simplyGoConnection.update({ where: { userId: user.id }, data: { session: Prisma.DbNull, pause, nextRunAt: at(3 * 24 * 60) } });
      sg.state.knownDevice = false;
      const stuck = await simplygoStatus(user.id, { db, now: at(30) });
      assert.deepEqual([stuck.state, stuck.signedIn], ["paused", false]);

      assert.equal((await signIn(user.id, { email: EMAIL, password: PASSWORD }, deps(db, sg, at(30)))).state, "otp");
      const done = await submitCode(user.id, "123456", deps(db, sg, at(31)));
      assert.deepEqual([done.state, done.signedIn, done.pause], ["ok", true, null]);

      // Known now: no code, and the session still has to pass the card check before it replaces the active one.
      const second = { ...FIRST, token: "tok-2nd" };
      sg.state.token = "tok-2nd";
      sg.state.cardsStatus = 401;
      await assert.rejects(signIn(user.id, { email: EMAIL, password: PASSWORD }, deps(db, sg, at(60))), /refused its card list/);
      assert.deepEqual(await activeOf(db, user.id), FIRST);
      sg.state.cardsStatus = null;
      sg.state.calls = [];
      assert.equal((await signIn(user.id, { email: EMAIL, password: PASSWORD }, deps(db, sg, at(61)))).state, "ok");
      assert.deepEqual(sg.paths().slice(0, 2), ["v2/users/login", "v2/cards"]);
      assert.deepEqual(await activeOf(db, user.id), second);
    }),
  ));

test("the SimplyGo API: read scopes for status, cards and journeys, accounts:write to change it, and no secrets in answers", () =>
  withChatDb(async (db) => {
    const { user, uobCard } = await withDatabase(db, () => setup(db, "sg-api"));
    const sg = fakeSimplyGo();
    await withDatabase(db, async () => {
      const status = await signedIn(db, user.id, sg);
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
      // Pull-to-refresh while stopped: a quiet skip, not an error.
      assert.equal((await fetch(`${base}/refresh`, { method: "POST", headers: reader })).status, 403);
      const refreshed = await fetch(`${base}/refresh`, { method: "POST", headers: writer });
      assert.equal(refreshed.status, 200);
      assert.deepEqual(await refreshed.json(), { result: { status: "skipped", reason: "stopped" } });
      assert.equal((await fetch(`${base}/code`, { method: "POST", headers: writer, body: JSON.stringify({ code: "123456" }) })).status, 409);

      // A code through the API with leading zeros: a string to the end; as a number it's refused, not sent short.
      const real = globalThis.fetch;
      sg.state.knownDevice = false;
      sg.state.code = "012345";
      globalThis.fetch = ((url: string | URL, init?: RequestInit) => (String(url).startsWith(API_URL) ? sg.fetch(url, init) : real(url, init))) as typeof fetch;
      try {
        const post = (path: string, body: unknown) => real(`${base}${path}`, { method: "POST", headers: writer, body: JSON.stringify(body) });
        assert.equal(((await (await post("/sign-in", { email: MOBILE, password: PASSWORD })).json()) as any).state, "otp");
        sg.state.calls = [];
        assert.equal((await post("/code", { code: 12345 })).status, 400);
        assert.equal(sg.state.calls.length, 0);
        const taken = await post("/code", { code: "012345" });
        assert.equal(taken.status, 200);
        assert.equal(((await taken.json()) as any).signInBy, "mobile");
        assert.equal(sg.state.calls[0].body.pin_code, "012345");
      } finally {
        globalThis.fetch = real;
      }
    } finally {
      server.close();
    }
  }));
