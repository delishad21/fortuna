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
  CHECK_BACKOFF,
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
 * returned or logged; a one-time code is never stored.
 *
 * A new sign-in is kept apart from the active one (Pending, in the otp column)
 * until SimplyGo's card list takes its session; only then do the account,
 * password and session change, together. One that isn't finished, is refused or
 * fails that check leaves the active sign-in as it was, and its checks carry
 * on. While a code is waited for (OTP_MINUTES) nothing is read with the old
 * session either: a refused one would sign in by itself and make the code the
 * user holds useless.
 *
 * Failures stop it: a refused sign-in pauses it a week (retrying could lock the
 * account), a code not given in time (with no session to go back to) or an
 * answer Fortuna can't read pause it 3 days (a code whose sign-in SimplyGo has
 * dropped isn't a failure: it signs in afresh and a new code is sent), SimplyGo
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
 * A sign-in under way. login: the account and password it's for, sealed (one
 * from before fortu-6b3c has none: the active ones are meant). A code is waited
 * for since the sign-in that asked for it, until when it's taken, with the
 * codes tried, when one was last sent and the client id it's checked under;
 * restarts: fresh sign-ins after SimplyGo dropped the pending one; stale:
 * SimplyGo is known to have dropped it (Resend signs in afresh). session,
 * sealed: SimplyGo took the sign-in and no code is waited for any more, only
 * the card check. trace: what the sign-in's requests answered
 * (SimplyGoApi.trace: names and shapes, no values), kept with a failure.
 */
type Pending = {
  login?: EncryptedSecret;
  since: string;
  until: string;
  tries: number;
  sent: string;
  clientId: string;
  restarts?: number;
  stale?: boolean;
  session?: EncryptedSecret;
  trace?: string;
};
type Login = { account: string; password: string };
type Pause = { reason: PauseReason; message: string; at: string; until: string };
type LastError = { at: string; message: string; said?: string; shape?: string };

const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {};
const pendingOf = (c: SimplyGoConnection) => (c.otp ? (record(c.otp) as Pending) : null);
/** The sign-in whose code is waited for. */
const otpOf = (c: SimplyGoConnection) => (pendingOf(c)?.session ? null : pendingOf(c));
/** The sign-in SimplyGo took, whose card check is still to be made. */
const uncheckedOf = (c: SimplyGoConnection) => (pendingOf(c)?.session ? pendingOf(c) : null);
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

function credentials(c: SimplyGoConnection): Login | null {
  if (!c.email || !c.secret) return null;
  try {
    return { account: c.email, password: openCredential(c.userId, c.secret as unknown as EncryptedSecret, "simplygo-password") };
  } catch {
    return null;
  }
}

function openSession(userId: string, sealed: unknown): Session | null {
  if (!sealed) return null;
  try {
    const value = JSON.parse(openCredential(userId, sealed as EncryptedSecret, "simplygo-session")) as Partial<Session>;
    return typeof value.token === "string" && value.token && typeof value.clientId === "string" && value.clientId
      ? { token: value.token, refresh: typeof value.refresh === "string" ? value.refresh : "", clientId: value.clientId }
      : null;
  } catch {
    return null;
  }
}
const sessionOf = (c: SimplyGoConnection) => openSession(c.userId, c.session);

const sealSession = (userId: string, session: Session) => sealCredential(userId, JSON.stringify(session), "simplygo-session");
const sealLogin = (userId: string, login: Login) => sealCredential(userId, JSON.stringify(login), "simplygo-login");

/** Who a sign-in under way is for: its own account and password, never the active ones when it has any. */
function loginOf(c: SimplyGoConnection, pending: Pending): Login | null {
  if (!pending.login) return credentials(c);
  try {
    const value = JSON.parse(openCredential(c.userId, pending.login, "simplygo-login")) as Partial<Login>;
    return typeof value.account === "string" && typeof value.password === "string" ? { account: value.account, password: value.password } : null;
  } catch {
    return null;
  }
}

const json = (value: unknown) => value as Prisma.InputJsonValue;

/**
 * Writes what came of a sign-in under way, only while it's still the one kept:
 * signed out, stopped or signed in again meanwhile, what it came to is dropped.
 */
async function settle(db: PrismaClient, c: SimplyGoConnection, pending: Pending, data: Prisma.SimplyGoConnectionUpdateManyMutationInput) {
  const { count } = await db.simplyGoConnection.updateMany({ where: { userId: c.userId, otp: { equals: json(pending) } }, data });
  if (!count) throw new SimplyGoServiceError(409, "That sign-in was replaced or cancelled meanwhile.");
}

/** The row while it still has the sign-in a run began with, so a run never writes over a newer one. */
const sameLogin = (c: SimplyGoConnection): Prisma.SimplyGoConnectionWhereInput => ({
  userId: c.userId,
  email: c.email,
  secret: { equals: c.secret ? json(c.secret) : Prisma.DbNull },
});

function apiFor(login: Login | null, deps: Deps) {
  return login ? new SimplyGoApi({ ...login, ...apiSettings() }, deps.fetch ?? fetch) : null;
}

const pauseHolds = (c: SimplyGoConnection, now: Date) => {
  const pause = pauseOf(c);
  return Boolean(pause && now.getTime() < Date.parse(pause.until));
};

/**
 * When the next run is due: a slot, not before a backoff or the end of a pause;
 * null when nothing will run. While a code is waited for, the end of that wait
 * when there's a session to go back to; for a card check, as soon as its
 * backoff allows.
 */
export function dueAt(c: SimplyGoConnection, now: Date, random: () => number = Math.random): Date | null {
  if (globallyOff() || !c.enabled || c.stopped) return null;
  const otp = otpOf(c);
  if (otp) return sessionOf(c) ? new Date(otp.until) : null;
  const paused = pauseHolds(c, now);
  const after = Math.max(now.getTime(), c.notBefore?.getTime() ?? 0, paused ? Date.parse(pauseOf(c)!.until) : 0);
  if (uncheckedOf(c)) return new Date(paused ? nextSlot(after, random) : after);
  return c.email ? new Date(nextSlot(after, random)) : null;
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
  const unchecked = uncheckedOf(c);
  const pause = pauseOf(c);
  // While a sign-in is under way, whose it is: that's where the code went.
  const pending = pendingOf(c);
  const account = (pending && loginOf(c, pending)?.account) || c.email;
  const by = account ? signInByOf(account) : null;
  const state: SimplyGoState = globallyOff()
    ? "disabled"
    : !c.enabled
      ? "off"
      : c.stopped
        ? "stopped"
        : otp
          ? "otp"
          : !unchecked && (!c.email || !c.secret)
            ? "signed_out"
            : pause && pauseHolds(c, now)
              ? "paused"
              : unchecked || (c.notBefore && c.notBefore > now)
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
    signedIn: Boolean(unchecked || (c.email && c.secret && sessionOf(c))),
    // A mobile number is only ever shown masked; an email also fills in the sign-in form.
    email: by === "email" ? account : null,
    account: account && by === "mobile" ? maskMobile(account) : account,
    signInBy: by,
    running: running.has(userId),
    lastCheckAt: c.lastCheckAt,
    lastSuccessAt: c.lastSuccessAt,
    nextCheckAt: state === "ok" || state === "backoff" || state === "paused" ? (c.nextRunAt ?? dueAt(c, now)) : null,
    lastError,
    lastRun: c.lastRun ? record(c.lastRun) : null,
    // A code waited for comes before what paused the sign-in it replaces.
    pause: !otp && pause && pauseHolds(c, now) ? pause : null,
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
  // A code waited for is given up; a sign-in SimplyGo already took waits for its card check until it's on again.
  const next = { ...c, enabled, otp: uncheckedOf(c) ? c.otp : null };
  await db.simplyGoConnection.update({
    where: { userId },
    data: {
      enabled,
      ...(enabled && !c.enabledAt ? { enabledAt: now } : {}),
      ...(enabled || uncheckedOf(c) ? {} : { otp: Prisma.DbNull }),
      nextRunAt: dueAt(next, now, deps.random),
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
    data: { stopped, otp: stopped && !uncheckedOf(c) ? Prisma.DbNull : undefined, nextRunAt: dueAt({ ...c, stopped }, now, deps.random) },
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

/** Signing in, or giving a code that's taken, starts with a clean slate. */
const FRESH = { pause: Prisma.DbNull, errors: 0, notBefore: null, lastError: Prisma.DbNull };

/**
 * Sign in from Settings: the email or mobile number and the password are tried
 * at once. Taken, the session is checked with the card list and the history
 * read; a new device is sent a one-time code by email or SMS, entered next
 * (submitCode). Refused, nothing is kept; the active sign-in stays until the new
 * one has passed the card check.
 */
export async function signIn(userId: string, raw: unknown, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  const parsed = SignInSchema.safeParse(raw);
  if (!parsed.success) throw new SimplyGoServiceError(400, "Enter the email or Singapore mobile number of your SimplyGo account, and its password.");
  if (globallyOff()) throw new SimplyGoServiceError(409, "SimplyGo is switched off on this Fortuna server.");
  const c = await connectionOf(userId, db);
  if (!c.enabled) throw new SimplyGoServiceError(409, "Switch the SimplyGo add-on on first.");
  const login: Login = { account: parsed.data.email, password: parsed.data.password };
  const api = apiFor(login, deps)!;
  let session: Session | null = null;
  let clientId: string;
  try {
    session = await api.signIn(c.deviceId);
    clientId = session.clientId;
  } catch (error) {
    if (!(error instanceof SimplyGoError) || error.kind !== "otp" || !error.clientId) throw asServiceError(error, signInByOf(login.account));
    clientId = error.clientId;
  }
  const pending = newPending(userId, login, now, clientId, { trace: traceText(api.trace), session });
  // Signing in lifts the kill switch. A pause or backoff of the active sign-in stays its own until the new one is taken.
  const next = { ...c, stopped: false, otp: json(pending) as Prisma.JsonValue };
  await db.simplyGoConnection.update({
    where: { userId },
    data: { stopped: false, otp: json(pending), ...(session ? { ...FRESH, nextRunAt: now } : { nextRunAt: dueAt(next, now, deps.random) }) },
  });
  return session ? finishSignIn(userId, deps) : simplygoStatus(userId, deps);
}

/**
 * After SimplyGo took a sign-in: a run makes the card check, switches to the
 * new sign-in and reads the history. A check that failed is said, with what
 * happens next; a run that failed later is the status's to tell, as ever.
 */
async function finishSignIn(userId: string, deps: Deps) {
  const db = deps.db ?? prisma;
  // A run begun before the sign-in was kept doesn't know of it: let it end first.
  const before = await running.get(userId);
  const result = !before || uncheckedOf(await connectionOf(userId, db)) ? await runSimplyGo(userId, deps) : before;
  if (result.status === "error" && result.signIn)
    throw new SimplyGoServiceError(result.signIn === "kept" ? 502 : 400, `${result.error}${result.signIn === "kept" ? " It tries again by itself, or press Check now." : ""}`);
  return simplygoStatus(userId, deps);
}

/** The sign-in requests' traces, the earlier ones first, as one line for lastError.shape (room for a sign-in's four, with a gateway's many headers). */
const traceText = (...parts: Array<string | string[] | undefined>) => parts.flat().filter(Boolean).join(" | ").slice(0, 4000);

const newPending = (
  userId: string,
  login: Login,
  now: Date,
  clientId: string,
  o: { restarts?: number; trace?: string; session?: Session | null } = {},
): Pending => ({
  login: sealLogin(userId, login),
  since: now.toISOString(),
  until: new Date(now.getTime() + OTP_MINUTES * MINUTE).toISOString(),
  tries: 0,
  sent: now.toISOString(),
  clientId,
  ...(o.restarts ? { restarts: o.restarts } : {}),
  ...(o.session ? { session: sealSession(userId, o.session) } : {}),
  ...(o.trace ? { trace: o.trace } : {}),
});

/**
 * A code step whose sign-in "expired" sooner than this after the sign-in began
 * wasn't dropped for its age: signing in again by itself would only send codes
 * that fail the same way, so it stops and keeps the trace.
 */
const EXPIRED_AT_ONCE_MS = 3 * MINUTE;

/** Whether SimplyGo has most likely dropped the pending code sign-in: started longer ago than the window, past its time, or known to be gone. */
const signInGone = (otp: Pending, now: Date) =>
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

/** The code didn't come in time: given up, without asking SimplyGo again. */
async function expireOtp(db: PrismaClient, c: SimplyGoConnection, now: Date) {
  const otp = otpOf(c);
  if (!otp || now.getTime() < Date.parse(otp.until)) return c;
  await giveUp(db, c, otp, new SimplyGoError("badCode", "No code was entered in time.", otp.trace ? { shape: otp.trace } : {}), now).catch((error) => {
    if (!(error instanceof SimplyGoServiceError)) throw error;
  });
  return connectionOf(c.userId, db);
}

const pauseValue = (reason: PauseReason, message: string, now: Date): Prisma.InputJsonValue => ({
  reason,
  message,
  at: now.toISOString(),
  until: new Date(now.getTime() + PAUSE_MS[reason]).toISOString(),
});

/**
 * A sign-in under way that won't be finished: dropped, with why in the last
 * error. With a session to go back to, the active sign-in's checks carry on as
 * they were. With none, it pauses for the reason (a week only for a refused
 * password), since the next check would sign in by itself and send a code; then,
 * or by Check now, it does just that when there's an active account.
 */
async function giveUp(db: PrismaClient, c: SimplyGoConnection, pending: Pending, err: SimplyGoError, now: Date, message = err.message) {
  const reason: PauseReason = err.kind === "login" ? "login" : err.kind === "outdated" ? "outdated" : err.kind === "changed" ? "changed" : "otp";
  const pause = sessionOf(c) ? null : pauseValue(reason, message, now);
  const next = { ...c, otp: null, pause: (pause as Prisma.JsonValue) ?? c.pause };
  await settle(db, c, pending, {
    otp: Prisma.DbNull,
    ...(pause ? { pause } : {}),
    lastError: errorValue(err, now, message),
    nextRunAt: dueAt(next, now),
  });
}

/** Added to why a new sign-in failed, when there's an older one to go back to. */
const keptText = (c: SimplyGoConnection) => (sessionOf(c) ? " Your earlier sign-in is kept." : "");

/**
 * Signs in afresh with the pending sign-in's account and password, for a code
 * sign-in SimplyGo has dropped (as Settings' Sign in does): E412 again, a new
 * code is sent under the client id it gives, and that's the code waited for
 * now, its tries and time starting again. A device SimplyGo knows by now is
 * signed in at once ("session", its card check next). Refused here, it's the
 * password's. A network error leaves the code waited for, marked gone, so
 * Resend tries again.
 */
async function signInAfresh(db: PrismaClient, c: SimplyGoConnection, login: Login, api: SimplyGoApi, otp: Pending, now: Date, restarts: number): Promise<"otp" | "session"> {
  let session: Session | null = null;
  let clientId: string;
  try {
    session = await api.signIn(c.deviceId);
    clientId = session.clientId;
  } catch (error) {
    if (error instanceof SimplyGoError && error.kind === "otp" && error.clientId) clientId = error.clientId;
    else if (error instanceof SimplyGoError && error.kind === "network") {
      await settle(db, c, otp, { otp: json({ ...otp, stale: true }) });
      throw new SimplyGoServiceError(502, `${error.message} Try again in a moment.`);
    } else {
      const err = traced(asSimplyGoError(error), otp.trace, api.trace);
      await giveUp(db, c, otp, err, now);
      const said = asServiceError(err, signInByOf(login.account));
      throw new SimplyGoServiceError(said.status, `${said.message}${keptText(c)}`);
    }
  }
  const next = newPending(c.userId, login, now, clientId, { restarts, trace: traceText(api.trace), session });
  await settle(db, c, otp, { otp: json(next), ...(session ? { ...FRESH, nextRunAt: now } : { nextRunAt: dueAt({ ...c, otp: json(next) as Prisma.JsonValue }, now) }) });
  return session ? "session" : "otp";
}

const asSimplyGoError = (error: unknown) => (error instanceof SimplyGoError ? error : new SimplyGoError("changed", "Fortuna couldn't read SimplyGo's answer."));

/** The error with the sign-in's whole trace as its shape. */
const traced = (err: SimplyGoError, ...parts: Array<string | string[] | undefined>) =>
  new SimplyGoError(err.kind, err.message, { ...(err.said ? { said: err.said } : {}), shape: traceText(...parts) || err.shape });

/**
 * The one-time code: checked with SimplyGo; taken, the card check follows and
 * the history is read at once (finishSignIn). A code that isn't taken can be
 * entered again, under the client id SimplyGo's answer gives if it gives one;
 * three give the sign-in up, and no other code is sent for them. A code whose
 * sign-in SimplyGo says is over (otpExpired) signs in afresh so a new code is
 * sent, and says so; a few of those in a row end it like wrong codes, never as a
 * refused password. Not reached, the code doesn't count as tried.
 */
export async function submitCode(userId: string, rawCode: unknown, deps: Deps = {}) {
  const db = deps.db ?? prisma;
  const now = deps.now ?? new Date();
  // A string all the way: a number would lose the leading zeros.
  const code = typeof rawCode === "string" ? rawCode.replace(/\s+/g, "") : "";
  const c = await expireOtp(db, await connectionOf(userId, db), now);
  const waiting = otpOf(c);
  const login = waiting && loginOf(c, waiting);
  const api = apiFor(login, deps);
  if (!waiting || !login || !api) throw new SimplyGoServiceError(409, "SimplyGo isn't waiting for a code.");
  const by = signInByOf(login.account);
  if (!/^\d{4,8}$/.test(code)) throw new SimplyGoServiceError(400, `The code is the 4 to 8 digits SimplyGo ${by === "mobile" ? "sent you by SMS" : "emailed you"}.`);
  const otp: Pending = { ...waiting, tries: waiting.tries + 1 };
  await settle(db, c, waiting, { otp: json(otp) });
  try {
    const session = await api.verify(c.deviceId, code, otp.clientId);
    const taken: Pending = { ...otp, login: sealLogin(userId, login), session: sealSession(userId, session), trace: traceText(otp.trace, api.trace) };
    await settle(db, c, otp, { otp: json(taken), ...FRESH, nextRunAt: now });
  } catch (error) {
    if (error instanceof SimplyGoServiceError) throw error;
    const err = traced(asSimplyGoError(error), otp.trace, api.trace);
    if (err.kind === "network") {
      await settle(db, c, otp, { otp: json({ ...waiting, trace: err.shape }) });
      throw new SimplyGoServiceError(502, `${err.message} Try again in a moment.`);
    }
    if (err.kind === "badCode" && otp.tries < MAX_CODES) {
      const clientId = (error as SimplyGoError).clientId ?? otp.clientId;
      await settle(db, c, otp, { otp: json({ ...otp, clientId, trace: err.shape }) });
      throw new SimplyGoServiceError(400, `${err.message}${err.said ? ` SimplyGo said: ${err.said}` : ""} Check it's the newest one and try again.`);
    }
    if (err.kind === "otpExpired" && now.getTime() - Date.parse(otp.since) >= EXPIRED_AT_ONCE_MS && (otp.restarts ?? 0) < MAX_RESTARTS) {
      if ((await signInAfresh(db, c, login, api, otp, now, (otp.restarts ?? 0) + 1)) === "otp") throw new SimplyGoServiceError(409, expiredCodeText(by));
      return finishSignIn(userId, deps);
    }
    const message =
      err.kind === "badCode"
        ? `SimplyGo didn't take ${MAX_CODES} codes.`
        : err.kind !== "otpExpired"
          ? err.message
          : otp.restarts
            ? "SimplyGo's sign-in for the code kept expiring."
            : `SimplyGo ended the sign-in before its code could be used${err.said ? ` ("${err.said}")` : ""}. It isn't your password, which SimplyGo took. Sign in again for a new code.`;
    await giveUp(db, c, otp, err, now, message);
    throw new SimplyGoServiceError(400, `${message}${keptText(c)}`);
  }
  return finishSignIn(userId, deps);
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
  const login = otp && loginOf(c, otp);
  const api = apiFor(login, deps);
  if (!otp || !login || !api) throw new SimplyGoServiceError(409, "SimplyGo isn't waiting for a code.");
  if (now.getTime() - Date.parse(otp.sent) < MINUTE) throw new SimplyGoServiceError(429, "Wait a minute before asking for another code.");
  if (signInGone(otp, now))
    return (await signInAfresh(db, c, login, api, otp, now, otp.restarts ?? 0)) === "session" ? finishSignIn(userId, deps) : simplygoStatus(userId, deps);
  try {
    await api.sendOtp(otp.clientId);
  } catch (error) {
    throw asServiceError(error, signInByOf(login.account));
  }
  const next = { ...otp, sent: now.toISOString(), until: new Date(now.getTime() + OTP_MINUTES * MINUTE).toISOString() };
  await settle(db, c, otp, { otp: json(next), nextRunAt: dueAt({ ...c, otp: json(next) as Prisma.JsonValue }, now, deps.random) });
  return simplygoStatus(userId, deps);
}

/** Forgets the email or number, password and session, and any sign-in under way. Cards, their links and the entries written stay. */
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
  const c = await expireOtp(db, await connectionOf(userId, db), now);
  if (globallyOff()) throw new SimplyGoServiceError(409, "SimplyGo is switched off on this Fortuna server.");
  if (!c.enabled) throw new SimplyGoServiceError(409, "The SimplyGo add-on is switched off.");
  if (c.stopped) throw new SimplyGoServiceError(409, "SimplyGo is stopped. Turn the kill switch off first.");
  if (otpOf(c)) throw new SimplyGoServiceError(409, "Enter SimplyGo's code first.");
  if (!c.email && !uncheckedOf(c)) throw new SimplyGoServiceError(409, "Sign in to SimplyGo first.");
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
  if (otpOf(c)) return skip("otp");
  if (!uncheckedOf(c) && (!c.email || !c.secret)) return skip("signed_out");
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
  /** signIn: what failed is a new sign-in's card check, and whether that sign-in is kept to check again. */
  | { status: "error"; kind: string; error: string; signIn?: "kept" | "dropped" };

async function takeLease(db: PrismaClient, userId: string, now: Date) {
  const taken = await db.simplyGoConnection.updateMany({
    where: { userId, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  return taken.count === 1;
}

const errorValue = (err: SimplyGoError, now: Date, message = err.message): Prisma.InputJsonValue => ({
  at: now.toISOString(),
  message,
  ...(err.said ? { said: err.said } : {}),
  ...(err.shape ? { shape: err.shape } : {}),
});

/**
 * The last step of a new sign-in (Pending.session): SimplyGo's card list, asked
 * with its session. Answered, the account, password and session switch together,
 * in one write, and the run goes on with them and that list. Refused (401 or
 * 403), or answered with something Fortuna can't read while there's a session to
 * go back to, the new sign-in is dropped and the active one stays. Not answered,
 * it's kept and checked again soon, without another code.
 */
async function checkSignIn(
  db: PrismaClient,
  c: SimplyGoConnection,
  pending: Pending,
  login: Login,
  api: SimplyGoApi,
  now: Date,
  random?: () => number,
): Promise<{ c: SimplyGoConnection; list: CardInfo[] } | { failed: RunResult }> {
  const session = openSession(c.userId, pending.session);
  try {
    if (!session) throw new SimplyGoError("session", "Fortuna couldn't open the new sign-in it kept.");
    const list = await api.cards(session, true);
    await settle(db, c, pending, {
      email: login.account,
      secret: json(sealCredential(c.userId, login.password, "simplygo-password")),
      session: json(pending.session),
      otp: Prisma.DbNull,
      ...FRESH,
      // The list kept may be another account's.
      cardsAt: null,
    });
    return { c: await connectionOf(c.userId, db), list };
  } catch (error) {
    if (!(error instanceof SimplyGoError)) throw error;
    const err = traced(error, pending.trace, api.trace);
    if (err.kind === "session" || (err.kind === "changed" && sessionOf(c))) {
      const how = err.kind === "session" ? "refused its card list" : "answered its card list in a way Fortuna can't read";
      const message = `SimplyGo took the sign-in but then ${how}, so it wasn't kept.${keptText(c) || " Sign in again."}`;
      await giveUp(db, c, pending, err, now, message);
      return { failed: { status: "error", kind: err.kind, error: message, signIn: "dropped" } };
    }
    const message = `SimplyGo took the sign-in, but its card list couldn't be checked. ${err.message} Fortuna keeps the sign-in, so no new code is needed.`;
    const network = err.kind === "network";
    const errors = network ? c.errors + 1 : c.errors;
    const notBefore = network ? new Date(now.getTime() + CHECK_BACKOFF[Math.min(errors, CHECK_BACKOFF.length) - 1]) : null;
    const pause = !network
      ? pauseValue(err.kind === "outdated" ? "outdated" : "changed", message, now)
      : errors >= MAX_ERRORS
        ? pauseValue("errors", `${err.message} ${errors} times in a row.`, now)
        : null;
    await settle(db, c, pending, {
      errors,
      notBefore,
      ...(pause ? { pause } : {}),
      lastCheckAt: now,
      lastError: errorValue(err, now, message),
      lastRun: { requests: api.count, failed: err.kind, at: now.toISOString() },
      nextRunAt: dueAt({ ...c, errors, notBefore, pause: (pause as Prisma.JsonValue) ?? c.pause }, now, random),
    });
    return { failed: { status: "error", kind: err.kind, error: message, signIn: "kept" } };
  }
}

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
  const unchecked = uncheckedOf(c);
  const login = unchecked ? loginOf(c, unchecked) : credentials(c);
  const api = apiFor(login, deps);
  if (!login || !api) return { status: "skipped", reason: "signed_out" };
  if (!(await takeLease(db, userId, now))) return { status: "busy" };
  const counts: RunCounts = { cards: 0, requests: 0, legs: 0, topUps: 0, unreadableTopUps: 0 };
  try {
    if (c.pause) c = await db.simplyGoConnection.update({ where: { userId }, data: { pause: Prisma.DbNull } });
    let list: CardInfo[] | undefined;
    if (unchecked) {
      const checked = await checkSignIn(db, c, unchecked, login, api, now, deps.random);
      if ("failed" in checked) return checked.failed;
      ({ c, list } = checked);
    }
    const session = { s: sessionOf(c) ?? (await signInAgain(db, c, api)) };
    const cards = await cardList(db, c, api, session, now, list);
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
    return failed(db, c, error, now, deps.random, api.count, api.trace);
  } finally {
    await db.simplyGoConnection.update({ where: { userId }, data: { leaseUntil: null } }).catch(() => undefined);
  }
}

async function signInAgain(db: PrismaClient, c: SimplyGoConnection, api: SimplyGoApi) {
  const session = await api.signIn(c.deviceId);
  await db.simplyGoConnection.updateMany({ where: sameLogin(c), data: { session: json(sealSession(c.userId, session)) } });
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
        await db.simplyGoConnection.updateMany({ where: sameLogin(c), data: { session: json(sealSession(c.userId, fresh)) } });
      } catch (r) {
        if (!(r instanceof SimplyGoError) || r.kind === "network") throw r;
      }
    }
    if (!fresh) {
      await db.simplyGoConnection.updateMany({ where: sameLogin(c), data: { session: Prisma.DbNull } });
      if (api.count >= MAX_REQUESTS - 1) throw e;
      fresh = await signInAgain(db, c, api);
    }
    session.s = fresh;
    if (api.count >= MAX_REQUESTS) throw e;
    return call(fresh);
  }
}

/** The cards to read: SimplyGo's list (asked again after a day, or the one a new sign-in's check just got), kept with their links; excluded ones aren't read. */
async function cardList(db: PrismaClient, c: SimplyGoConnection, api: SimplyGoApi, session: { s: Session }, now: Date, known?: CardInfo[]): Promise<CardInfo[]> {
  const userId = c.userId;
  if (known || !c.cardsAt || now.getTime() - c.cardsAt.getTime() >= CARDS_TTL) {
    const list = known ?? (await withSession(db, c, api, session, (s) => api.cards(s)));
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
  began: SimplyGoConnection,
  error: unknown,
  now: Date,
  random: (() => number) | undefined,
  requests: number,
  trace: string[] = [],
): Promise<RunResult> {
  // The sign-in this run was for was replaced meanwhile: nothing of it is written.
  if (error instanceof SimplyGoServiceError) return { status: "error", kind: "replaced", error: error.message };
  const err = asSimplyGoError(error);
  const userId = began.userId;
  if (!(error instanceof SimplyGoError)) console.error("SimplyGo run failed:", (error as Error)?.name, (error as Error)?.message?.slice(0, 200));
  const c = await connectionOf(userId, db);
  if (err.kind === "otp" && err.clientId) {
    const login = credentials(began);
    // Not over a sign-in the user has begun meanwhile.
    if (login)
      await db.simplyGoConnection.updateMany({
        where: { ...sameLogin(began), otp: { equals: Prisma.DbNull } },
        data: { otp: json(newPending(userId, login, now, err.clientId, { trace: traceText(trace) })), session: Prisma.DbNull, nextRunAt: null },
      });
    return { status: "otp" };
  }
  const base = { lastCheckAt: now, lastError: errorValue(err, now), lastRun: { requests, failed: err.kind, at: now.toISOString() } as Prisma.InputJsonValue };
  if (err.kind === "network" || err.kind === "session") {
    const errors = c.errors + 1;
    const notBefore = new Date(now.getTime() + ERROR_BACKOFF[Math.min(errors, ERROR_BACKOFF.length) - 1]);
    const pause = errors >= MAX_ERRORS ? pauseValue("errors", `${err.message} ${errors} times in a row.`, now) : undefined;
    const next = { ...c, errors, notBefore, pause: pause ?? c.pause } as SimplyGoConnection;
    await db.simplyGoConnection.updateMany({
      where: sameLogin(began),
      data: { ...base, errors, notBefore, ...(pause ? { pause } : {}), nextRunAt: dueAt(next, now, random) },
    });
    return { status: "error", kind: err.kind, error: err.message };
  }
  const reason: PauseReason = err.kind === "login" ? "login" : err.kind === "outdated" ? "outdated" : "changed";
  const pause = pauseValue(reason, err.message, now);
  await db.simplyGoConnection.updateMany({
    where: sameLogin(began),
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

