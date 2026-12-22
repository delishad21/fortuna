import { dayOf } from "./journeys";

/**
 * When the add-on asks SimplyGo, and how it backs off. Gentle by design:
 * scripted use is against SimplyGo's terms of use and the account could be
 * flagged, so every 1–2 hours from 06:00 to 23:59 only, each slot jittered,
 * the last 2 days only, a cap on requests per run, and a hard backoff on errors.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const SGT = 8 * HOUR;

/**
 * Singapore times (minutes after midnight). 06:15 is the next-morning pass: it
 * reads yesterday, now complete, beside today. Then about every 1¾ hours to 23:45.
 */
export const SLOTS = [6 * 60 + 15, 8 * 60, 9 * 60 + 45, 11 * 60 + 30, 13 * 60 + 15, 15 * 60, 16 * 60 + 45, 18 * 60 + 30, 20 * 60 + 15, 22 * 60, 23 * 60 + 45];
export const MORNING_SLOT = SLOTS[0];
/** ± minutes around a slot; the last one only ±10, so it stays on its day. */
export const JITTER = 15;
const LAST_JITTER = 10;

/** The next run after `now`: the first slot whose jittered time is later, `random` in [0, 1). */
export function nextSlot(now: number, random: () => number = Math.random): number {
  const midnight = Math.floor((now + SGT) / DAY) * DAY - SGT;
  for (let d = 0; d < 3; d++) {
    for (const slot of SLOTS) {
      const spread = slot === SLOTS[SLOTS.length - 1] ? LAST_JITTER : JITTER;
      const at = midnight + d * DAY + slot * MINUTE + Math.round((random() * 2 - 1) * spread * MINUTE);
      if (at > now) return at;
    }
  }
  return now + DAY;
}

/** The days a run reads: yesterday and today, as the app's yyyyMMdd and as yyyy-mm-dd. */
export function daysOf(now: number): { from: string; to: string; days: string[] } {
  const today = dayOf(now);
  const yesterday = dayOf(now - DAY);
  const compact = (d: string) => d.replace(/-/g, "");
  return { from: compact(yesterday), to: compact(today), days: [yesterday, today] };
}

/** Requests in one run at most: a sign-in and its code, the cards, and each card's pages. */
export const MAX_REQUESTS = 12;
/** Cards read in one run at most (excluded cards aren't read). */
export const MAX_CARDS = 4;
/** Pages of one card's history in one run at most. */
export const MAX_PAGES = 3;
/** The card list is asked for again after a day. */
export const CARDS_TTL = DAY;
/**
 * A one-time code is waited for this long, and a pending code sign-in is taken
 * to live this long on SimplyGo's side: Resend after it signs in afresh rather
 * than sending a code for a sign-in SimplyGo has dropped. How long SimplyGo
 * really keeps one isn't known (the app's code doesn't say). A code for one it
 * says is gone sooner ("session has expired") makes Fortuna sign in afresh.
 */
export const OTP_MINUTES = 10;
export const MAX_CODES = 3;
/** A code step whose sign-in expired signs in afresh at most this many times before it pauses. */
export const MAX_RESTARTS = 3;
/** Network and server errors: the next try not before 2 h, doubling to 24 h; the third in a row pauses. */
export const ERROR_BACKOFF = [2 * HOUR, 4 * HOUR, 8 * HOUR, 24 * HOUR];
export const MAX_ERRORS = 3;
/**
 * A new sign-in SimplyGo took but whose card check wasn't answered: checked again this soon (the user is waiting, and its
 * token may not last), whatever the slots say; the MAX_ERRORS-th failure in a row pauses like any other.
 */
export const CHECK_BACKOFF = [10 * MINUTE, 30 * MINUTE];

export type PauseReason = "login" | "otp" | "changed" | "errors" | "outdated";
/**
 * How long a pause lasts unless the user acts: a refused sign-in a week (retrying could lock the account), a forced
 * update a few hours (the App Store's version is looked up again then), the rest 2–3 days.
 */
export const PAUSE_MS: Record<PauseReason, number> = { login: 7 * DAY, otp: 3 * DAY, changed: 3 * DAY, errors: 2 * DAY, outdated: 3 * HOUR };
/** Check now: at most once in this long. */
export const MANUAL_MS = 2 * MINUTE;
/** Pulling a list down to refresh: at most once in this long (it never clears a pause or a backoff). */
export const REFRESH_MS = 10 * MINUTE;
/** Legs are kept this long, so journeys can be grouped again and a card linked later is filled. */
export const KEEP_DAYS = 60;
