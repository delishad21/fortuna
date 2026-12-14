process.env.CHAT_ENCRYPTION_KEY_V1 ??= Buffer.alloc(32, 9).toString("base64");
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { sealCredential } from "../chat/credentials";
import { fakeImap, type FakeMessage } from "../chat/mail/fake-imap";
import { TransactionReview } from "../transactions/transaction-review.service";
import { loadFixture } from "./fixtures";
import { AiUnavailable, parseReading, type ExtractRequest, type ExtractResponse } from "./extract-ai";
import {
  ensureSeeded,
  externalIdFor,
  loadContext,
  processMail,
  refreshTrust,
  PROMOTE_AFTER,
  TRUST_AFTER,
  type IncomingMail,
} from "./ingest.service";
import { pollUser } from "./poller";
import { rollbackTemplate, emailStatus, newestEntries } from "./status.service";

// The reader against a disposable database: seeded layouts, Hermes's entries, learning, discovery and the poller.

const usage = { provider: "openrouter" as const, model: "test-model", inputTokens: 900, outputTokens: 200, costUsd: 0.0012, ms: 40 };

/** A stand-in for the chat worker: answers with the reading the test gives, and counts the calls. */
function fakeAi(answer: (input: ExtractRequest) => unknown) {
  const calls: ExtractRequest[] = [];
  const extract = async (_userId: string, input: ExtractRequest): Promise<ExtractResponse> => {
    calls.push(input);
    const reply = answer(input);
    if (reply instanceof Error) throw reply;
    return { reading: parseReading(JSON.stringify(reply)), usage };
  };
  return { extract, calls };
}

async function setup(db: PrismaClient, name: string) {
  const user = await db.user.create({ data: { username: name } });
  await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
  const dbs = await db.financialAccount.create({ data: { userId: user.id, name: "DBS Multiplier", type: "savings" } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountId: dbs.id, accountIdentifier: "120-12-3307" } });
  const dbsCard = await db.card.create({ data: { userId: user.id, accountId: dbs.id, last4: "6640" } });
  const uob = await db.financialAccount.create({ data: { userId: user.id, name: "UOB Credit Card", type: "credit_card" } });
  const uobCard = await db.card.create({ data: { userId: user.id, accountId: uob.id, last4: "8812" } });
  await db.transactionSource.createMany({
    data: [
      { userId: user.id, accountId: dbs.id, kind: "email", senders: ["ibanking.alert@dbs.com"], channel: "main", enabled: true, identifiers: ["ending 3307"] },
      { userId: user.id, accountId: uob.id, cardId: uobCard.id, kind: "email", senders: ["unialerts@uobgroup.com"], channel: "main", enabled: true, identifiers: ["ending 8812"] },
    ],
  });
  return { user, dbs, dbsCard, uob, uobCard };
}

const asMail = (rel: string): IncomingMail => {
  const fixture = loadFixture(rel);
  return { gmailId: fixture.gmailId, uid: null, messageId: fixture.messageId, sender: fixture.sender, subject: fixture.subject, receivedAt: fixture.receivedAt, text: fixture.text };
};

const mail = (gmailId: string, sender: string, text: string, at = "2026-12-10T12:00:00+08:00", subject = "Alert"): IncomingMail => ({
  gmailId,
  uid: null,
  messageId: `${gmailId}@bank.example`,
  sender,
  subject,
  receivedAt: new Date(at),
  text,
});

const run = (db: PrismaClient, work: () => Promise<void>) => withDatabase(db, work);

test("seeded layouts write entries with no AI, through the assistant path and the sender's source", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user, dbs } = await setup(db, "email-seeded");
      await ensureSeeded(user.id);
      await ensureSeeded(user.id);
      assert.ok((await db.emailTemplate.count({ where: { userId: user.id, origin: "seed", status: "active", trusted: true } })) > 20);
      const ai = fakeAi(() => {
        throw new Error("no AI for a known layout");
      });
      const context = await loadContext(user.id);
      const paynow = asMail("dbs/paynow-out-1.txt");
      assert.equal(await processMail(context, paynow, ai.extract), "written");
      assert.equal(await processMail(context, paynow, ai.extract), "seen");
      assert.equal(ai.calls.length, 0);
      const entry = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: externalIdFor(paynow.gmailId) } });
      assert.equal(entry.externalId, "email:19f578dec118d54f@gmail-id");
      assert.equal(entry.entrySource, "assistant");
      assert.equal(entry.reviewStatus, "to_review");
      assert.equal(Number(entry.amountOut), 42.5);
      assert.equal(entry.accountId, dbs.id);
      const metadata = entry.metadata as any;
      assert.equal(metadata.time, "11:57");
      assert.equal(metadata.assistant.extractedBy, "template");
      assert.equal(metadata.merchant, "TAN AH KOW");
      // A seed is trusted: no extraction check question.
      assert.deepEqual((entry.questions as any[]).filter((q) => q.prompt.includes("amount, date and merchant")), []);
      const report = await db.transactionSourceReport.findFirstOrThrow({ where: { userId: user.id, transactionId: entry.id } });
      assert.ok(report.sourceId);

      // UOB's declines and BUS/MRT charges are skipped (the BUS/MRT facts are kept, not the body).
      assert.equal(await processMail(context, asMail("uob/card-transit-bus-mrt-1.txt"), ai.extract), "skipped");
      const transit = await db.emailMessage.findFirstOrThrow({ where: { userId: user.id, status: "skipped" } });
      assert.equal((transit.facts as any).coversDay, "2026-11-24");
      assert.equal(await processMail(context, mail("d1", "unialerts@uobgroup.com", "A transaction of SGD 120.00 made with your UOB Card ending 8812 on 13/12/26 at SAMPLE SHOP was declined."), ai.extract), "skipped");

      // Marketing from an unknown sender never reaches the AI.
      assert.equal(await processMail(context, mail("m1", "deals@shop.example", "Save up to S$50.00 on dining this festive season! Unsubscribe"), ai.extract), "filtered");
      assert.equal(await db.emailMessage.count({ where: { userId: user.id, gmailId: "m1" } }), 0);

      const entries = await newestEntries(user.id, { limit: 5 });
      assert.equal(entries.length, 1);
      assert.equal(entries[0].transaction.externalId, entry.externalId);
    }),
  ));

test("an email Hermes already wrote is left alone", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user, uob } = await setup(db, "email-hermes");
      await ensureSeeded(user.id);
      const purchase = asMail("uob/card-purchase-1.txt");
      const hermes = await db.transaction.create({
        data: {
          userId: user.id,
          externalId: externalIdFor(purchase.gmailId),
          entrySource: "assistant",
          reviewStatus: "reviewed",
          reviewedAt: new Date(),
          date: new Date("2026-11-07T00:00:00Z"),
          description: "SAMPLE MART",
          label: "Groceries run",
          amountOut: 64,
          accountId: uob.id,
          metadata: { assistant: { extractedBy: "parser" } },
        },
      });
      const ai = fakeAi(() => new Error("not called"));
      const context = await loadContext(user.id);
      assert.equal(await processMail(context, purchase, ai.extract), "existing");
      const after = await db.transaction.findUniqueOrThrow({ where: { id: hermes.id } });
      assert.equal(after.reviewStatus, "reviewed");
      assert.equal(after.label, "Groceries run");
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 1);
      const message = await db.emailMessage.findFirstOrThrow({ where: { userId: user.id } });
      assert.deepEqual([message.status, message.transactionId], ["existing", hermes.id]);
    }),
  ));

const NEWBANK = "alerts@newbank.example";
const newbankText = (amount: string, merchant: string) =>
  `Hi, you spent SGD ${amount} at ${merchant} with your NewBank card ending 1111 on 09 Dec 2026 at 13:45. Thanks for banking with NewBank.`;
const newbankTemplate = {
  bank: "NewBank",
  kind: "card_purchase",
  match: { all: ["you spent .+ with your NewBank card"] },
  pattern: "you spent (?<money>SGD [\\d,.]+) at (?<merchant>.+?) with your NewBank card ending (?<last4>\\d{4}) on (?<datetime>.+?\\d{2}:\\d{2})",
  direction: "out",
};
const newbankReading = (input: ExtractRequest) => {
  const match = /SGD ([\d.]+) at (.+?) with/.exec(input.text)!;
  return {
    isTransaction: true,
    reason: "A card purchase alert",
    transaction: { bank: "NewBank", kind: "card_purchase", date: "2026-12-09", time: "13:45", amount: Number(match[1]), currency: "SGD", direction: "out", merchant: match[2], description: match[2], last4: "1111" },
    template: newbankTemplate,
  };
};

test("a new sender: the AI reads it, a template is learned after agreeing readings, and discovery asks first", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user, uob } = await setup(db, "email-learn");
      await ensureSeeded(user.id);
      const ai = fakeAi(newbankReading);
      let context = await loadContext(user.id);
      const first = mail("n1", NEWBANK, newbankText("12.30", "SAMPLE CAFE"));
      assert.equal(await processMail(context, first, ai.extract), "written");
      assert.equal(ai.calls.length, 1);
      // The email went to the AI as data, with no instruction of ours mixed into it.
      assert.equal(ai.calls[0].sender, NEWBANK);
      const candidate = await db.emailTemplate.findFirstOrThrow({ where: { userId: user.id, origin: "ai" } });
      assert.deepEqual([candidate.status, candidate.samples], ["candidate", 1]);

      const entry = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: externalIdFor("n1") } });
      assert.equal(entry.accountId, null);
      assert.ok(entry.reviewReasons.includes("unknown_account"));
      const questions = entry.questions as any[];
      const discovery = questions.find((q) => q.source === "unknown_account");
      assert.equal(discovery.prompt, `New: NewBank card ending 1111 from ${NEWBANK}. Add it?`);
      assert.ok(discovery.options.some((o: any) => o.id === `ignore_sender:${NEWBANK}`));
      assert.ok(discovery.options.some((o: any) => o.id === "new_account:credit_card"));
      assert.ok(questions.some((q) => q.prompt.includes("AI read this")));
      const message = await db.emailMessage.findFirstOrThrow({ where: { userId: user.id, gmailId: "n1" } });
      assert.equal(message.aiProvider, "openrouter");
      assert.equal(Number(message.aiCostUsd), 0.0012);
      assert.equal(message.aiInputTokens, 900);

      // Agreeing readings promote the candidate; after that the layout is read in code.
      for (let i = 2; i <= PROMOTE_AFTER; i++) {
        context = await loadContext(user.id);
        assert.equal(await processMail(context, mail(`n${i}`, NEWBANK, newbankText(`${i}.50`, `SHOP ${i}`)), ai.extract), "written");
      }
      assert.equal(ai.calls.length, PROMOTE_AFTER);
      const active = await db.emailTemplate.findUniqueOrThrow({ where: { id: candidate.id } });
      assert.deepEqual([active.status, active.samples, active.trusted], ["active", PROMOTE_AFTER, false]);
      context = await loadContext(user.id);
      assert.equal(await processMail(context, mail("n9", NEWBANK, newbankText("8.00", "BAKERY")), ai.extract), "written");
      assert.equal(ai.calls.length, PROMOTE_AFTER);
      const coded = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: externalIdFor("n9") } });
      assert.equal((coded.metadata as any).assistant.emailTemplateId, candidate.id);
      // Not trusted yet: its entries carry the extraction check.
      assert.ok((coded.questions as any[]).some((q) => q.prompt.includes("template it learned recently")));

      // Add the card as a new account: every entry with the question moves there, and the sender becomes its source.
      const answered = await TransactionReview.answer(
        user.id,
        { transactionId: entry.id, questionId: discovery.id, option: "new_account:credit_card" } as any,
        { actorType: "user" },
      );
      const placed = (answered.applied as any).account;
      assert.ok(placed.created && placed.sourceId);
      const source = await db.transactionSource.findUniqueOrThrow({ where: { id: placed.sourceId } });
      assert.deepEqual(source.senders, [NEWBANK]);
      assert.equal(await db.transaction.count({ where: { userId: user.id, accountId: placed.accountId } }), PROMOTE_AFTER + 1);
      assert.notEqual(placed.accountId, uob.id);

      // Ten reviewed entries without a correction make the template trusted.
      for (let i = 0; i < TRUST_AFTER; i++) {
        context = await loadContext(user.id);
        await processMail(context, mail(`t${i}`, NEWBANK, newbankText(`${i + 1}.25`, `STALL ${i}`), `2026-12-10T13:${String(i).padStart(2, "0")}:00+08:00`), ai.extract);
      }
      await db.transaction.updateMany({ where: { userId: user.id, externalId: { startsWith: "email:t" } }, data: { reviewStatus: "reviewed", reviewedAt: new Date() } });
      await refreshTrust(user.id);
      assert.equal((await db.emailTemplate.findUniqueOrThrow({ where: { id: candidate.id } })).trusted, true);
      context = await loadContext(user.id);
      await processMail(context, mail("t99", NEWBANK, newbankText("3.00", "KIOSK"), "2026-12-10T14:00:00+08:00"), ai.extract);
      const trusted = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: externalIdFor("t99") } });
      assert.ok(!(trusted.questions as any[]).some((q) => q.prompt.includes("amount, date and merchant")));
      // A correction takes the trust away again.
      await db.transaction.update({ where: { id: trusted.id }, data: { amountOut: 30, reviewStatus: "reviewed", reviewedAt: new Date() } });
      await refreshTrust(user.id);
      assert.equal((await db.emailTemplate.findUniqueOrThrow({ where: { id: candidate.id } })).trusted, false);
    }),
  ));

test("ignoring a new sender deletes its waiting entries and drops its mail from then on", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user } = await setup(db, "email-ignore");
      await ensureSeeded(user.id);
      const ai = fakeAi(newbankReading);
      let context = await loadContext(user.id);
      await processMail(context, mail("i1", NEWBANK, newbankText("12.30", "SAMPLE CAFE")), ai.extract);
      const entry = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: externalIdFor("i1") } });
      const asked = (entry.questions as any[]).find((q) => q.source === "unknown_account");
      await TransactionReview.answer(user.id, { transactionId: entry.id, questionId: asked.id, option: `ignore_sender:${NEWBANK}` } as any, { actorType: "user" });
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 0);
      assert.deepEqual((await db.emailIngestState.findUniqueOrThrow({ where: { userId: user.id } })).ignoredSenders, [NEWBANK]);
      context = await loadContext(user.id);
      assert.equal(await processMail(context, mail("i2", NEWBANK, newbankText("5.00", "OTHER")), ai.extract), "ignored");
      assert.equal(ai.calls.length, 1);
    }),
  ));

test("a template that stops matching falls back to the AI, is relearned, and can be rolled back", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user } = await setup(db, "email-broken");
      await ensureSeeded(user.id);
      // UOB rewords its purchase alert: the seed no longer fits.
      const reworded = (amount: string, merchant: string) =>
        `Your UOB Card ending 8812 was charged SGD ${amount} at ${merchant} on 09/12/26. Not you? Call 24/7 Fraud Hotline now`;
      const template = {
        bank: "UOB",
        kind: "card_purchase",
        match: { all: ["Your UOB Card ending \\d{4} was charged"] },
        pattern: "Your UOB Card ending (?<last4>\\d{4}) was charged (?<money>SGD [\\d,.]+) at (?<merchant>.+?) on (?<date>\\d{2}/\\d{2}/\\d{2})",
        direction: "out",
      };
      const ai = fakeAi((input) => {
        const match = /SGD ([\d.]+) at (.+?) on/.exec(input.text)!;
        return {
          isTransaction: true,
          reason: "UOB card alert",
          transaction: { bank: "UOB", kind: "card_purchase", date: "2026-12-09", time: null, amount: Number(match[1]), currency: "SGD", direction: "out", merchant: match[2], last4: "8812" },
          template,
        };
      });
      const seed = await db.emailTemplate.findFirstOrThrow({ where: { userId: user.id, key: "uob_card_purchase" } });
      for (let i = 1; i <= PROMOTE_AFTER; i++) {
        const context = await loadContext(user.id);
        assert.equal(await processMail(context, mail(`u${i}`, "unialerts@uobgroup.com", reworded(`${i}.10`, `SHOP ${i}`), "2026-12-09T13:00:00+08:00"), ai.extract), "written");
        if (i === 1) assert.equal((await db.emailTemplate.findUniqueOrThrow({ where: { id: seed.id } })).status, "broken");
      }
      const learned = await db.emailTemplate.findFirstOrThrow({ where: { userId: user.id, origin: "ai", kind: "card_purchase" } });
      assert.deepEqual([learned.status, learned.replacesId], ["active", seed.id]);
      assert.equal((await db.emailTemplate.findUniqueOrThrow({ where: { id: seed.id } })).status, "retired");
      // The UOB card is known and UOB is a source: no discovery question.
      const entry = await db.transaction.findFirstOrThrow({ where: { userId: user.id, externalId: externalIdFor("u1") } });
      assert.ok(!entry.reviewReasons.includes("unknown_account"));

      // Rolling back puts the seed back and retires the learned one.
      await rollbackTemplate(user.id, seed.id);
      assert.equal((await db.emailTemplate.findUniqueOrThrow({ where: { id: seed.id } })).status, "active");
      assert.equal((await db.emailTemplate.findUniqueOrThrow({ where: { id: learned.id } })).status, "retired");

      const status = await emailStatus(user.id);
      assert.ok(status.templates.some((item) => item.id === seed.id && item.status === "active"));
      assert.equal(status.aiLast30Days.calls, PROMOTE_AFTER);
      assert.ok(Math.abs(status.aiLast30Days.costUsd - 0.0012 * PROMOTE_AFTER) < 1e-9);
    }),
  ));

function fixtureMessage(rel: string, uid: number, extra: Partial<FakeMessage> = {}): FakeMessage {
  const fixture = loadFixture(rel);
  return {
    uid,
    from: fixture.sender,
    date: fixture.receivedAt.toISOString(),
    messageId: fixture.messageId ?? `${uid}@x`,
    html: fixture.html ?? "",
    ...(fixture.plain != null ? { plain: fixture.plain } : {}),
    gmailId: fixture.gmailId,
    subject: fixture.subject,
    ...extra,
  };
}

test("the poller reads from its checkpoint, read-only, and waits for the AI when it's down", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user } = await setup(db, "email-poll");
      await db.mailConnection.create({
        data: { userId: user.id, address: "me@gmail.com", secret: sealCredential(user.id, "abcdefghijklmnop", "gmail-imap") as any },
      });
      const now = new Date("2026-12-10T12:00:00+08:00");
      const recent = (rel: string, uid: number, minutesAgo: number, extra: Partial<FakeMessage> = {}) =>
        fixtureMessage(rel, uid, { date: new Date(now.getTime() - minutesAgo * 60000).toISOString(), ...extra });
      const messages: FakeMessage[] = [
        // Older than the first run's window: not read.
        fixtureMessage("dbs/paynow-in-1.txt", 1, { date: "2026-11-01T00:00:00Z" }),
        recent("dbs/paynow-out-1.txt", 2, 120),
        recent("uob/card-purchase-1.txt", 3, 60),
        { uid: 4, from: "deals@shop.example", date: new Date(now.getTime() - 30 * 60000).toISOString(), messageId: "p@x", html: "<p>Save S$50.00 today</p>", gmailId: "19aa", subject: "Sale", category: "promotions" },
      ];
      const imap = fakeImap(messages, { uidValidity: 7 });
      let aiUp = false;
      const ai = fakeAi((input) => (aiUp ? newbankReading(input) : new AiUnavailable("No AI connection")));

      const first = await pollUser(user.id, { db, factory: imap.factory, extract: ai.extract, now });
      assert.equal(first.status, "ok");
      assert.equal((first as any).counts.written, 2);
      assert.equal((first as any).counts.filtered, 1);
      let state = await db.emailIngestState.findUniqueOrThrow({ where: { userId: user.id } });
      assert.deepEqual([state.uidValidity, state.lastUid, state.leaseUntil], ["7", 4, null]);
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 2);
      // Read-only: only EXAMINE, and no IMAP command that could change anything exists on the client.
      assert.ok(imap.calls.filter((call) => call.op === "mailboxOpen").every((call) => (call.args[1] as any).readOnly === true));
      assert.deepEqual(new Set(imap.calls.map((call) => call.op)), new Set(["connect", "list", "mailboxOpen", "search", "fetchOne", "download", "logout"]));

      // The next run reads only what came after the checkpoint.
      messages.push({ uid: 5, from: NEWBANK, date: now.toISOString(), messageId: "n@x", html: `<p>${newbankText("12.30", "SAMPLE CAFE")}</p>`, gmailId: "19bb", subject: "Card alert" });
      const fetchesBefore = imap.calls.filter((call) => call.op === "fetchOne").length;
      const second = await pollUser(user.id, { db, factory: imap.factory, extract: ai.extract, now: new Date(now.getTime() + 300000) });
      assert.equal((second as any).counts.read, 1);
      assert.equal((second as any).counts.waiting_ai, 1);
      assert.equal(imap.calls.filter((call) => call.op === "fetchOne").length - fetchesBefore, 1);
      state = await db.emailIngestState.findUniqueOrThrow({ where: { userId: user.id } });
      assert.equal(state.lastUid, 5);
      assert.match(state.lastError ?? "", /Waiting for the AI/);

      // The AI is back: the waiting email is read on the next run, with nothing new to read.
      aiUp = true;
      const third = await pollUser(user.id, { db, factory: imap.factory, extract: ai.extract, now: new Date(now.getTime() + 600000) });
      assert.deepEqual([(third as any).counts.read, (third as any).counts.retried, (third as any).counts.written], [0, 1, 1]);
      assert.equal(await db.transaction.count({ where: { userId: user.id } }), 3);
      assert.equal((await db.emailIngestState.findUniqueOrThrow({ where: { userId: user.id } })).lastError, null);

      // Paused: nothing is read.
      await db.emailIngestState.update({ where: { userId: user.id }, data: { paused: true } });
      assert.deepEqual(await pollUser(user.id, { db, factory: imap.factory, extract: ai.extract }), { status: "paused" });
    }),
  ));

test("the mailbox check finds Hermes's emails, or reports a mailbox without bank alerts", () =>
  withChatDb((db) =>
    run(db, async () => {
      const { user } = await setup(db, "email-mailbox");
      await db.mailConnection.create({
        data: { userId: user.id, address: "other@gmail.com", secret: sealCredential(user.id, "abcdefghijklmnop", "gmail-imap") as any },
      });
      const now = new Date("2026-12-10T12:00:00+08:00");
      const empty = fakeImap([], { uidValidity: 1 });
      await pollUser(user.id, { db, factory: empty.factory, extract: fakeAi(() => null).extract, now });
      let check = (await db.emailIngestState.findUniqueOrThrow({ where: { userId: user.id } })).mailboxCheck as any;
      assert.equal(check.status, "mismatch");
      assert.match(check.detail, /other@gmail.com/);

      await db.transaction.create({
        data: { userId: user.id, externalId: "email:19f578dec118d54f@gmail-id", entrySource: "assistant", date: now, description: "x", amountOut: 1 },
      });
      await db.emailIngestState.update({ where: { userId: user.id }, data: { mailboxCheck: null as any } });
      const withHermes = fakeImap([fixtureMessage("dbs/paynow-out-1.txt", 1, { date: "2026-10-01T00:00:00Z" })], { uidValidity: 1 });
      await pollUser(user.id, { db, factory: withHermes.factory, extract: fakeAi(() => null).extract, now });
      check = (await db.emailIngestState.findUniqueOrThrow({ where: { userId: user.id } })).mailboxCheck as any;
      assert.equal(check.status, "ok");
      assert.ok(withHermes.calls.some((call) => call.op === "search" && (call.args[0] as any).emailId === BigInt("0x19f578dec118d54f").toString()));
    }),
  ));

test("the email API: read scopes, newest entries with skipped charges, and pause", () =>
  withChatDb(async (db) => {
    const express = (await import("express")).default;
    const { once } = await import("node:events");
    const { hashApiTokenSecret } = await import("../auth/api-token");
    const { emailIngestRouter } = await import("./email-ingest.controller");
    const { user } = await withDatabase(db, () => setup(db, "email-api"));
    const token = async (id: string, scopes: string[]) => {
      await db.apiToken.create({ data: { id, userId: user.id, name: id, secretHash: hashApiTokenSecret(`${id}-secret`), scopes } });
      return { Authorization: `Bearer pfa_${id}.${id}-secret`, "Content-Type": "application/json" };
    };
    const reader = await token("emlread1", ["transactions:review"]);
    const other = await token("emlothr1", ["analytics:read"]);
    const app = express();
    app.use(express.json());
    app.use((_request, _response, next) => void withDatabase(db, async () => next()));
    app.use("/api/agent/email", emailIngestRouter);
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/agent/email`;
    try {
      await withDatabase(db, async () => {
        await ensureSeeded(user.id);
        const context = await loadContext(user.id);
        await processMail(context, asMail("uob/card-purchase-1.txt"), fakeAi(() => null).extract);
        await processMail(context, asMail("uob/card-transit-bus-mrt-1.txt"), fakeAi(() => null).extract);
      });
      assert.equal((await fetch(`${base}/status`)).status, 401);
      assert.equal((await fetch(`${base}/status`, { headers: other })).status, 403);
      const status = (await (await fetch(`${base}/status`, { headers: reader })).json()) as any;
      assert.equal(status.connection.connected, false);
      assert.ok(status.templates.length > 20);
      const body = (await (await fetch(`${base}/entries?limit=5`, { headers: reader })).json()) as any;
      assert.equal(body.entries.length, 1);
      assert.equal(body.entries[0].transaction.externalId, "email:190a0d454be5fb08@gmail-id");
      assert.equal(body.skippedCharges[0].facts.coversDay, "2026-11-24");
      const later = (await (await fetch(`${base}/entries?since=${encodeURIComponent("2026-12-01T00:00:00Z")}`, { headers: reader })).json()) as any;
      assert.equal(later.entries.length, 0);
      // Changing the reader takes accounts:write.
      assert.equal((await fetch(`${base}/pause`, { method: "POST", body: JSON.stringify({ paused: true }), headers: reader })).status, 403);
    } finally {
      server.close();
    }
  }));
