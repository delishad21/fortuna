/** The SimplyGo add-on (data-service /api/agent/simplygo), as the apps get it. */

export type SimplyGoState = "off" | "disabled" | "stopped" | "signed_out" | "otp" | "paused" | "backoff" | "ok";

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
  email: string | null;
  running: boolean;
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  nextCheckAt: string | null;
  lastError: { at: string; message: string; said?: string; shape?: string } | null;
  lastRun: (Record<string, number | string> & { at?: string }) | null;
  pause: { reason: "login" | "otp" | "changed" | "errors"; message: string; at: string; until: string } | null;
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

export const STATE_LABEL: Record<SimplyGoState, string> = {
  off: "Off",
  disabled: "Off on this server",
  stopped: "Stopped",
  signed_out: "Not signed in",
  otp: "Waiting for the code",
  paused: "Paused",
  backoff: "Retrying later",
  ok: "Reading",
};

export const BUS_MRT_QUESTION = "Mark BUS/MRT charges from linked cards as Internal?";
export const BUS_MRT_EXPLAINER =
  "Each ride is now its own entry, from SimplyGo. Your bank also charges the day's rides as one BUS/MRT line, so without this your transport is counted twice. Statement reconcile still matches those lines.";

export const PAUSE_FIX: Record<"login" | "otp" | "changed" | "errors", string> = {
  login: "Sign in again with the right email and password; otherwise it waits a week, so the account isn't locked.",
  otp: "Check now signs in again and asks SimplyGo for a new code.",
  changed: "SimplyGo answered in a way Fortuna doesn't read. Nothing was used. It tries again in 3 days, or Check now.",
  errors: "It tries again in 2 days, or Check now.",
};

export const sgWhen = (value: string | null) =>
  value ? new Date(value).toLocaleString("en-SG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";

/** The last run in a few words: "7 legs read, 3 written, 2 waiting for a card". */
export function sgRunText(run: SimplyGoStatus["lastRun"]) {
  if (!run) return "";
  if (run.failed) return `Failed (${String(run.failed)})`;
  const n = (key: string) => Number(run[key] ?? 0);
  const parts = [`${n("legs")} ${n("legs") === 1 ? "leg" : "legs"} read`];
  if (n("written")) parts.push(`${n("written")} written`);
  if (n("adopted")) parts.push(`${n("adopted")} matched to twee's`);
  if (n("kept")) parts.push(`${n("kept")} kept as you reviewed them`);
  if (n("waiting")) parts.push(`${n("waiting")} waiting for a card`);
  if (n("topUps")) parts.push(`${n("topUps")} top-ups`);
  return parts.join(", ");
}
