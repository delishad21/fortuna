import { test } from "node:test";
import assert from "node:assert/strict";
import { emailBanksText, emailErrorProblem, emailRunText, emailSummary, simplyGoCardsText, simplyGoNeedsSignIn, simplyGoSummary } from "./connections";
import type { EmailReaderStatus } from "./emailReader";
import type { SimplyGoCardRow, SimplyGoStatus } from "./simplygo";

const email = (over: Partial<EmailReaderStatus> = {}): EmailReaderStatus => ({
  connection: { connected: true, address: "me@gmail.com", checkedAt: null },
  paused: false,
  running: false,
  lastCheckAt: "2026-12-15T06:50:00.000Z",
  lastSuccessAt: "2026-12-15T06:50:00.000Z",
  lastError: null,
  lastErrorAt: null,
  lastRun: null,
  mailboxCheck: null,
  waitingForAi: 0,
  templates: [],
  senders: { approved: [], ignored: [] },
  recentAi: [],
  aiLast30Days: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  ...over,
});

const card = (over: Partial<SimplyGoCardRow> = {}): SimplyGoCardRow => ({
  id: "c1",
  kind: "emv",
  label: "Card ••8812",
  maskedPan: null,
  last4: "8812",
  wallet: false,
  present: true,
  excluded: false,
  link: null,
  suggestion: null,
  ...over,
});

const sg = (over: Partial<SimplyGoStatus> = {}): SimplyGoStatus => ({
  state: "ok",
  enabled: true,
  stopped: false,
  signedIn: true,
  email: "me@gmail.com",
  running: false,
  lastCheckAt: "2026-12-15T06:04:00.000Z",
  lastSuccessAt: "2026-12-15T06:04:00.000Z",
  nextCheckAt: "2026-12-15T07:34:00.000Z",
  lastError: null,
  lastRun: null,
  pause: null,
  otp: null,
  cards: [],
  journeys: { last14Days: 0, waitingLegs: 0 },
  busMrt: { prompted: true, internal: true, accounts: [] },
  schedule: "",
  risk: "",
  ...over,
});

test("a working Gmail reads, with no problem, and the next check 5 minutes after the last", () => {
  const summary = emailSummary(email(), new Date("2026-12-15T06:51:00.000Z"));
  assert.equal(summary.tone, "ok");
  assert.equal(summary.label, "Reading");
  assert.equal(summary.problem, null);
  assert.ok(summary.nextCheck?.startsWith("about "));
});

test("Gmail not connected asks to connect", () => {
  const summary = emailSummary(email({ connection: { connected: false, address: null, checkedAt: null } }));
  assert.equal(summary.problem?.action, "connect");
  assert.equal(summary.problem?.button, "Connect Gmail");
});

test("an error written for the AI becomes what to do, with the password button", () => {
  const summary = emailSummary(
    email({
      lastError: "The saved Gmail app password can't be read. Ask the user to connect Gmail again in Settings.",
      lastErrorAt: "2026-12-15T06:50:00.000Z",
      lastSuccessAt: "2026-12-14T06:50:00.000Z",
    }),
  );
  assert.equal(summary.tone, "error");
  assert.equal(summary.problem?.action, "reconnect");
  assert.doesNotMatch(summary.problem!.text, /ask the user/i);
});

test("an old error after a later success isn't shown", () => {
  const summary = emailSummary(
    email({ lastError: "Could not read Gmail.", lastErrorAt: "2026-12-15T05:00:00.000Z", lastSuccessAt: "2026-12-15T06:50:00.000Z" }),
  );
  assert.equal(summary.problem, null);
});

test("other email errors offer Check now, and AI waits point to the AI provider", () => {
  assert.equal(emailErrorProblem("Could not read Gmail. It will be tried again in 5 minutes.").action, "check");
  assert.equal(emailErrorProblem("Could not read Gmail. It will be tried again in 5 minutes.").text, "Could not read Gmail. It will be tried again in 5 minutes.");
  assert.equal(emailErrorProblem("Waiting for the AI: Codex is signed out").action, "open_ai");
});

test("paused Gmail offers Resume; a mailbox mismatch offers another Gmail", () => {
  assert.equal(emailSummary(email({ paused: true })).problem?.action, "resume");
  const mismatch = emailSummary(
    email({ mailboxCheck: { status: "mismatch", detail: "None of your banks mailed it.", address: "me@gmail.com", checkedAt: "" } }),
  );
  assert.equal(mismatch.tone, "warn");
  assert.equal(mismatch.problem?.action, "reconnect");
});

test("the run text names each count", () => {
  assert.equal(emailRunText({ written: 1, existing: 1, skipped: 2 }), "1 written, 1 already in Fortuna, 2 skipped");
  assert.equal(emailRunText(null), "");
});

test("SimplyGo off offers Turn on; stopped offers Resume", () => {
  assert.equal(simplyGoSummary(sg({ enabled: false, state: "off" })).problem?.action, "turn_on");
  assert.equal(simplyGoSummary(sg({ stopped: true, state: "stopped" })).problem?.action, "resume");
});

test("the SimplyGo sign-in form shows only when it's needed", () => {
  assert.equal(simplyGoNeedsSignIn(sg()), false);
  assert.equal(simplyGoNeedsSignIn(sg({ signedIn: false, state: "signed_out", email: null })), true);
  const failed = sg({ state: "paused", pause: { reason: "login", message: "", at: "", until: "2026-12-22T00:00:00.000Z" } });
  assert.equal(simplyGoNeedsSignIn(failed), true);
  assert.equal(simplyGoSummary(failed).problem?.action, "sign_in");
  assert.equal(simplyGoNeedsSignIn(sg({ state: "otp", otp: { since: "", until: "", tries: 0, triesLeft: 3 } })), false);
  assert.equal(simplyGoNeedsSignIn(sg({ enabled: false, state: "off", signedIn: false })), false);
});

test("SimplyGo cards to link are counted and asked for", () => {
  const status = sg({
    cards: [
      card({ id: "a", link: { accountId: "x", accountName: "UOB", cardId: null, cardLabel: null } }),
      card({ id: "b" }),
      card({ id: "c", excluded: true }),
      card({ id: "d", present: false }),
    ],
  });
  assert.equal(simplyGoCardsText(status), "1 linked · 1 to link · 1 not tracked");
  const summary = simplyGoSummary(status);
  assert.equal(summary.tone, "warn");
  assert.equal(summary.problem?.action, "link_cards");
});

test("a SimplyGo pause after errors offers Check now", () => {
  const summary = simplyGoSummary(sg({ state: "paused", pause: { reason: "changed", message: "", at: "", until: "2026-12-18T00:00:00.000Z" } }));
  assert.equal(summary.problem?.action, "check");
});

test("a SimplyGo forced update says it needs a newer app version and will retry", () => {
  const summary = simplyGoSummary(sg({ state: "paused", pause: { reason: "outdated", message: "", at: "", until: "2026-12-19T12:00:00.000Z" } }));
  assert.equal(summary.label, "Waiting to retry");
  assert.match(summary.line, /needs a newer app version/);
  assert.match(summary.problem!.text, /^SimplyGo needs a newer app version\. Fortuna will retry /);
  assert.equal(summary.problem?.action, "check");
});

test("the banks line names banks read and banks whose layout broke", () => {
  const row = (bank: string, status: "active" | "candidate" | "broken" | "retired") =>
    ({ bank, status }) as EmailReaderStatus["templates"][number];
  assert.equal(
    emailBanksText([row("DBS", "active"), row("DBS", "active"), row("Citi", "candidate"), row("PayLah", "broken"), row("OCBC", "retired")]),
    "DBS, Citi · PayLah needs a look",
  );
  assert.equal(emailBanksText([]), null);
});
