import { randomInt } from "node:crypto";
import { Prisma, type PrismaClient, type SimplyGoConnection } from "@prisma/client";
import { z } from "zod";
import prisma from "../../lib/prisma";
import { openCredential, sealCredential, type EncryptedSecret } from "../chat/credentials";
import { maskMobile, normaliseMobile, signInByOf, type SignInBy } from "./account";
import { dayOf } from "./journeys";
import {
  apiSettings,
  FORCED_UPDATE,
  last4Of,
  SimplyGoApi,
  SimplyGoError,
  type CardInfo,
  type Fetch,
  type HistoryLeg,
  type HistoryTopUp,
  type Session,
} from "./protocol";
import {
  CARDS_TTL,
  DAY,
  daysOf,
  ERROR_BACKOFF,
  KEEP_DAYS,
  MANUAL_MS,
  MAX_CARDS,
  MAX_CODES,
  MAX_ERRORS,
  MAX_PAGES,
  MAX_REQUESTS,
  MAX_RESTARTS,
  nextSlot,
  OTP_MINUTES,
  PAUSE_MS,
  REFRESH_MS,
  type PauseReason,
} from "./schedule";
import { writeJourneys, type WriteCounts } from "./writer";
import type { PassCall } from "./instruction-pass";
import { BUS_MRT_REASON_PREFIX, syncBusMrtRules } from "./bus-mrt";
import { syncJourneyRule } from "./journey-rule";
import { ANY_REVIEW } from "../../lib/ledger-scope";

/**
 * The SimplyGo add-on, per user (DESIGN: plan-ea6370, fortu-ef11): Fortuna
 * signs in to the user's SimplyGo account, reads the last 2 days of each
 * card's journey history every 1–2 hours from 06:00 to 23:59 (schedule.ts),
 * keeps the legs, and writes one entry per journey (writer.ts).
 *
 * Off until the user switches it on. The password and the session are sealed
 * per user (chat/credentials.ts, as Gmail's app password is) and never
 * returned or logged; a one-time code is never stored. Failures stop it: a
 * refused sign-in pauses it a week (retrying could lock the account), a code
 * not given in time or an answer Fortuna can't read pause it 3 days (a code
 * whose sign-in SimplyGo has dropped isn't a failure: it signs in afresh and a
 * new code is sent), SimplyGo
 * wanting a newer app version than the App Store gives pauses it 3 hours,
 * network errors back off 2, 4, 8 h and the third in a row pauses it 2 days.
 * The kill switch stops every request at once. SIMPLYGO=off stops it for
 * everyone.
 */

/** classify: the instruction pass's model call (instruction-pass.ts); tests pass their own. */
export type Deps = { db?: PrismaClient; fetch?: Fetch; now?: Date; random?: () => number; classify?: PassCall };

export class SimplyGoServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const LEASE_MS = 10 * 60 * 1000;
const MINUTE = 60_000;

/**
 * A code waited for: since the sign-in that asked for it, until when it's
 * taken, the codes tried, when one was last sent and the client id it's
 * checked under; restarts: fresh sign-ins after SimplyGo dropped the pending
 * one; stale: SimplyGo is known to have dropped it (Resend signs in afresh);
 * trace: what the sign-in's requests answered (SimplyGoApi.trace: names and
 * shapes, no values), kept with a failure of the code step.
 */
type Otp = { since: string; until: string; tries: number; sent: string; clientId: string; restarts?: number; stale?: boolean; trace?: string };
type Pause = { reason: PauseReason; message: string; at: string; until: string };
type LastError = { at: string; message: string; said?: string; shape?: string };

const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {};
const otpOf = (c: SimplyGoConnection) => (c.otp ? (record(c.otp) as Otp) : null);
const pauseOf = (c: SimplyGoConnection) => (c.pause ? (record(c.pause) as Pause) : null);

export const globallyOff = () => process.env.SIMPLYGO === "off";

/** The user's add-on row, made (switched off) on first use. */
export async function connectionOf(userId: string, db: PrismaClient = prisma) {
  return db.simplyGoConnection.upsert({
    where: { userId },
    create: { userId, deviceId: String(randomInt(10 ** 9, 10 ** 10)) },
    update: {},
  });
}

function credentials(c: SimplyGoConnection) {
  if (!c.email || !c.secret) return null;
  try {
    return { account: c.email, password: openCredential(c.userId, c.secret as unknown as EncryptedSecret, "simplygo-password") };
  } catch {
    return null;
  }
}

function sessionOf(c: SimplyGoConnection): Session | null {
  if (!c.session) return null;
  try {
    const value = JSON.parse(openCredential(c.userId, c.session as unknown as EncryptedSecret, "simplygo-session")) as Partial<Session>;
    return typeof value.token === "string" && value.token && typeof value.clientId === "string" && value.clientId
      ? { token: value.token, refresh: typeof value.refresh === "string" ? value.refresh : "", clientId: value.clientId }
      : null;
  } catch {
    return null;
  }
}

const sealSession = (userId: string, session: Session | null) =>
  session ? (sealCredential(userId, JSON.stringify(session), "simplygo-session") as unknown as Prisma.InputJsonValue) : Prisma.DbNull;

function apiFor(c: SimplyGoConnection, deps: Deps) {
  const creds = credentials(c);
  if (!creds) return null;
  return new SimplyGoApi({ ...creds, ...apiSettings() }, deps.fetch ?? fetch);
}

const pauseHolds = (c: SimplyGoConnection, now: Date) => {
  const pause = pauseOf(c);
  return Boolean(pause && now.getTime() < Date.parse(pause.until));
};

/** When the next run is due: a slot, not before a backoff or the end of a pause; null when nothing will run. */
export function dueAt(c: SimplyGoConnection, now: Date, random: () => number = Math.random): Date | null {
  if (globallyOff() || !c.enabled || c.stopped || !c.email || otpOf(c)) return null;
  const after = Math.max(now.getTime(), c.notBefore?.getTime() ?? 0, pauseHolds(c, now) ? Date.parse(pauseOf(c)!.until) : 0);
  return new Date(nextSlot(after, random));
}

// ── The status ────────────────────────────────────────────────────────────

export type SimplyGoState = "off" | "disabled" | "stopped" | "signed_out" | "otp" | "paused" | "backoff" | "ok";

export const RISK_TEXT =
  "Fortuna signs in to SimplyGo as the app does and reads your journey history about every 1–2 hours. Scripted access is very likely against SimplyGo's terms of use: the account could be flagged, rate-limited or locked, which could also affect the app. Fortuna reads gently, stops at the first real failure, and the kill switch stops it at once.";

const running = new Map<string, Promise<RunResult>>();

/** What Settings › SimplyGo, twee and Hermes show. Never a password, token, code or client id. */
export async function simplygoStatus(userId: string, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  let c = await connectionOf(userId, db);
  c = await expireOtp(db, c, now);
  const otp = otpOf(c);
  const pause = pauseOf(c);
  const by = c.email ? signInByOf(c.email) : null;
  const state: SimplyGoState = globallyOff()
    ? "disabled"
    : !c.enabled
      ? "off"
      : c.stopped
        ? "stopped"
        : !c.email || !c.secret
          ? "signed_out"
          : otp
            ? "otp"
            : pause && pauseHolds(c, now)
              ? "paused"
              : c.notBefore && c.notBefore > now
                ? "backoff"
                : "ok";
  const [cards, recent] = await Promise.all([
    simplygoCards(userId, db),
    db.transaction.count({
      where: {
        userId,
        ...ANY_REVIEW,
        OR: [{ externalId: { startsWith: "simplygo:history:" } }, { externalId: { startsWith: "notif:sg.com.transitlink:" } }],
        date: { gte: new Date(`${dayOf(now.getTime() - 13 * DAY)}T00:00:00.000Z`) },
      },
    }),
  ]);
  const unlinkedRefs = cards.filter((card) => !card.excluded && !card.link).map((card) => card.ref);
  const waitingLegs = unlinkedRefs.length
    ? await db.simplyGoLeg.count({ where: { userId, kind: "leg", cardRef: { in: unlinkedRefs } } })
    : 0;
  const lastError = c.lastError ? (record(c.lastError) as LastError) : null;
  const busMrtRules = await db.importRule.findMany({
    where: { userId, reason: { startsWith: BUS_MRT_REASON_PREFIX } },
    select: { id: true, enabled: true, account: { select: { id: true, name: true } } },
  });
  return {
    state,
    enabled: c.enabled,
    stopped: c.stopped,
    signedIn: Boolean(c.email && c.secret && sessionOf(c)),
    // A mobile number is only ever shown masked; an email also fills in the sign-in form.
    email: by === "email" ? c.email : null,
    account: c.email && by === "mobile" ? maskMobile(c.email) : c.email,
    signInBy: by,
    running: running.has(userId),
    lastCheckAt: c.lastCheckAt,
    lastSuccessAt: c.lastSuccessAt,
    nextCheckAt: state === "ok" || state === "backoff" || state === "paused" ? (c.nextRunAt ?? dueAt(c, now)) : null,
    lastError,
    lastRun: c.lastRun ? record(c.lastRun) : null,
    pause: pause && pauseHolds(c, now) ? pause : null,
    otp: otp ? { since: otp.since, until: otp.until, tries: otp.tries, triesLeft: Math.max(0, MAX_CODES - otp.tries) } : null,
    cards: cards.map(({ ref: _ref, ...card }) => card),
    journeys: { last14Days: recent, waitingLegs },
    busMrt: {
      prompted: c.busMrtPrompted,
      internal: c.busMrtInternal,
      accounts: busMrtRules.filter((rule) => rule.enabled && rule.account).map((rule) => ({ id: rule.account!.id, name: rule.account!.name })),
    },
    schedule: "About every 1–2 hours from 06:00 to 23:59, and a morning pass for the day before",
    risk: RISK_TEXT,
  };
}

/** The account's cards with their links, and a suggestion for each card not linked yet. */
export async function simplygoCards(userId: string, db: PrismaClient = prisma) {
  const rows = await db.simplyGoCard.findMany({ where: { userId }, orderBy: [{ present: "desc" }, { createdAt: "asc" }] });
  const cardIds = rows.flatMap((row) => (row.cardId ? [row.cardId] : []));
  const accountIds = rows.flatMap((row) => (row.accountId ? [row.accountId] : []));
  const last4s = rows.flatMap((row) => (row.last4 ? [row.last4] : []));
  const [cards, accounts] = await Promise.all([
    db.card.findMany({
      where: { userId, OR: [{ id: { in: cardIds } }, { last4: { in: last4s } }] },
      select: { id: true, last4: true, nickname: true, accountId: true, account: { select: { id: true, name: true, type: true, institution: true } } },
    }),
    db.financialAccount.findMany({ where: { userId, id: { in: accountIds } }, select: { id: true, name: true, type: true, institution: true } }),
  ]);
  return rows.map((row) => {
    const card = row.cardId ? cards.find((item) => item.id === row.cardId) : null;
    const account = card?.account ?? (row.accountId ? accounts.find((item) => item.id === row.accountId) : null) ?? null;
    const matches = row.last4 ? cards.filter((item) => item.last4 === row.last4) : [];
    const suggestion = !row.cardId && !row.accountId && matches.length === 1 ? matches[0] : null;
    const label = row.kind === "abt" ? `EZ-Link ••${row.last4 ?? "????"}` : `Card ••${row.last4 ?? "????"}`;
    return {
      id: row.id,
      ref: row.ref,
      kind: row.kind as "abt" | "emv",
      label,
      maskedPan: row.maskedPan,
      last4: row.last4,
      wallet: row.kind === "abt",
      present: row.present,
      excluded: row.excluded,
      link: account
        ? {
            accountId: account.id,
            accountName: account.name,
            cardId: card?.id ?? null,
            cardLabel: card ? `${card.nickname || card.account.name} ••${card.last4}` : null,
          }
        : null,
      suggestion: suggestion
        ? { cardId: suggestion.id, accountId: suggestion.accountId, label: `${suggestion.nickname || suggestion.account.name} ••${suggestion.last4}` }
        : null,
    };
  });
}

// ── The switches ──────────────────────────────────────────────────────────

/** The add-on switch. On, it asks the BUS/MRT question (once), makes the MRT/Bus rule and runs at the next slot; off, nothing is asked of SimplyGo and the rule goes. */
export async function setEnabled(userId: string, enabled: boolean, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const c = await connectionOf(userId, db);
  const next = { ...c, enabled };
  await db.simplyGoConnection.update({
    where: { userId },
    data: {
      enabled,
      ...(enabled && !c.enabledAt ? { enabledAt: now } : {}),
      ...(enabled ? {} : { otp: Prisma.DbNull }),
      nextRunAt: enabled ? dueAt({ ...next, otp: null } as SimplyGoConnection, now, deps.random) : null,
    },
  });
  await syncJourneyRule(userId, db);
  return { ...(await simplygoStatus(userId, deps)), askBusMrt: enabled && !c.busMrtPrompted };
}

/** The kill switch: on, nothing is asked of SimplyGo until it's off again. */
export async function setStopped(userId: string, stopped: boolean, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const c = await connectionOf(userId, db);
  await db.simplyGoConnection.update({
    where: { userId },
    data: { stopped, otp: stopped ? Prisma.DbNull : undefined, nextRunAt: stopped ? null : dueAt({ ...c, stopped } as SimplyGoConnection, now, deps.random) },
  });
  return simplygoStatus(userId, deps);
}

/** `email` takes either (the name callers already send): a mobile number comes out as +65XXXXXXXX. */
export const SignInSchema = z
  .object({
    email: z
      .string()
      .max(254)
      .transform((value) => normaliseMobile(value) ?? value.trim().toLowerCase())
      .refine((value) => signInByOf(value) === "mobile" || z.string().email().safeParse(value).success),
    password: z.string().min(1).max(200),
  })
  .strict();

/**
 * Sign in from Settings: the email or mobile number and the password are tried
 * at once. Taken, the session is kept and the history read; a new device is sent
 * a one-time code by email or SMS, entered next (submitCode). Refused, nothing is kept.
 */
export async function signIn(userId: string, raw: unknown, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const parsed = SignInSchema.safeParse(raw);
  if (!parsed.success) throw new SimplyGoServiceError(400, "Enter the email or Singapore mobile number of your SimplyGo account, and its password.");
  if (globallyOff()) throw new SimplyGoServiceError(409, "SimplyGo is switched off on this Fortuna server.");
  const c = await connectionOf(userId, db);
  if (!c.enabled) throw new SimplyGoServiceError(409, "Switch the SimplyGo add-on on first.");
  const api = new SimplyGoApi({ account: parsed.data.email, password: parsed.data.password, ...apiSettings() }, deps.fetch ?? fetch);
  const sealed = {
    email: parsed.data.email,
    secret: sealCredential(userId, parsed.data.password, "simplygo-password") as unknown as Prisma.InputJsonValue,
  };
  const fresh = { pause: Prisma.DbNull, errors: 0, notBefore: null, lastError: Prisma.DbNull, stopped: false };
  try {
    const session = await api.signIn(c.deviceId);
    await db.simplyGoConnection.update({
      where: { userId },
      data: { ...sealed, ...fresh, session: sealSession(userId, session), otp: Prisma.DbNull, nextRunAt: now },
    });
  } catch (error) {
    if (error instanceof SimplyGoError && error.kind === "otp" && error.clientId) {
      await db.simplyGoConnection.update({
        where: { userId },
        data: { ...sealed, ...fresh, session: Prisma.DbNull, otp: newOtp(now, error.clientId, 0, traceText(api.trace)) },
      });
      return simplygoStatus(userId, deps);
    }
    throw asServiceError(error, signInByOf(parsed.data.email));
  }
  await runSimplyGo(userId, deps);
  return simplygoStatus(userId, deps);
}

/** The sign-in requests' traces, the earlier ones first, as one line for lastError.shape (room for a sign-in's four, with a gateway's many headers). */
const traceText = (...parts: Array<string | string[] | undefined>) => parts.flat().filter(Boolean).join(" | ").slice(0, 4000);

const newOtp = (now: Date, clientId: string, restarts = 0, trace = ""): Prisma.InputJsonValue => ({
  since: now.toISOString(),
  until: new Date(now.getTime() + OTP_MINUTES * MINUTE).toISOString(),
  tries: 0,
  sent: now.toISOString(),
  clientId,
  ...(restarts ? { restarts } : {}),
  ...(trace ? { trace } : {}),
});

/**
 * A code step whose sign-in "expired" sooner than this after the sign-in began
 * wasn't dropped for its age (22 Dec 2026: 14 seconds): signing in again would
 * only send codes that fail the same way, so it stops and keeps the trace.
 */
const EXPIRED_AT_ONCE_MS = 3 * MINUTE;

/** Whether SimplyGo has most likely dropped the pending code sign-in: started longer ago than the window, past its time, or known to be gone. */
const signInGone = (otp: Otp, now: Date) =>
  Boolean(otp.stale) || now.getTime() - Date.parse(otp.since) >= OTP_MINUTES * MINUTE || now.getTime() >= Date.parse(otp.until);

export const expiredCodeText = (by: SignInBy) =>
  `That code's sign-in expired, so SimplyGo ${by === "mobile" ? "sent a new code by SMS" : "emailed a new code"}. Enter the newest one.`;

function asServiceError(error: unknown, by: SignInBy) {
  if (!(error instanceof SimplyGoError)) return new SimplyGoServiceError(502, "Fortuna couldn't read SimplyGo's answer.");
  const said = error.said ? ` SimplyGo said: ${error.said}` : "";
  if (error.kind === "login") return new SimplyGoServiceError(400, `SimplyGo refused the ${by === "mobile" ? "mobile number" : "email"} or password.${said}`);
  if (error.kind === "network") return new SimplyGoServiceError(502, `${error.message} Try again in a moment.`);
  return new SimplyGoServiceError(502, `${error.message}${said}`);
}

/** The code didn't come in time: paused, without asking SimplyGo again. */
async function expireOtp(db: PrismaClient, c: SimplyGoConnection, now: Date) {
  const otp = otpOf(c);
  if (!otp || now.getTime() < Date.parse(otp.until)) return c;
  const pause = pauseValue("otp", "No code was entered in time.", now);
  return db.simplyGoConnection.update({
    where: { userId: c.userId },
    // Tried again (signing in afresh) when the pause runs out, or by Check now.
    data: { otp: Prisma.DbNull, pause, nextRunAt: dueAt({ ...c, otp: null, pause } as SimplyGoConnection, now) },
  });
}

const pauseValue = (reason: PauseReason, message: string, now: Date): Prisma.InputJsonValue => ({
  reason,
  message,
  at: now.toISOString(),
  until: new Date(now.getTime() + PAUSE_MS[reason]).toISOString(),
});

/** The code step failed for good: no code is waited for any more, and it pauses for the reason (a week only for a refused password). */
async function stopWaiting(db: PrismaClient, c: SimplyGoConnection, err: SimplyGoError, now: Date, message = err.message) {
  const reason: PauseReason =
    err.kind === "badCode" || err.kind === "otpExpired" ? "otp" : err.kind === "login" ? "login" : err.kind === "outdated" ? "outdated" : "changed";
  const pause = pauseValue(reason, message, now);
  await db.simplyGoConnection.update({
    where: { userId: c.userId },
    data: {
      otp: Prisma.DbNull,
      pause,
      lastError: errorValue(err, now),
      ...(err.kind === "login" ? { session: Prisma.DbNull } : {}),
      nextRunAt: dueAt({ ...c, otp: null, pause } as SimplyGoConnection, now),
    },
  });
}

/**
 * Signs in afresh with the stored account and password, for a code sign-in
 * SimplyGo has dropped (as Settings' Sign in does): E412 again, a new code is
 * sent under the client id it gives, and that's the code waited for now,
 * its tries and time starting again. A device SimplyGo knows by now is signed
 * in at once ("session"). Refused here, it's the password's: paused a week. A
 * network error leaves the code waited for, marked gone, so Resend tries again.
 */
async function signInAfresh(db: PrismaClient, c: SimplyGoConnection, api: SimplyGoApi, otp: Otp, now: Date, restarts: number): Promise<"otp" | "session"> {
  try {
    const session = await api.signIn(c.deviceId);
    await db.simplyGoConnection.update({
      where: { userId: c.userId },
      data: { session: sealSession(c.userId, session), otp: Prisma.DbNull, pause: Prisma.DbNull, errors: 0, notBefore: null, nextRunAt: now },
    });
    return "session";
  } catch (error) {
    if (error instanceof SimplyGoError && error.kind === "otp" && error.clientId) {
      await db.simplyGoConnection.update({
        where: { userId: c.userId },
        data: { session: Prisma.DbNull, otp: newOtp(now, error.clientId, restarts, traceText(api.trace)) },
      });
      return "otp";
    }
    if (error instanceof SimplyGoError && error.kind === "network") {
      await db.simplyGoConnection.update({ where: { userId: c.userId }, data: { otp: { ...otp, stale: true } } });
      throw new SimplyGoServiceError(502, `${error.message} Try again in a moment.`);
    }
    const err = error instanceof SimplyGoError ? error : new SimplyGoError("changed", "Fortuna couldn't read SimplyGo's answer.");
    await stopWaiting(db, c, err, now);
    throw asServiceError(err, signInByOf(c.email ?? ""));
  }
}

/**
 * The one-time code: checked with SimplyGo; signed in, the history is read at
 * once. Three wrong codes pause it. A code whose sign-in SimplyGo has dropped
 * (otpExpired) signs in afresh so a new code is sent, and says so; a few of
 * those in a row pause it like wrong codes, never as a refused password.
 */
export async function submitCode(userId: string, rawCode: unknown, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const code = typeof rawCode === "string" ? rawCode.replace(/\s+/g, "") : "";
  let c = await expireOtp(db, await connectionOf(userId, db), now);
  const otp = otpOf(c);
  const api = apiFor(c, deps);
  if (!otp || !api) throw new SimplyGoServiceError(409, "SimplyGo isn't waiting for a code.");
  const by = signInByOf(c.email ?? "");
  if (!/^\d{4,8}$/.test(code)) throw new SimplyGoServiceError(400, `The code is the 4 to 8 digits SimplyGo ${by === "mobile" ? "sent you by SMS" : "emailed you"}.`);
  const tries = otp.tries + 1;
  c = await db.simplyGoConnection.update({ where: { userId }, data: { otp: { ...otp, tries } } });
  try {
    const session = await api.verify(c.deviceId, code, otp.clientId);
    await db.simplyGoConnection.update({
      where: { userId },
      data: { session: sealSession(userId, session), otp: Prisma.DbNull, pause: Prisma.DbNull, errors: 0, notBefore: null, nextRunAt: now },
    });
  } catch (error) {
    const err = error instanceof SimplyGoError ? error : new SimplyGoError("changed", "Fortuna couldn't read SimplyGo's answer.");
    if (err.kind === "badCode" && tries < MAX_CODES) throw new SimplyGoServiceError(400, `${err.message} Check it and try again.`);
    if (err.kind === "network") throw new SimplyGoServiceError(502, `${err.message} Try again in a moment.`);
    if (err.kind === "otpExpired") {
      const traced = new SimplyGoError(err.kind, err.message, { ...(err.said ? { said: err.said } : {}), shape: traceText(otp.trace, api.trace) });
      if (now.getTime() - Date.parse(otp.since) < EXPIRED_AT_ONCE_MS) {
        const message = `SimplyGo turned down the code step right after the sign-in${err.said ? ` ("${err.said}")` : ""}. It isn't your password: Fortuna's sign-in may need updating for SimplyGo's newer app.`;
        await stopWaiting(db, c, traced, now, message);
        throw new SimplyGoServiceError(400, message);
      }
      const restarts = (otp.restarts ?? 0) + 1;
      if (restarts > MAX_RESTARTS) {
        const message = "SimplyGo's sign-in for the code kept expiring.";
        await stopWaiting(db, c, traced, now, message);
        throw new SimplyGoServiceError(400, message);
      }
      if ((await signInAfresh(db, c, api, { ...otp, tries }, now, restarts)) === "otp") throw new SimplyGoServiceError(409, expiredCodeText(by));
      await runSimplyGo(userId, deps);
      return simplygoStatus(userId, deps);
    }
    const message = err.kind === "badCode" ? `SimplyGo didn't take ${MAX_CODES} codes.` : err.message;
    await stopWaiting(db, c, err, now, message);
    throw new SimplyGoServiceError(400, message);
  }
  await runSimplyGo(userId, deps);
  return simplygoStatus(userId, deps);
}

/**
 * Sends the code again (v1/email-otp, or v1/mobile-otp by SMS): at most once a minute, and the code's
 * time starts again. A sign-in SimplyGo has most likely dropped (started longer
 * ago than the window, or known gone) isn't sent a code that can't work: it
 * signs in afresh, and SimplyGo sends a new code for that.
 */
export async function resendCode(userId: string, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const c = await connectionOf(userId, db);
  const otp = otpOf(c);
  const api = apiFor(c, deps);
  if (!otp || !api) throw new SimplyGoServiceError(409, "SimplyGo isn't waiting for a code.");
  if (now.getTime() - Date.parse(otp.sent) < MINUTE) throw new SimplyGoServiceError(429, "Wait a minute before asking for another code.");
  if (signInGone(otp, now)) {
    if ((await signInAfresh(db, c, api, otp, now, otp.restarts ?? 0)) === "session") await runSimplyGo(userId, deps);
    return simplygoStatus(userId, deps);
  }
  try {
    await api.sendOtp(otp.clientId);
  } catch (error) {
    throw asServiceError(error, signInByOf(c.email ?? ""));
  }
  await db.simplyGoConnection.update({
    where: { userId },
    data: { otp: { ...otp, sent: now.toISOString(), until: new Date(now.getTime() + OTP_MINUTES * MINUTE).toISOString() } },
  });
  return simplygoStatus(userId, deps);
}

/** Forgets the email or number, password and session. Cards, their links and the entries written stay. */
export async function signOut(userId: string, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  await connectionOf(userId, db);
  await db.simplyGoConnection.update({
    where: { userId },
    data: { email: null, secret: Prisma.DbNull, session: Prisma.DbNull, otp: Prisma.DbNull, pause: Prisma.DbNull, errors: 0, notBefore: null, nextRunAt: null },
  });
  return simplygoStatus(userId, deps);
}

/** Check now (the user acted): clears a pause and the backoff, and runs. At most once in 2 minutes. */
export async function checkNow(userId: string, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const c = await connectionOf(userId, db);
  if (globallyOff()) throw new SimplyGoServiceError(409, "SimplyGo is switched off on this Fortuna server.");
  if (!c.enabled) throw new SimplyGoServiceError(409, "The SimplyGo add-on is switched off.");
  if (c.stopped) throw new SimplyGoServiceError(409, "SimplyGo is stopped. Turn the kill switch off first.");
  if (!c.email) throw new SimplyGoServiceError(409, "Sign in to SimplyGo first.");
  if (otpOf(c)) throw new SimplyGoServiceError(409, "Enter SimplyGo's code first.");
  if (c.lastCheckAt && now.getTime() - c.lastCheckAt.getTime() < MANUAL_MS)
    throw new SimplyGoServiceError(429, "Checked a moment ago. Try again in a few minutes.");
  await db.simplyGoConnection.update({ where: { userId }, data: { pause: Prisma.DbNull, errors: 0, notBefore: null } });
  const result = await runSimplyGo(userId, deps);
  return { result, status: await simplygoStatus(userId, deps) };
}

/**
 * Pull-to-refresh in the apps: a light action, not Check now. It never clears
 * a pause or the backoff, and skips quietly (no error) when the add-on wouldn't
 * run: off, switched off on the server, stopped, signed out, waiting for a
 * code, paused, backing off, or checked less than REFRESH_MS ago. Otherwise one
 * run, as the job's (same lease, same error handling).
 */
export async function refreshCheck(userId: string, deps: Deps = {}): Promise<{ result: RunResult }> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const c = await expireOtp(db, await connectionOf(userId, db), now);
  const skip = (reason: string) => ({ result: { status: "skipped" as const, reason } });
  if (globallyOff()) return skip("disabled");
  if (!c.enabled) return skip("off");
  if (c.stopped) return skip("stopped");
  if (!c.email || !c.secret) return skip("signed_out");
  if (otpOf(c)) return skip("otp");
  if (pauseHolds(c, now)) return skip("paused");
  if (c.notBefore && c.notBefore > now) return skip("backoff");
  if (c.lastCheckAt && now.getTime() - c.lastCheckAt.getTime() < REFRESH_MS) return skip("recent");
  return { result: await runSimplyGo(userId, deps) };
}

// ── One run ───────────────────────────────────────────────────────────────

export type RunCounts = { cards: number; requests: number; legs: number; topUps: number; unreadableTopUps: number } & Partial<WriteCounts>;
export type RunResult =
  | { status: "skipped"; reason: string }
  | { status: "busy" }
  | { status: "otp" }
  | { status: "ok"; counts: RunCounts }
  | { status: "error"; kind: string; error: string };

async function takeLease(db: PrismaClient, userId: string, now: Date) {
  const taken = await db.simplyGoConnection.updateMany({
    where: { userId, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  return taken.count === 1;
}

const errorValue = (err: SimplyGoError, now: Date): Prisma.InputJsonValue => ({
  at: now.toISOString(),
  message: err.message,
  ...(err.said ? { said: err.said } : {}),
  ...(err.shape ? { shape: err.shape } : {}),
});

/** One run for one user. Never throws; what happened is kept on the user's row. */
export async function runUser(userId: string, deps: Deps = {}): Promise<RunResult> {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  let c = await expireOtp(db, await connectionOf(userId, db), now);
  if (globallyOff()) return { status: "skipped", reason: "SIMPLYGO=off" };
  if (!c.enabled) return { status: "skipped", reason: "off" };
  if (c.stopped) return { status: "skipped", reason: "stopped" };
  if (otpOf(c)) return { status: "skipped", reason: "otp" };
  if (pauseHolds(c, now)) return { status: "skipped", reason: "paused" };
  const api = apiFor(c, deps);
  if (!api) return { status: "skipped", reason: "signed_out" };
  if (!(await takeLease(db, userId, now))) return { status: "busy" };
  const counts: RunCounts = { cards: 0, requests: 0, legs: 0, topUps: 0, unreadableTopUps: 0 };
  try {
    if (c.pause) c = await db.simplyGoConnection.update({ where: { userId }, data: { pause: Prisma.DbNull } });
    const session = { s: sessionOf(c) ?? (await signInAgain(db, c, api)) };
    const cards = await cardList(db, c, api, session, now);
    counts.cards = cards.length;
    const { from, to, days } = daysOf(now.getTime());
    const read: Array<{ card: CardInfo; legs: HistoryLeg[]; topUps: HistoryTopUp[] }> = [];
    for (const card of cards) {
      let body: Record<string, unknown> | null = SimplyGoApi.tripsBody(card, from, to);
      const legs: HistoryLeg[] = [];
      const topUps: HistoryTopUp[] = [];
      for (let page = 0; body && page < MAX_PAGES; page++) {
        if (api.count >= MAX_REQUESTS) throw new SimplyGoError("changed", `More than ${MAX_REQUESTS} requests would be needed; Fortuna stops at that.`);
        const asked: Record<string, unknown> = body;
        const answer = await withSession(db, c, api, session, (s) => api.trips(s, card, asked, from));
        legs.push(...answer.legs);
        topUps.push(...answer.topUps);
        counts.unreadableTopUps += answer.unreadableTopUps;
        body = answer.next;
      }
      read.push({ card, legs, topUps });
    }
    counts.requests = api.count;
    const kept = await keepLegs(db, userId, read, days);
    counts.legs = kept.legs;
    counts.topUps = kept.topUps;
    const written = await writeJourneys(userId, now, db, { request: deps.classify });
    Object.assign(counts, written);
    await db.simplyGoLeg.deleteMany({ where: { userId, day: { lt: dayOf(now.getTime() - KEEP_DAYS * DAY) } } });
    await db.simplyGoConnection.update({
      where: { userId },
      data: {
        lastCheckAt: now,
        lastSuccessAt: now,
        errors: 0,
        notBefore: null,
        lastError: Prisma.DbNull,
        lastRun: { ...counts, at: now.toISOString() } as Prisma.InputJsonValue,
        nextRunAt: new Date(nextSlot(now.getTime(), deps.random)),
      },
    });
    return { status: "ok", counts };
  } catch (error) {
    return failed(db, userId, error, now, deps.random, api.count, api.trace);
  } finally {
    await db.simplyGoConnection.update({ where: { userId }, data: { leaseUntil: null } }).catch(() => undefined);
  }
}

async function signInAgain(db: PrismaClient, c: SimplyGoConnection, api: SimplyGoApi) {
  const session = await api.signIn(c.deviceId);
  await db.simplyGoConnection.update({ where: { userId: c.userId }, data: { session: sealSession(c.userId, session) } });
  return session;
}

/**
 * A call with the session. When SimplyGo no longer takes it: a new token from
 * the refresh token (as the app does), else a new sign-in; then the call once
 * more, within the run's request cap.
 */
async function withSession<T>(db: PrismaClient, c: SimplyGoConnection, api: SimplyGoApi, session: { s: Session }, call: (s: Session) => Promise<T>): Promise<T> {
  try {
    return await call(session.s);
  } catch (e) {
    if (!(e instanceof SimplyGoError) || e.kind !== "session") throw e;
    if (api.count >= MAX_REQUESTS - 1) throw e;
    let fresh: Session | null = null;
    if (session.s.refresh) {
      try {
        fresh = await api.refresh(session.s);
        await db.simplyGoConnection.update({ where: { userId: c.userId }, data: { session: sealSession(c.userId, fresh) } });
      } catch (r) {
        if (!(r instanceof SimplyGoError) || r.kind === "network") throw r;
      }
    }
    if (!fresh) {
      await db.simplyGoConnection.update({ where: { userId: c.userId }, data: { session: Prisma.DbNull } });
      if (api.count >= MAX_REQUESTS - 1) throw e;
      fresh = await signInAgain(db, c, api);
    }
    session.s = fresh;
    if (api.count >= MAX_REQUESTS) throw e;
    return call(fresh);
  }
}

/** The cards to read: SimplyGo's list (asked again after a day), kept with their links; excluded ones aren't read. */
async function cardList(db: PrismaClient, c: SimplyGoConnection, api: SimplyGoApi, session: { s: Session }, now: Date): Promise<CardInfo[]> {
  const userId = c.userId;
  if (!c.cardsAt || now.getTime() - c.cardsAt.getTime() >= CARDS_TTL) {
    const list = await withSession(db, c, api, session, (s) => api.cards(s));
    for (const card of list) {
      const last4 = last4Of({ kind: card.kind, maskedPan: card.card.maskedPan, can: card.card.can, ref: card.id });
      const dates = { created: card.created ?? null, lastTxn: card.lastTxn ?? null, tokenized: card.tokenized ?? null };
      await db.simplyGoCard.upsert({
        where: { userId_ref: { userId, ref: card.id } },
        create: { userId, ref: card.id, kind: card.kind, maskedPan: card.card.maskedPan, last4, dates, seenAt: now },
        update: { kind: card.kind, maskedPan: card.card.maskedPan, last4, dates, present: true, seenAt: now },
      });
    }
    await db.simplyGoCard.updateMany({ where: { userId, ref: { notIn: list.map((card) => card.id) } }, data: { present: false } });
    await db.simplyGoConnection.update({ where: { userId }, data: { cardsAt: now } });
  }
  const rows = await db.simplyGoCard.findMany({ where: { userId, present: true, excluded: false }, orderBy: { createdAt: "asc" } });
  return rows.slice(0, MAX_CARDS).map((row) => {
    const dates = record(row.dates);
    return {
      id: row.ref,
      kind: row.kind === "abt" ? "abt" : "emv",
      ...(dates.created ? { created: String(dates.created) } : {}),
      ...(dates.lastTxn ? { lastTxn: String(dates.lastTxn) } : {}),
      ...(dates.tokenized ? { tokenized: String(dates.tokenized) } : {}),
      card: { can: row.kind === "abt" ? row.ref : null, maskedPan: row.maskedPan },
    };
  });
}

/** The legs of the days read replace what was kept for those cards and days. */
async function keepLegs(db: PrismaClient, userId: string, read: Array<{ card: CardInfo; legs: HistoryLeg[]; topUps: HistoryTopUp[] }>, days: string[]) {
  let legs = 0;
  let topUps = 0;
  const inDays = (ms: number | null) => ms !== null && days.includes(dayOf(ms));
  await db.$transaction(async (tx) => {
    for (const { card, legs: cardLegs, topUps: cardTopUps } of read) {
      await tx.simplyGoLeg.deleteMany({ where: { userId, cardRef: card.id, day: { in: days } } });
      const rows = [
        ...cardLegs
          .filter((leg) => inDays(leg.end ?? leg.start))
          .map((leg) => ({
            userId,
            key: leg.key,
            cardRef: card.id,
            day: dayOf((leg.end ?? leg.start)!),
            start: leg.start === null ? null : new Date(leg.start),
            end: leg.end === null ? null : new Date(leg.end),
            mode: leg.mode,
            line: leg.line,
            fromStop: leg.from,
            toStop: leg.to,
            fareCents: leg.fareCents,
            card: leg.card as unknown as Prisma.InputJsonValue,
            kind: "leg",
          })),
        ...cardTopUps
          .filter((topUp) => inDays(topUp.at))
          .map((topUp) => ({
            userId,
            key: topUp.key,
            cardRef: card.id,
            day: dayOf(topUp.at),
            start: null,
            end: new Date(topUp.at),
            mode: "topup",
            line: null,
            fromStop: topUp.label,
            toStop: "",
            fareCents: topUp.amountCents,
            card: topUp.card as unknown as Prisma.InputJsonValue,
            kind: "topup",
          })),
      ];
      // A key read on another card or day before (it can't be, but keys are unique) is replaced.
      if (rows.length) await tx.simplyGoLeg.deleteMany({ where: { userId, key: { in: rows.map((row) => row.key) } } });
      if (rows.length) await tx.simplyGoLeg.createMany({ data: rows });
      legs += rows.filter((row) => row.kind === "leg").length;
      topUps += rows.filter((row) => row.kind === "topup").length;
    }
  });
  return { legs, topUps };
}

/** A failed run: a backoff, a pause, or a code to wait for. */
async function failed(
  db: PrismaClient,
  userId: string,
  error: unknown,
  now: Date,
  random: (() => number) | undefined,
  requests: number,
  trace: string[] = [],
): Promise<RunResult> {
  const err = error instanceof SimplyGoError ? error : new SimplyGoError("changed", "Fortuna couldn't read SimplyGo's answer.");
  if (!(error instanceof SimplyGoError)) console.error("SimplyGo run failed:", (error as Error)?.name, (error as Error)?.message?.slice(0, 200));
  const c = await connectionOf(userId, db);
  if (err.kind === "otp" && err.clientId) {
    await db.simplyGoConnection.update({ where: { userId }, data: { otp: newOtp(now, err.clientId, 0, traceText(trace)), session: Prisma.DbNull, nextRunAt: null } });
    return { status: "otp" };
  }
  const base = { lastCheckAt: now, lastError: errorValue(err, now), lastRun: { requests, failed: err.kind, at: now.toISOString() } as Prisma.InputJsonValue };
  if (err.kind === "network" || err.kind === "session") {
    const errors = c.errors + 1;
    const notBefore = new Date(now.getTime() + ERROR_BACKOFF[Math.min(errors, ERROR_BACKOFF.length) - 1]);
    const pause = errors >= MAX_ERRORS ? pauseValue("errors", `${err.message} ${errors} times in a row.`, now) : undefined;
    const next = { ...c, errors, notBefore, pause: pause ?? c.pause } as SimplyGoConnection;
    await db.simplyGoConnection.update({
      where: { userId },
      data: { ...base, errors, notBefore, ...(pause ? { pause } : {}), nextRunAt: dueAt(next, now, random) },
    });
    return { status: "error", kind: err.kind, error: err.message };
  }
  const reason: PauseReason = err.kind === "login" ? "login" : err.kind === "outdated" ? "outdated" : "changed";
  const pause = pauseValue(reason, err.message, now);
  await db.simplyGoConnection.update({
    where: { userId },
    data: {
      ...base,
      ...(err.kind === "login" ? { session: Prisma.DbNull } : {}),
      pause,
      // Not before the pause runs out (a week for a refused sign-in, hours for a forced update), unless the user acts.
      nextRunAt: dueAt({ ...c, pause } as SimplyGoConnection, now, random),
    },
  });
  return { status: "error", kind: err.kind, error: err.message };
}

/**
 * At startup: lifts the "changed" pauses that were SimplyGo's forced update
 * (its last error says so; before fortu-a307 that answer wasn't told apart), so
 * the next sweep tries again with the newer app version. Nothing else is
 * cleared. Returns how many were lifted.
 */
export async function liftForcedUpdatePauses(db: PrismaClient = prisma, now = new Date()) {
  const rows = await db.simplyGoConnection.findMany({ where: { pause: { not: Prisma.DbNull } } });
  let lifted = 0;
  for (const c of rows) {
    const said = c.lastError ? record(c.lastError).said : undefined;
    if (pauseOf(c)?.reason !== "changed" || typeof said !== "string" || !FORCED_UPDATE.test(said)) continue;
    // Due at once when it would run at all (on, not stopped, signed in, no code waited for).
    const runs = dueAt({ ...c, pause: null } as SimplyGoConnection, now) !== null;
    await db.simplyGoConnection.update({ where: { userId: c.userId }, data: { pause: Prisma.DbNull, nextRunAt: runs ? now : null } });
    lifted++;
  }
  return lifted;
}

/** Runs one user's check unless one is already running in this process; the BUS/MRT rules follow the links afterwards. */
export function runSimplyGo(userId: string, deps: Deps = {}): Promise<RunResult> {
  const current = running.get(userId);
  if (current) return current;
  const run = runUser(userId, deps)
    .then(async (result) => {
      await syncBusMrtRules(userId, deps.db ?? prisma).catch(() => undefined);
      return result;
    })
    .catch((error) => {
      console.error("SimplyGo run failed:", (error as Error)?.name);
      return { status: "error", kind: "internal", error: "The SimplyGo check failed" } as RunResult;
    })
    .finally(() => running.delete(userId));
  running.set(userId, run);
  return run;
}

