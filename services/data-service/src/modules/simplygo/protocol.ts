import { createHash } from "node:crypto";
import { signInByOf } from "./account";

/**
 * SimplyGo's own API, as the SimplyGo 9.32.0 app uses it (decompiled in
 * twee-e3f6, ported from twee's server/src/simplygo-history.ts in fortu-ef11;
 * confirmed live on 15 Dec 2026: a sign-in with an emailed code, then 7 legs
 * over 2 days). Pure apart from SimplyGoApi's fetch, which tests replace.
 *
 * EZ-Link's BFF is signed in to with the account's email and password
 * (v2/users/login). A device SimplyGo doesn't know gets E412 (or E451) with the
 * account's client id: a one-time code is emailed (v1/email-otp) and signed in
 * with (v1/users/authentication, pin_code). Every request carries the
 * session's X-AUTH-TOKEN and X-CLIENT-ID beside the app's own X-APP-* headers
 * (RefreshTokenInterceptor); a 401 is refreshed at v1/user/refresh_token, and
 * failing that signed in again (a known device needs no code). There is no app
 * key: the 2021 "amx" signer is still in the APK, but nothing calls it and the
 * gateway refuses it.
 *
 * v2/cards lists the cards (CardEntity: can, type, masked_pan); only ABT
 * (SimplyGo EZ-Link) and EMV (bank) cards have this history.
 * v5/{abt|emv}/{can}/transactions (start_date, end_date as yyyyMMdd; an ABT card
 * also sends back card_created_date, last_txn_date, tokenized_date and
 * fetch_all) answers transactions_by_date: each day's journeys with their legs
 * in trips (TransactionTripV5: entry_location_name, exit_location_name,
 * entry_transaction_date, exit_transaction_date, bus_service_no,
 * transaction_type, fare), and next_query_detail for the next page. Answers
 * are EZ-Link's envelope {code, message, data, error}.
 *
 * Shapes beyond the app's models weren't all seen live, so reading is
 * tolerant, and an answer it can't read is a SimplyGoError "changed" carrying
 * the answer's shape (keys and value types, never values). Nothing here logs.
 *
 * The BFF turns away app versions older than its minimum with a 400 ("A newer
 * version of the app is available…", seen 19 Dec 2026 when 9.32.0 stopped
 * being taken). That answer is "outdated": the App Store's current version is
 * looked up (Apple's public lookup API), and the request sent once more with
 * it when it's newer; later requests in this process send it too.
 *
 * 22 Dec 2026, the first code sign-in since 9.34.0 was sent: v2/users/login
 * answered E412 and the code was emailed as before, but v1/users/authentication
 * answered 401 "Your session has expired, please log in again." 14 seconds
 * later. The 9.34 app's sign-in couldn't be compared (its APK wasn't fetched),
 * so each sign-in request leaves a trace (endpoint, status, the answer's shape,
 * its header and cookie names; never a value) that Fortuna keeps with the
 * failure, to show what the newer BFF answers.
 *
 * Signing in with a mobile number (fortu-9247) follows 9.32.0's
 * TfaLoginPresenterV2.sendOTP: the same v2/users/login and
 * v1/users/authentication with the number as mobile_or_email, the code asked
 * for at v1/mobile-otp (an SMS) instead of v1/email-otp. Not seen live yet, and
 * it may end at the same 401; see also ENDPOINTS.loginWithCodeV2.
 */

// ── Requests ──────────────────────────────────────────────────────────────

/** EZ-Link's BFF (RemoteDataSourceModule's base URL in 9.32.0). */
export const API_URL = "https://simplygobff.ezlink.com.sg/";
/** The X-APP-VERSION sent unless SIMPLYGO_APP_VERSION says otherwise, or the App Store has a newer one (latestAppVersion). */
export const APP_VERSION = "9.34.0";
export const ENDPOINTS = {
  login: "v2/users/login",
  loginWithCode: "v1/users/authentication",
  /**
   * A GUESS, not seen in any version of the app: v2/users/login has a v2, so the
   * code step may have moved there too. Tried once, only after loginWithCode's
   * generic "session has expired" 401 (SimplyGoApi.verify).
   */
  loginWithCodeV2: "v2/users/authentication",
  sendCode: "v1/email-otp",
  /** OtpApi.sendMobileOtp: the code by SMS, for a sign-in with a mobile number. */
  sendMobileCode: "v1/mobile-otp",
  refresh: "v1/user/refresh_token",
  cards: "v2/cards",
  trips: (kind: CardKind, ref: string) => `v5/${kind}/${encodeURIComponent(ref)}/transactions`,
} as const;
/** The requests of a sign-in, whose answers are traced (traceOf). */
const SIGN_IN_ENDPOINTS = new Set<string>([ENDPOINTS.login, ENDPOINTS.loginWithCode, ENDPOINTS.loginWithCodeV2, ENDPOINTS.sendCode, ENDPOINTS.sendMobileCode]);
/** What Fortuna says it is, where the app sends Build.MANUFACTURER and MODEL. */
export const DEVICE_NAME = "Fortuna server";
const OS_VERSION = "Android 14 ( API 34)";

/** The account's session: the tokens a sign-in gives, kept sealed. */
export interface Session {
  token: string;
  refresh: string;
  clientId: string;
}

/**
 * The headers RefreshTokenInterceptor puts on every request, in its order:
 * the session's token and client id (empty before a sign-in, the client id
 * alone while a code is waited for), then the app's type, version and device.
 */
export function appHeaders(o: { appVersion: string; token?: string; clientId?: string; userAgent?: string }): Record<string, string> {
  return {
    "content-type": "application/json",
    accept: "application/json,image/*",
    "x-auth-token": o.token ?? "",
    "x-client-id": o.clientId ?? "",
    "x-app-type": "ANDROID",
    "x-app-version": o.appVersion,
    "x-device-model": DEVICE_NAME,
    "x-os-version": OS_VERSION,
    ...(o.userAgent ? { "user-agent": o.userAgent } : {}),
  };
}

// ── Answers ───────────────────────────────────────────────────────────────

export type ErrorKind =
  /** Not reached, or busy (5xx, 429): tried again after a backoff. */
  | "network"
  /** The sign-in was refused at v2/users/login (wrong email or password, a locked account). */
  | "login"
  /** The session isn't taken any more: refreshed, or signed in again. */
  | "session"
  /** A one-time code is asked for. */
  | "otp"
  /** A code that wasn't taken. */
  | "badCode"
  /**
   * The code step's sign-in is gone on SimplyGo's side (a 401 at
   * v1/users/authentication, "Your session has expired, please log in again."):
   * not the password, which v2/users/login already took. Signed in afresh, a
   * new code is emailed.
   */
  | "otpExpired"
  /** SimplyGo wants a newer app version than Fortuna sent (its forced-update 400). */
  | "outdated"
  /** An answer Fortuna can't read: SimplyGo changed its API. */
  | "changed";

export class SimplyGoError extends Error {
  readonly kind: ErrorKind;
  /** The answer's shape (keys and value types, no values) when it couldn't be read. */
  readonly shape?: string;
  /** What SimplyGo's own answer said, cut short (never echoes what was sent). */
  readonly said?: string;
  /** otp: the account's client id the code is sent and checked under (E412's data). */
  readonly clientId?: string;
  /** otpExpired: the generic answer (401, no code, "Your session has expired…"), which doesn't say the code was looked at. */
  readonly generic?: boolean;
  constructor(kind: ErrorKind, message: string, extra: { shape?: string; said?: string; clientId?: string; generic?: boolean } = {}) {
    super(message);
    this.kind = kind;
    if (extra.shape) this.shape = extra.shape;
    if (extra.said) this.said = extra.said;
    if (extra.clientId) this.clientId = extra.clientId;
    if (extra.generic) this.generic = true;
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** What an answer looks like, without what it says: `{status_code:number,data:[{CAN:string,…}]}`, cut at 600 characters. */
export function shapeOf(v: unknown, depth = 0): string {
  const s = (() => {
    if (Array.isArray(v)) return v.length ? `[${shapeOf(v[0], depth + 1)}${v.length > 1 ? `,…×${v.length}` : ""}]` : "[]";
    if (isObj(v)) {
      if (depth > 3) return "{…}";
      return `{${Object.keys(v).map((k) => `${k}:${shapeOf(v[k], depth + 1)}`).join(",")}}`;
    }
    return v === null ? "null" : typeof v;
  })();
  return depth === 0 && s.length > 600 ? `${s.slice(0, 597)}…` : s;
}

/** A key of an object by any of the names (case and _ ignored). */
function pick(o: Obj, ...names: string[]): unknown {
  const want = new Set(names.map((n) => n.toLowerCase().replace(/_/g, "")));
  for (const [k, v] of Object.entries(o)) if (want.has(k.toLowerCase().replace(/_/g, ""))) return v;
  return undefined;
}
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);

/** EZ-Link's codes for "this account needs a one-time code" (TfaLoginPresenterV2: E412, and E451 for an email sign-in only). */
const codeNeeded = (code: string, mobile: boolean) => code === "E412" || (code === "E451" && !mobile);
/** A phone number in what SimplyGo says ("sent to +65 9123 4567"): never kept. */
const PHONE = /\+?\d[\d -]{6,}\d/g;
/** A request the BFF couldn't take as sent ("Api Request Error: fields … require not empty"): Fortuna sends the wrong shape. */
const BAD_REQUEST = /api request error|require not empty|invalid request/i;
/** The BFF's forced update: "A newer version of the app is available. To continue using this service, please update to the latest version and try again." */
export const FORCED_UPDATE = /newer version of the app|update to the latest version/i;
/** A 401 at the code step that's plainly about the code itself ("Invalid OTP."); any other 401 there is the pending sign-in gone. */
const BAD_CODE = /\b(otp|code|pin)\b.*\b(invalid|incorrect|wrong|mismatch|not match)|\b(invalid|incorrect|wrong)\b.*\b(otp|code|pin)\b/i;
const SESSION_EXPIRED = /session (has )?expired|expired session|log ?in again/i;

/**
 * An answer: EZ-Link's envelope `{code, message, data, error}` (remote/Response;
 * `status_code`/`status_text` taken too). A 2xx gives its data; anything else
 * is a SimplyGoError told apart by who's asking and EZ-Link's code (mobile: the
 * sign-in is with a mobile number).
 */
export function readAnswer(status: number, json: unknown, during: "signIn" | "otp" | "call", mobile = false): unknown {
  if (!isObj(json)) throw new SimplyGoError("changed", `SimplyGo answered ${status} with something Fortuna doesn't know.`, { shape: shapeOf(json) });
  if (status >= 200 && status < 300) {
    if (!("data" in json)) throw new SimplyGoError("changed", "SimplyGo's answer isn't the envelope Fortuna knows.", { shape: shapeOf(json) });
    return json.data;
  }
  const code = text(pick(json, "code", "status_code")) ?? "";
  const said = (text(pick(json, "message", "status_text")) ?? "").replace(PHONE, "•••").slice(0, 200);
  const extra = said ? { said } : {};
  if (FORCED_UPDATE.test(said)) throw new SimplyGoError("outdated", "SimplyGo needs a newer app version.", extra);
  if (status === 400 && BAD_REQUEST.test(said)) throw new SimplyGoError("changed", "SimplyGo didn't take Fortuna's request as sent.", extra);
  if (during === "signIn") {
    if (codeNeeded(code, mobile)) {
      const clientId = text(json.data);
      if (!clientId) throw new SimplyGoError("changed", "SimplyGo asks for a code but gives no account id Fortuna knows.", { shape: shapeOf(json) });
      throw new SimplyGoError("otp", "SimplyGo asks for a one-time code.", { clientId });
    }
    throw new SimplyGoError("login", `SimplyGo refused the sign-in (${status}${code ? ` ${code}` : ""}).`, extra);
  }
  if (during === "otp") {
    // 22 Dec 2026: a code for a sign-in SimplyGo had dropped got 401 "Your session has expired, please log in again."
    if (status === 401 && (SESSION_EXPIRED.test(said) || !BAD_CODE.test(said)))
      throw new SimplyGoError("otpExpired", "SimplyGo's sign-in for that code has expired.", { ...extra, generic: !code && SESSION_EXPIRED.test(said) });
    throw new SimplyGoError("badCode", "SimplyGo didn't take that code.", extra);
  }
  if (status === 401 || status === 403) throw new SimplyGoError("session", `SimplyGo answered ${status}.`, extra);
  throw new SimplyGoError("changed", `SimplyGo answered ${status}${code ? ` (${code})` : ""}.`, { ...extra, shape: shapeOf(json) });
}

/** A sign-in's data (UserEntity) → the session, or null when it has no tokens. */
export function sessionOf(data: unknown): Session | null {
  if (!isObj(data)) return null;
  const token = text(pick(data, "access_token"));
  const refresh = text(pick(data, "refresh_token")) ?? "";
  const clientId = text(pick(data, "client_id"));
  return token && clientId ? { token, refresh, clientId } : null;
}

/** The kinds of card whose journeys v5 serves the same way: account-based (SimplyGo EZ-Link) and bank cards. */
export type CardKind = "abt" | "emv";

/** A card as the history names it: its CAN and the masked card number (either may be missing). */
export interface Card {
  can: string | null;
  maskedPan: string | null;
}

export interface CardInfo {
  /** What v5's history is asked by: the card's `can` (a bank card's LTA token). */
  id: string;
  kind: CardKind;
  /** For an account-based card, as the app sends them back: created_at, last_txn_at, tokenized_date (yyyyMMdd). */
  created?: string;
  lastTxn?: string;
  tokenized?: string;
  card: Card;
}

/**
 * v2/cards' data (CardResponse: success, failed, allCards; a bare list taken
 * too) → the cards with a history v5 serves (type ABT or EMV). Concession and
 * other cards are left out; a card without a can is an API Fortuna doesn't know.
 */
export function parseCards(data: unknown): CardInfo[] {
  const list = Array.isArray(data) ? data : isObj(data) ? (pick(data, "allCards") ?? pick(data, "success") ?? null) : null;
  if (!Array.isArray(list)) throw new SimplyGoError("changed", "SimplyGo's card list isn't a list.", { shape: shapeOf(data) });
  const cards: CardInfo[] = [];
  for (const c of list) {
    const kind = isObj(c) ? text(pick(c, "type"))?.toLowerCase() : null;
    if (kind !== "abt" && kind !== "emv") continue;
    const o = c as Obj;
    const id = text(pick(o, "can"));
    if (!id) throw new SimplyGoError("changed", "A card in SimplyGo's list has no can Fortuna knows.", { shape: shapeOf(data) });
    const tokenized = text(pick(o, "tokenized_date"));
    cards.push({
      id,
      kind,
      ...(text(pick(o, "created_at")) ? { created: text(pick(o, "created_at"))! } : {}),
      ...(text(pick(o, "last_txn_at")) ? { lastTxn: text(pick(o, "last_txn_at"))! } : {}),
      // CardEntity's tokenized_date is ddMMyyyy; the request wants yyyyMMdd (MonthlyTransactionViewModel).
      ...(tokenized && /^\d{8}$/.test(tokenized) ? { tokenized: `${tokenized.slice(4)}${tokenized.slice(2, 4)}${tokenized.slice(0, 2)}` } : {}),
      card: { can: kind === "abt" ? id : null, maskedPan: text(pick(o, "masked_pan", "MaskedPan")) },
    });
  }
  return cards;
}

/** The last 4 digits a card shows: a bank card's masked number, an EZ-Link card's CAN. */
export function last4Of(card: { kind: CardKind; maskedPan: string | null; can?: string | null; ref: string }) {
  const digits = (card.kind === "emv" ? card.maskedPan ?? "" : card.can ?? card.ref).replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

// ── Times ─────────────────────────────────────────────────────────────────

const SGT = 8 * 3_600_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
interface When {
  ms?: number;
  date?: [number, number, number];
  time?: [number, number, number];
}

/** A date, a time or both, as the API may give them: /Date(ms)/, ISO, d-m-y, d/m/y, "14 Dec 2026", "6:11 PM", epoch. Singapore time unless it says otherwise. */
export function parseWhen(v: unknown): When | null {
  if (typeof v === "number" && Number.isFinite(v)) return v > 1e12 ? { ms: v } : v > 1e9 ? { ms: v * 1000 } : null;
  if (typeof v !== "string" || !v.trim()) return null;
  const s = v.trim();
  const net = /^\/Date\((-?\d+)([+-]\d{4})?\)\/$/.exec(s);
  if (net) return { ms: Number(net[1]) };
  if (/^\d{12,13}$/.test(s)) return { ms: Number(s) };
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(s);
  if (iso) {
    const date: [number, number, number] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    if (iso[4] === undefined) return { date };
    const time: [number, number, number] = [Number(iso[4]), Number(iso[5]), Number(iso[6] ?? 0)];
    if (iso[7])
      return {
        ms: Date.parse(
          `${iso[1]}-${iso[2]}-${iso[3]}T${String(time[0]).padStart(2, "0")}:${iso[5]}:${String(time[2]).padStart(2, "0")}${iso[7] === "Z" ? "Z" : iso[7].replace(/^([+-]\d{2})(\d{2})$/, "$1:$2")}`,
        ),
      };
    return { date, time };
  }
  let date: [number, number, number] | undefined;
  let rest = s;
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b[,\s]*/.exec(s);
  const dMy = /^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ -,]+(\d{4})\b[,\s]*/.exec(s);
  if (dmy) {
    date = [Number(dmy[3]), Number(dmy[2]), Number(dmy[1])];
    rest = s.slice(dmy[0].length);
  } else if (dMy && MONTHS.includes(dMy[2].toLowerCase())) {
    date = [Number(dMy[3]), MONTHS.indexOf(dMy[2].toLowerCase()) + 1, Number(dMy[1])];
    rest = s.slice(dMy[0].length);
  }
  const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(rest.trim());
  let time: [number, number, number] | undefined;
  if (t) {
    let h = Number(t[1]);
    if (t[4]) h = (h % 12) + (/p/i.test(t[4]) ? 12 : 0);
    time = [h, Number(t[2]), Number(t[3] ?? 0)];
  } else if (rest.trim()) return null;
  if (!date && !time) return null;
  if (date && (date[1] < 1 || date[1] > 12 || date[2] < 1 || date[2] > 31)) return null;
  if (time && (time[0] > 23 || time[1] > 59 || time[2] > 59)) return null;
  return { ...(date ? { date } : {}), ...(time ? { time } : {}) };
}

/** A date and a time (each from wherever it was given) as epoch ms in Singapore time. */
function combine(w: When | null, date: [number, number, number] | undefined): number | null {
  if (!w) return null;
  if (w.ms !== undefined) return w.ms;
  const d = w.date ?? date;
  if (!d || !w.time) return null;
  return Date.UTC(d[0], d[1] - 1, d[2], w.time[0], w.time[1], w.time[2]) - SGT;
}

// ── Legs ──────────────────────────────────────────────────────────────────

/** A leg as SimplyGo's journey history (a leg of v5's transactions, TransactionTripV5) gives it. */
export interface HistoryLeg {
  /** Stable for the same leg in every read: a hash of what it says (historyKeyOf), the same as twee's. */
  key: string;
  /** Tapping in and out, epoch ms; one may be missing. */
  start: number | null;
  end: number | null;
  mode: "bus" | "train";
  line: string | null;
  from: string;
  to: string;
  fareCents: number;
  card: Card;
}

/** An EZ-Link card's top-up, as its history may list it beside the journeys. */
export interface HistoryTopUp {
  key: string;
  at: number;
  amountCents: number;
  /** What the history calls it ("Top Up", "Auto Top-up"…). */
  label: string;
  card: Card;
}

const FARE_KEYS = ["TravelAmount", "Fare", "FareAmount", "TripAmount"];
const START_TIME = /^(entry|start|board|tapin|tap_in|from)\w*(date|time)\w*$|^(date|time)\w*(entry|start|board|tapin)$/i;
const END_TIME = /^(exit|end|alight|tapout|tap_out)\w*(date|time)\w*$|^(date|time)\w*(exit|end|alight|tapout)$/i;
const ANY_DATE = /date|time/i;

/** Where a ride starts and ends: v5's entry and exit locations (TransactionTripV5), or the older app's stop and station names. */
const FROM_KEYS = ["entry_location_name", "BoardingBusStopName", "BoardingTrainStnName"];
const TO_KEYS = ["exit_location_name", "AlightingBusStopName", "AlightingTrainStnName"];
const SERVICE_KEYS = ["bus_service_no", "ServiceNo"];

/** Whether an object is a leg (a ride): a fare, and a stop, station or bus service (a top-up or a purchase has none). */
function looksLikeLeg(o: Obj): boolean {
  const fare = pick(o, ...FARE_KEYS);
  return fare !== undefined && fare !== null && [...FROM_KEYS, ...TO_KEYS, ...SERVICE_KEYS].some((k) => text(pick(o, k)) !== null);
}

/** A leg, and not a journey that names its own fare and first stop beside a list of its legs. */
function isLeg(o: Obj): boolean {
  return looksLikeLeg(o) && !Object.values(o).some((v) => Array.isArray(v) && v.some((x) => isObj(x) && looksLikeLeg(x)));
}

/** The cents of a fare: 1.28, "1.28", "$1.28", "-1.28". */
function centsOf(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.replace(/[$,\s]|SGD/gi, "") : "";
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Math.abs(Number(s)) * 100);
}

/** The times in an object: start and end by name, else any date or time as the end; a date alone, for its legs. */
function timesOf(o: Obj): { start: When | null; end: When | null; date?: [number, number, number] } {
  let start: When | null = null;
  let end: When | null = null;
  let other: When | null = null;
  let date: [number, number, number] | undefined;
  for (const [k, v] of Object.entries(o)) {
    if (!ANY_DATE.test(k) || isObj(v) || Array.isArray(v)) continue;
    const w = parseWhen(v);
    if (!w) continue;
    if (w.date && !w.time && w.ms === undefined) date ??= w.date;
    if (START_TIME.test(k)) start ??= w;
    else if (END_TIME.test(k)) end ??= w;
    else other ??= w;
  }
  if (!start && !end && other && (other.time || other.ms !== undefined)) end = other;
  return { start, end, ...(date ? { date } : {}) };
}

/**
 * A leg's own key: a hash of what it says, the same in every read. Byte for
 * byte twee's, so the journeys twee wrote (simplygo:history:<key>) are found.
 */
export function historyKeyOf(l: Omit<HistoryLeg, "key">, cardId: string): string {
  const card = l.card.can ?? l.card.maskedPan ?? cardId;
  return createHash("sha256").update(JSON.stringify([card, l.start, l.end, l.mode, l.line, l.from, l.to, l.fareCents])).digest("hex").slice(0, 20);
}

/**
 * v5's transactions (`transactions_by_date: [{date, transactions: [{…journey,
 * trips: [legs]}]}]`) → the legs in them, wherever they sit (a journey with its
 * legs, or a ride alone): every object with a fare and a stop, station or bus
 * service, with the times and date of the journey around it when it has none
 * of its own, and the card that was asked about. Top-ups and purchases (no
 * stop) aren't legs. A leg whose time or fare can't be read means the API
 * changed: nothing of the answer is used.
 */
export function parseTrips(data: unknown, card: CardInfo): HistoryLeg[] {
  if (!Array.isArray(data) && !isObj(data)) {
    if (data === null) return [];
    throw new SimplyGoError("changed", "SimplyGo's journey history isn't a list.", { shape: shapeOf(data) });
  }
  const legs: HistoryLeg[] = [];
  const seen = new Map<string, number>();
  const walk = (v: unknown, around: { date?: [number, number, number]; start: When | null; end: When | null }) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, around));
    if (!isObj(v)) return;
    const t = timesOf(v);
    const here = { date: t.date ?? around.date, start: t.start, end: t.end };
    if (!isLeg(v)) {
      for (const x of Object.values(v)) if (Array.isArray(x) || isObj(x)) walk(x, { ...here, start: t.start ?? around.start, end: t.end ?? around.end });
      return;
    }
    const leg = legOf(v, here, around, card);
    const n = (seen.get(leg.key) ?? 0) + 1;
    seen.set(leg.key, n);
    legs.push(n > 1 ? { ...leg, key: `${leg.key}-${n}` } : leg);
  };
  walk(data, { start: null, end: null });
  return legs;
}

function legOf(
  o: Obj,
  here: { date?: [number, number, number]; start: When | null; end: When | null },
  around: { date?: [number, number, number]; start: When | null; end: When | null },
  info: CardInfo,
): HistoryLeg {
  const fareCents = centsOf(pick(o, ...FARE_KEYS));
  const start = combine(here.start, here.date) ?? (here.start || here.end ? null : combine(around.start, here.date));
  const end = combine(here.end, here.date) ?? (here.start || here.end ? null : combine(around.end, here.date));
  if (fareCents === null || (start === null && end === null)) {
    throw new SimplyGoError(
      "changed",
      fareCents === null ? "A leg's fare in SimplyGo's history can't be read." : "A leg's time in SimplyGo's history can't be read.",
      { shape: shapeOf(o) },
    );
  }
  const service = text(pick(o, ...SERVICE_KEYS));
  const modeText = text(pick(o, "transaction_type", "ModeOfTransport", "Mode", "TransportMode")) ?? "";
  const busStops = [text(pick(o, "BoardingBusStopName")), text(pick(o, "AlightingBusStopName"))];
  const mode: HistoryLeg["mode"] = /bus/i.test(modeText)
    ? "bus"
    : /rail|mrt|lrt|train|rts/i.test(modeText)
      ? "train"
      : service || busStops.some(Boolean)
        ? "bus"
        : "train";
  const first = (keys: string[]) => keys.map((k) => text(pick(o, k))).find((x) => x !== null) ?? null;
  const from = first(mode === "bus" ? FROM_KEYS : [FROM_KEYS[0], FROM_KEYS[2], FROM_KEYS[1]]);
  const to = first(mode === "bus" ? TO_KEYS : [TO_KEYS[0], TO_KEYS[2], TO_KEYS[1]]);
  const leg = {
    start,
    end,
    mode,
    line: mode === "bus" ? (service ?? null) : null,
    from: from ?? "?",
    to: to ?? "(no tap-out)",
    fareCents,
    card: info.card,
  };
  return { key: historyKeyOf(leg, info.id), ...leg };
}

const TOP_UP = /top[\s_-]?up|reload|add[\s_-]?value/i;
const TOP_UP_AMOUNT_KEYS = ["topup_amount", "top_up_amount", "txn_amount", "transaction_amount", "amount", "value", "fare"];

/**
 * The top-ups an EZ-Link card's history lists beside its journeys: objects that
 * aren't legs, whose type or name says top-up, with an amount and a time.
 * Their shape wasn't seen live; one that can't be read is left out (counted)
 * rather than stopping the journeys, since the bank's charge can still say it.
 */
export function parseTopUps(data: unknown, card: CardInfo): { topUps: HistoryTopUp[]; unreadable: number } {
  const topUps: HistoryTopUp[] = [];
  let unreadable = 0;
  const seen = new Map<string, number>();
  const walk = (v: unknown, date: [number, number, number] | undefined) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, date));
    if (!isObj(v)) return;
    const t = timesOf(v);
    const day = t.date ?? date;
    if (!looksLikeLeg(v)) {
      const label = [pick(v, "type"), pick(v, "transaction_type"), pick(v, "txn_type"), pick(v, "description"), pick(v, "title")]
        .map(text)
        .find((value) => value && TOP_UP.test(value));
      if (label) {
        const amountCents = TOP_UP_AMOUNT_KEYS.map((key) => centsOf(pick(v, key))).find((value) => value != null && value > 0) ?? null;
        const at = combine(t.end ?? t.start, day);
        if (amountCents == null || at == null) unreadable++;
        else {
          const key = createHash("sha256").update(JSON.stringify(["topup", card.id, at, amountCents, label])).digest("hex").slice(0, 20);
          const n = (seen.get(key) ?? 0) + 1;
          seen.set(key, n);
          topUps.push({ key: n > 1 ? `${key}-${n}` : key, at, amountCents, label, card: card.card });
        }
        return;
      }
    }
    for (const x of Object.values(v)) if (Array.isArray(x) || isObj(x)) walk(x, day);
  };
  if (Array.isArray(data) || isObj(data)) walk(data, undefined);
  return { topUps, unreadable };
}

/**
 * The next page of a card's history, when the answer names one
 * (next_query_detail) that differs from what was asked and still overlaps the
 * days read; null when there's no more.
 */
export function nextPageOf(data: unknown, asked: Obj, from: string): Obj | null {
  if (!isObj(data)) return null;
  const next = pick(data, "next_query_detail");
  if (!isObj(next)) return null;
  const start = text(pick(next, "start_date"));
  const end = text(pick(next, "end_date"));
  if (!start || !end || !/^\d{8}$/.test(start) || !/^\d{8}$/.test(end)) return null;
  // The same request again (in any key order) would only read the same page.
  if (Object.entries(next).every(([key, value]) => JSON.stringify(asked[key]) === JSON.stringify(value))) return null;
  if (end < from) return null;
  return { ...asked, ...next };
}

// ── The client ────────────────────────────────────────────────────────────

export interface SimplyGoConfig {
  /** An email, or a mobile number as +65XXXXXXXX (account.ts). */
  account: string;
  password: string;
  /** API_URL unless SIMPLYGO_API_URL moves it. */
  apiUrl: string;
  /** X-APP-VERSION: the app version Fortuna says it is at least (SIMPLYGO_APP_VERSION, else APP_VERSION); a newer one from the App Store after a forced update. */
  appVersion: string;
  /** SIMPLYGO_USER_AGENT; unset, Node's own (the app's OkHttp sends okhttp/4.10.0). */
  userAgent?: string;
}

/** The API's address and version from the environment: SIMPLYGO_API_URL (https only), SIMPLYGO_APP_VERSION, SIMPLYGO_USER_AGENT. */
export function apiSettings(env: NodeJS.ProcessEnv = process.env): Omit<SimplyGoConfig, "account" | "password"> {
  const apiUrl = (env.SIMPLYGO_API_URL?.trim() || API_URL).replace(/\/?$/, "/");
  if (!/^https:\/\//.test(apiUrl)) throw new Error("SIMPLYGO_API_URL must be https.");
  const userAgent = env.SIMPLYGO_USER_AGENT?.trim();
  return { apiUrl, appVersion: env.SIMPLYGO_APP_VERSION?.trim() || APP_VERSION, ...(userAgent ? { userAgent } : {}) };
}

const TIMEOUT_MS = 20_000;
const MAX_TEXT = 1_000_000;

export type Fetch = typeof fetch;

// ── The app's version ─────────────────────────────────────────────────────

/** Apple's public lookup of the SimplyGo app (App Store id 667933103) in Singapore's store: results[0].version. */
export const APP_STORE_LOOKUP = "https://itunes.apple.com/lookup?id=667933103&country=sg";
const LOOKUP_TIMEOUT_MS = 10_000;
const VERSION = /^\d{1,4}(\.\d{1,4}){1,3}$/;

/** -1, 0 or 1 as version a is older than, the same as or newer than b ("9.34.0" > "9.33.1"; missing parts are 0). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** The SimplyGo app's current version on the App Store, or null when it can't be had or doesn't look like a version. */
export async function latestAppVersion(fetchFn: Fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchFn(APP_STORE_LOOKUP, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    if (!res.ok) return null;
    const raw = await res.text();
    if (raw.length > MAX_TEXT) return null;
    const json: unknown = JSON.parse(raw);
    const first = isObj(json) && Array.isArray(json.results) ? json.results[0] : null;
    const version = isObj(first) ? text(first.version) : null;
    return version && VERSION.test(version) ? version : null;
  } catch {
    return null;
  }
}

/** A newer version than the configured one, learned from the App Store after a forced update; kept for this process. */
let learnedVersion: string | null = null;

/** The version to send: the configured one (SIMPLYGO_APP_VERSION or APP_VERSION), or a newer one learned since; never older. */
export function appVersionFor(configured: string): string {
  return learnedVersion && compareVersions(learnedVersion, configured) > 0 ? learnedVersion : configured;
}

/** Forgets the learned version (tests). */
export function forgetLearnedVersion() {
  learnedVersion = null;
}

const outdated = (e: SimplyGoError, version: string) =>
  new SimplyGoError("outdated", `SimplyGo needs a newer app version than ${version}; Fortuna will retry.`, e.said ? { said: e.said } : {});

/**
 * One request's trace, for a failed sign-in: `v2/users/login 400 {code:string,…} headers[…] cookies[…]`.
 * Names and shapes only: no header, cookie or body value (and no long number or
 * address, should an answer ever use one as a key).
 */
export function traceOf(endpoint: string, res: Response, json: unknown) {
  const headers = [...res.headers.keys()].filter((name) => name !== "set-cookie").sort();
  const cookies = (res.headers.getSetCookie?.() ?? []).map((cookie) => cookie.split("=")[0].trim()).filter(Boolean);
  const shape = json === undefined ? "(not JSON)" : shapeOf(json).replace(/\d{6,}|[^\s{},:[\]]+@[^\s{},:[\]]+/g, "#");
  return `${endpoint} ${res.status} ${shape} headers[${headers.join(",")}]${cookies.length ? ` cookies[${cookies.join(",")}]` : ""}`;
}

/**
 * A mobile number (+65XXXXXXXX) as SimplyGo is sent it, in mobile_or_email and
 * in MobileOtpRequest alike (sendOTP passes the one on as the other).
 * UNCONFIRMED: the 8 digits alone are a guess; the excerpts of 9.32.0 don't show
 * the format.
 */
export const mobileSent = (account: string) => account.slice(3);

/**
 * MobileOtpRequest's JSON. UNCONFIRMED: the excerpts of 9.32.0 show the class is
 * made from the number alone, not its field names; these mirror EmailOtpRequest's.
 */
export const mobileOtpBody = (account: string): Obj => ({ check_availability: false, mobile: mobileSent(account) });

/** One request at a time. `count` is how many were sent, for the per-run cap; `trace` what the sign-in requests answered (traceOf). */
export class SimplyGoApi {
  count = 0;
  readonly trace: string[] = [];
  constructor(
    private readonly config: SimplyGoConfig,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  /**
   * One request. SimplyGo's forced update (outdated) looks up the App Store's
   * version: newer than the one sent, it's kept and the request sent once more
   * with it. Not had, or turned away again, the outdated error stands, naming
   * the version sent.
   */
  async request(
    method: "GET" | "POST",
    endpoint: string,
    o: { body?: Obj; session?: Partial<Session>; during?: "signIn" | "otp" | "call" } = {},
  ): Promise<unknown> {
    const sent = appVersionFor(this.config.appVersion);
    try {
      return await this.send(method, endpoint, o, sent);
    } catch (e) {
      if (!(e instanceof SimplyGoError) || e.kind !== "outdated") throw e;
      // Another request may have learned a newer one meanwhile.
      const known = appVersionFor(this.config.appVersion);
      const latest = compareVersions(known, sent) > 0 ? known : await latestAppVersion(this.fetchFn);
      if (!latest || compareVersions(latest, sent) <= 0) throw outdated(e, sent);
      if (!learnedVersion || compareVersions(latest, learnedVersion) > 0) learnedVersion = latest;
      try {
        return await this.send(method, endpoint, o, latest);
      } catch (again) {
        throw again instanceof SimplyGoError && again.kind === "outdated" ? outdated(again, latest) : again;
      }
    }
  }

  private async send(
    method: "GET" | "POST",
    endpoint: string,
    o: { body?: Obj; session?: Partial<Session>; during?: "signIn" | "otp" | "call" },
    appVersion: string,
  ): Promise<unknown> {
    const url = `${this.config.apiUrl}${endpoint}`;
    const signingIn = SIGN_IN_ENDPOINTS.has(endpoint);
    this.count++;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method,
        headers: appHeaders({
          appVersion,
          ...(o.session?.token ? { token: o.session.token } : {}),
          ...(o.session?.clientId ? { clientId: o.session.clientId } : {}),
          ...(this.config.userAgent ? { userAgent: this.config.userAgent } : {}),
        }),
        ...(o.body ? { body: JSON.stringify(o.body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      if (signingIn) this.trace.push(`${endpoint} (not reached)`);
      throw new SimplyGoError("network", "SimplyGo couldn't be reached.");
    }
    if (res.status === 429 || res.status >= 500) {
      if (signingIn) this.trace.push(traceOf(endpoint, res, await res.json().catch(() => undefined)));
      throw new SimplyGoError("network", `SimplyGo answered ${res.status}.`);
    }
    const raw = await res.text();
    if (raw.length > MAX_TEXT) throw new SimplyGoError("changed", "SimplyGo's answer is far larger than expected.");
    let json: unknown;
    try {
      json = JSON.parse(raw);
      if (signingIn) this.trace.push(traceOf(endpoint, res, json));
    } catch {
      if (signingIn) this.trace.push(traceOf(endpoint, res, undefined));
      // A gateway's own refusal (no EZ-Link envelope) reads like the session's (at the code step, the pending sign-in's).
      if ((res.status === 401 || res.status === 403) && o.during !== "signIn")
        throw new SimplyGoError(o.during === "otp" ? "otpExpired" : "session", `SimplyGo answered ${res.status}.`);
      throw new SimplyGoError("changed", `SimplyGo answered ${res.status} with something that isn't JSON.`);
    }
    return readAnswer(res.status, json, o.during ?? "call", this.mobile);
  }

  private get mobile() {
    return signInByOf(this.config.account) === "mobile";
  }

  /** TfaAuthorizeRequest: what both sign-ins send (Gson leaves out pin_code while it's null). */
  private credentials(deviceId: string, code?: string): Obj {
    return { mobile_or_email: this.mobile ? mobileSent(this.config.account) : this.config.account, password: this.config.password, device_id: deviceId, device_name: DEVICE_NAME, ...(code ? { pin_code: code } : {}) };
  }

  /**
   * Signs in (v2/users/login) → the session. A device SimplyGo doesn't know gets
   * E412 with the account's client id: the code is sent by email, or by SMS for
   * a mobile number (as the app does), and a SimplyGoError otp carries the
   * client id to check it under.
   */
  async signIn(deviceId: string): Promise<Session> {
    try {
      return this.sessionFrom(await this.request("POST", ENDPOINTS.login, { body: this.credentials(deviceId), during: "signIn" }));
    } catch (e) {
      if (!(e instanceof SimplyGoError) || e.kind !== "otp" || !e.clientId) throw e;
      await this.sendOtp(e.clientId);
      throw e;
    }
  }

  /**
   * Signs in with the code (v1/users/authentication, pin_code), under the client
   * id E412 gave. Answered with the generic 401 that doesn't say the code was
   * looked at, the same request goes once to the guessed v2 address: never
   * twice (not even for a newer app version), and never after a wrong code.
   * Whatever goes wrong there, v1's own failure stands; the trace has both.
   */
  async verify(deviceId: string, code: string, clientId: string): Promise<Session> {
    const o = { body: this.credentials(deviceId, code), session: { clientId }, during: "otp" as const };
    try {
      return this.sessionFrom(await this.request("POST", ENDPOINTS.loginWithCode, o));
    } catch (e) {
      if (!(e instanceof SimplyGoError) || !e.generic) throw e;
      try {
        return this.sessionFrom(await this.send("POST", ENDPOINTS.loginWithCodeV2, o, appVersionFor(this.config.appVersion)));
      } catch {
        throw e;
      }
    }
  }

  /** Sends a code to the account: by SMS to a mobile number (MobileOtpRequest), else by email (EmailOtpRequest). */
  async sendOtp(clientId: string): Promise<void> {
    await (this.mobile
      ? this.request("POST", ENDPOINTS.sendMobileCode, { body: mobileOtpBody(this.config.account), session: { clientId } })
      : this.request("POST", ENDPOINTS.sendCode, { body: { check_availability: false, email: this.config.account }, session: { clientId } }));
  }

  /** A new access token for the session (RefreshTokenInterceptor, on a 401). */
  async refresh(session: Session): Promise<Session> {
    const data = await this.request("POST", ENDPOINTS.refresh, {
      body: { access_token: session.token, client_id: session.clientId, refresh_token: session.refresh },
      session,
    });
    const token = isObj(data) ? text(pick(data, "access_token")) : null;
    if (!token) throw new SimplyGoError("changed", "SimplyGo's new token isn't where Fortuna looks.", { shape: shapeOf(data) });
    return { ...session, token };
  }

  private sessionFrom(data: unknown): Session {
    const s = sessionOf(data);
    if (!s) throw new SimplyGoError("changed", "SimplyGo's sign-in answer has no session Fortuna knows.", { shape: shapeOf(data) });
    return s;
  }

  async cards(session: Session): Promise<CardInfo[]> {
    return parseCards(await this.request("GET", ENDPOINTS.cards, { session }));
  }

  /** The body v5 is asked with: AbtTransactionRequestV5 with fetch_all and the card's own dates, or EmvTransactionRequestV5's days. */
  static tripsBody(card: CardInfo, from: string, to: string): Obj {
    return card.kind === "abt"
      ? {
          ...(card.created ? { card_created_date: card.created } : {}),
          end_date: to,
          fetch_all: true,
          ...(card.lastTxn ? { last_txn_date: card.lastTxn } : {}),
          start_date: from,
          ...(card.tokenized ? { tokenized_date: card.tokenized } : {}),
        }
      : { end_date: to, start_date: from };
  }

  /** One page of a card's journeys from one day to another (yyyyMMdd), with its top-ups and the next page's body. */
  async trips(
    session: Session,
    card: CardInfo,
    body: Obj,
    from: string,
  ): Promise<{ legs: HistoryLeg[]; topUps: HistoryTopUp[]; unreadableTopUps: number; next: Obj | null }> {
    const data = await this.request("POST", ENDPOINTS.trips(card.kind, card.id), { body, session });
    const legs = parseTrips(data, card);
    const { topUps, unreadable } = card.kind === "abt" ? parseTopUps(data, card) : { topUps: [], unreadable: 0 };
    return { legs, topUps, unreadableTopUps: unreadable, next: nextPageOf(data, body, from) };
  }
}
