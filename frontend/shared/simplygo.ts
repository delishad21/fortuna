import { DEFAULT_TIME_ZONE, formatDateTimeIn } from "./timezone";

/** The SimplyGo add-on (data-service /api/agent/simplygo), as the apps get it. */

export type SimplyGoState = "off" | "disabled" | "stopped" | "signed_out" | "otp" | "paused" | "backoff" | "ok";

/** What the SimplyGo account is signed in to with; its one-time code comes by email or by SMS. */
export type SimplyGoSignInBy = "email" | "mobile";

export type SimplyGoCardRow = {
  id: string;
  kind: "abt" | "emv";
  /** "EZ-Link ••4000" or "Card ••4591". */
  label: string;
  maskedPan: string | null;
  last4: string | null;
  /** An EZ-Link card: stored value, booked as a wallet account. */
  wallet: boolean;
  /** Still on the SimplyGo account at the last card list. */
  present: boolean;
  excluded: boolean;
  link: { accountId: string; accountName: string; cardId: string | null; cardLabel: string | null } | null;
  /** The one Fortuna card with the same last 4 digits, for a card not linked yet. */
  suggestion: { cardId: string; accountId: string; label: string } | null;
};

export type SimplyGoStatus = {
  state: SimplyGoState;
  enabled: boolean;
  stopped: boolean;
  signedIn: boolean;
  /** The email signed in with, to fill in the form; null for a mobile number. */
  email: string | null;
  /** Who's signed in, to show: the email, or the mobile number masked. */
  account: string | null;
  signInBy: SimplyGoSignInBy | null;
  running: boolean;
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  nextCheckAt: string | null;
  lastError: { at: string; message: string; said?: string; shape?: string } | null;
  lastRun: (Record<string, number | string> & { at?: string }) | null;
  pause: { reason: "login" | "otp" | "changed" | "errors" | "outdated"; message: string; at: string; until: string } | null;
  otp: { since: string; until: string; tries: number; triesLeft: number } | null;
  cards: SimplyGoCardRow[];
  journeys: { last14Days: number; waitingLegs: number };
  busMrt: { prompted: boolean; internal: boolean; accounts: Array<{ id: string; name: string }> };
  schedule: string;
  risk: string;
  /** Set when the add-on was just switched on and the BUS/MRT question hasn't been answered. */
  askBusMrt?: boolean;
};

export type SimplyGoJourney = {
  id: string;
  kind: "journey" | "topup";
  writtenBy: "fortuna" | "twee";
  date: string;
  time: string | null;
  description: string;
  label: string | null;
  amount: number;
  account: { id: string; name: string } | null;
  category: string | null;
  reviewStatus: string;
  legs: Array<{ started?: string | null; ended: string; mode: "bus" | "train"; line: string | null; from: string; to: string; fare: number }>;
};

/** What a server action answers: the data, or why it didn't work (kept as words in production builds). */
export type SimplyGoResult<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

export type SimplyGoLink =
  | { action: "link"; cardId: string }
  | { action: "link_account"; accountId: string }
  | { action: "create"; name?: string; type?: "credit_card" | "savings" | "current" | "other"; institution?: string }
  | { action: "exclude" }
  | { action: "include" }
  | { action: "unlink" };

export const BUS_MRT_QUESTION = "Mark BUS/MRT charges from linked cards as Internal?";
export const BUS_MRT_EXPLAINER =
  "Each ride is now its own entry, from SimplyGo. Your bank also charges the day's rides as one BUS/MRT line, so without this your transport is counted twice. Statement reconcile still matches those lines.";

/** "17 Dec, 14:05" in the user's time zone (Singapore unless given), or "never". */
export const sgWhen = (value: string | null, zone: string = DEFAULT_TIME_ZONE) =>
  value ? formatDateTimeIn(value, zone, false) || "never" : "never";

export const SG_ACCOUNT_LABEL = "Email or mobile number";
export const SG_ACCOUNT_INVALID = "Enter an email, or a Singapore mobile number (8 digits, with or without +65).";
export const SG_SIGN_IN_HINT =
  "Kept encrypted in Fortuna. On a new device SimplyGo sends a one-time code to enter next: by SMS for a mobile number, by email for an email.";

/** What was typed in the sign-in form: an email, a Singapore mobile number (spaces, 65 or +65 allowed), or neither. The server decides. */
export function sgSignInBy(typed: string): SimplyGoSignInBy | null {
  if (/^(?:\+?65)?[89]\d{7}$/.test(typed.replace(/[\s\-().]/g, ""))) return "mobile";
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed.trim()) ? "email" : null;
}

/** Said under the code field: SimplyGo takes only its latest code (a new sign-in or Resend makes the earlier ones useless). */
export const sgNewestCode = (by: SimplyGoSignInBy | null) => `Only the code in the newest ${by === "mobile" ? "SMS" : "email"} works.`;

/** Said after "Send another code". */
export const sgCodeSent = (by: SimplyGoSignInBy | null) =>
  `SimplyGo ${by === "mobile" ? "sent a new code by SMS" : "emailed a new code"}. Enter the newest one.`;

/** The one-time code's time left, for the code form ("8 minutes left on this code."); past it, to send another. */
export function sgCodeTimeLeft(until: string, now: number = Date.now()) {
  const ms = Date.parse(until) - now;
  if (!(ms > 0)) return "This code's time is up: send another code.";
  const minutes = Math.ceil(ms / 60_000);
  return minutes <= 1 ? "Less than a minute left on this code." : `${minutes} minutes left on this code.`;
}

/** The last run in a few words: "7 legs read, 3 written, 2 waiting for a card". */
export function sgRunText(run: SimplyGoStatus["lastRun"]) {
  if (!run) return "";
  if (run.failed) return `Failed (${String(run.failed)})`;
  const n = (key: string) => Number(run[key] ?? 0);
  const parts = [`${n("legs")} ${n("legs") === 1 ? "leg" : "legs"} read`];
  if (n("written")) parts.push(`${n("written")} written`);
  if (n("adopted")) parts.push(`${n("adopted")} matched to twee's`);
  if (n("kept")) parts.push(`${n("kept")} kept as you reviewed them`);
  if (n("classified")) parts.push(`${n("classified")} decided by your instructions`);
  if (n("waiting")) parts.push(`${n("waiting")} waiting for a card`);
  if (n("topUps")) parts.push(`${n("topUps")} top-ups`);
  return parts.join(", ");
}
