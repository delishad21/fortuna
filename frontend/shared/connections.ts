/**
 * Settings › Connections: what the Gmail and SimplyGo cards say at a glance,
 * the same on web and mobile. One status line, the last and next check, and
 * when something needs the user, what to do and the button that does it.
 */
import { DEFAULT_TIME_ZONE, formatDateTimeIn } from "./timezone";
import type { EmailReaderStatus } from "./emailReader";
import type { SimplyGoStatus } from "./simplygo";

export type ConnectionTone = "ok" | "warn" | "error" | "off";

/** What a card's button does. */
export type ConnectionAction =
  | "connect" // show the Gmail address and app password form
  | "reconnect" // show it to enter a new app password
  | "resume"
  | "check"
  | "sign_in" // the SimplyGo sign-in form
  | "enter_code" // the SimplyGo one-time code form
  | "link_cards"
  | "turn_on"
  | "open_ai"; // Settings › Rules & AI, where the AI provider is

export type ConnectionProblem = { text: string; action: ConnectionAction | null; button: string | null };

export type ConnectionSummary = {
  tone: ConnectionTone;
  /** The status pill: "Reading", "Paused", "Not connected"… */
  label: string;
  /** One line under the title. */
  line: string;
  lastCheck: string | null;
  nextCheck: string | null;
  /** Something the user should do, with the button for it. */
  problem: ConnectionProblem | null;
};

const EMAIL_EVERY_MS = 5 * 60 * 1000;

/** "17 Dec, 14:05" in the user's time zone (Singapore unless given), or "never". */
export const connectionWhen = (value: string | null, zone: string = DEFAULT_TIME_ZONE) =>
  value ? formatDateTimeIn(value, zone, false) || "never" : "never";

const EMAIL_RUN_WORDS: Array<[string, string]> = [
  ["written", "written"],
  ["existing", "already in Fortuna"],
  ["skipped", "skipped"],
  ["not_transaction", "not transactions"],
  ["filtered", "filtered out"],
  ["waiting_ai", "waiting for the AI"],
  ["failed", "failed"],
];

/** The email reader's last run in a few words: "1 written, 2 skipped". */
export function emailRunText(run: EmailReaderStatus["lastRun"]) {
  const counts = run ?? {};
  return EMAIL_RUN_WORDS.filter(([key]) => counts[key]).map(([key, words]) => `${counts[key]} ${words}`).join(", ");
}

/**
 * The email reader's last error as what to do about it. Older errors were
 * written for the AI ("Ask the user to connect Gmail again"), so they are
 * read by what they are about, not shown as they are.
 */
export function emailErrorProblem(error: string): ConnectionProblem {
  if (/app password|connect gmail|no mailbox/i.test(error))
    return {
      text: "Gmail stopped accepting the saved app password, so no mail is read. Make a new app password and save it here.",
      action: "reconnect",
      button: "Enter a new app password",
    };
  if (/^waiting for the ai/i.test(error))
    return {
      text: "The AI didn't answer, so new email layouts wait to be read. Nothing is lost: they're read once it answers. Check the AI provider if this lasts.",
      action: "open_ai",
      button: "Open AI provider",
    };
  const text = error.trim();
  return {
    text: /again in 5 minutes/i.test(text) ? text : `${text} Fortuna tries again in 5 minutes.`,
    action: "check",
    button: "Check now",
  };
}

export function emailSummary(status: EmailReaderStatus, now = new Date(), zone: string = DEFAULT_TIME_ZONE): ConnectionSummary {
  const lastCheck = status.lastCheckAt ? connectionWhen(status.lastCheckAt, zone) : null;
  const base = { lastCheck, nextCheck: null as string | null, problem: null as ConnectionProblem | null };
  if (!status.connection.connected)
    return {
      ...base,
      tone: "off",
      label: "Not connected",
      line: "Connect the Gmail your bank alerts go to, and Fortuna adds each alert to To review.",
      problem: { text: "Gmail isn't connected yet.", action: "connect", button: "Connect Gmail" },
    };
  const address = status.connection.address ?? "Gmail";
  if (status.paused)
    return {
      ...base,
      tone: "off",
      label: "Paused",
      line: `${address} · no mail is read until you resume`,
      problem: { text: "Reading is paused.", action: "resume", button: "Resume" },
    };
  const failing = status.lastError && (!status.lastSuccessAt || !status.lastErrorAt || status.lastErrorAt >= status.lastSuccessAt);
  const next = status.lastCheckAt ? new Date(Math.max(Date.parse(status.lastCheckAt) + EMAIL_EVERY_MS, now.getTime())) : null;
  const nextCheck = status.running ? "now" : next ? `about ${connectionWhen(next.toISOString(), zone)}` : "within 5 minutes";
  if (failing) {
    const problem = emailErrorProblem(status.lastError!);
    return {
      ...base,
      nextCheck: problem.action === "reconnect" ? null : nextCheck,
      tone: problem.action === "reconnect" ? "error" : "warn",
      label: problem.action === "reconnect" ? "Needs a new password" : "Needs a look",
      line: `${address} · read-only`,
      problem,
    };
  }
  const mismatch = status.mailboxCheck && status.mailboxCheck.status === "mismatch";
  return {
    ...base,
    nextCheck,
    tone: mismatch ? "warn" : "ok",
    label: status.running ? "Checking now" : mismatch ? "Needs a look" : "Reading",
    line: `${address} · read-only, every 5 minutes`,
    problem: mismatch
      ? {
          text: `${status.mailboxCheck!.detail} If your bank alerts go to another Gmail, connect that one instead.`,
          action: "reconnect",
          button: "Use another Gmail",
        }
      : null,
  };
}

/** SimplyGo cards that still need a choice: not linked to a Fortuna card or account, and not left out. */
export const simplyGoCardsToLink = (status: SimplyGoStatus) =>
  status.cards.filter((card) => card.present && !card.link && !card.excluded).length;

/** "2 linked · 1 to link · 1 not tracked". */
export function simplyGoCardsText(status: SimplyGoStatus) {
  const linked = status.cards.filter((card) => card.link && !card.excluded).length;
  const toLink = simplyGoCardsToLink(status);
  const excluded = status.cards.filter((card) => card.excluded).length;
  const parts = [`${linked} linked`];
  if (toLink) parts.push(`${toLink} to link`);
  if (excluded) parts.push(`${excluded} not tracked`);
  return status.cards.length ? parts.join(" · ") : "None yet";
}

/** Whether the SimplyGo sign-in form is needed: signed out, or the saved password stopped working. */
export const simplyGoNeedsSignIn = (status: SimplyGoStatus) =>
  status.enabled &&
  status.state !== "disabled" &&
  status.state !== "otp" &&
  (!status.signedIn || status.state === "signed_out" || status.pause?.reason === "login");

export function simplyGoSummary(status: SimplyGoStatus, zone: string = DEFAULT_TIME_ZONE): ConnectionSummary {
  const lastCheck = status.lastCheckAt ? connectionWhen(status.lastCheckAt, zone) : null;
  const nextCheck = status.running ? "now" : status.nextCheckAt ? connectionWhen(status.nextCheckAt, zone) : null;
  const base = { lastCheck, nextCheck, problem: null as ConnectionProblem | null };
  const who = status.account ? `${status.account} · ` : "";
  const byMobile = status.signInBy === "mobile";
  if (status.state === "disabled")
    return { ...base, nextCheck: null, tone: "off", label: "Off on this server", line: "SimplyGo is switched off on this Fortuna server." };
  if (!status.enabled)
    return {
      ...base,
      nextCheck: null,
      tone: "off",
      label: "Off",
      line: "Optional. Reads your SimplyGo journeys: one entry per journey, booked to the card you tapped.",
      problem: { text: "The add-on is off.", action: "turn_on", button: "Turn on" },
    };
  if (status.stopped)
    return {
      ...base,
      nextCheck: null,
      tone: "off",
      label: "Paused",
      line: `${who}nothing is asked of SimplyGo until you resume`,
      problem: { text: "Reading is paused.", action: "resume", button: "Resume" },
    };
  if (status.state === "otp")
    return {
      ...base,
      nextCheck: null,
      tone: "warn",
      label: "Waiting for the code",
      line: `${who}signing in`,
      problem: {
        text: `SimplyGo ${byMobile ? "sent a one-time code by SMS" : "emailed a one-time code"} to ${status.account ?? "you"}. Enter the code from the newest ${byMobile ? "SMS" : "email"} below${status.otp ? ` by ${connectionWhen(status.otp.until, zone)}` : ""}.`,
        action: "enter_code",
        button: null,
      },
    };
  if (simplyGoNeedsSignIn(status)) {
    const again = status.pause?.reason === "login";
    return {
      ...base,
      nextCheck: null,
      tone: again ? "error" : "warn",
      label: again ? "Sign in again" : "Not signed in",
      line: again ? `${who}the saved password stopped working` : "Sign in with your SimplyGo email or mobile number, and password.",
      problem: {
        text: again
          ? `SimplyGo didn't accept the saved ${byMobile ? "mobile number" : "email"} and password. Sign in again below; until then it waits, so the account isn't locked.`
          : "Sign in to SimplyGo below to start reading your journeys.",
        action: "sign_in",
        button: null,
      },
    };
  }
  if (status.pause) {
    const text =
      status.pause.reason === "otp"
        ? `${status.pause.message || "SimplyGo didn't take the one-time codes."} Check now signs in again and asks for a new code.`
        : status.pause.reason === "outdated"
          ? `SimplyGo needs a newer app version. Fortuna will retry ${connectionWhen(status.pause.until, zone)} with the App Store's current version, or check now.`
          : status.pause.reason === "changed"
            ? `SimplyGo answered in a way Fortuna doesn't read, so nothing was used. It tries again ${connectionWhen(status.pause.until, zone)}, or check now.`
            : `Several checks in a row failed. It tries again ${connectionWhen(status.pause.until, zone)}, or check now.`;
    const line = status.pause.reason === "outdated" ? `${who}SimplyGo needs a newer app version` : `${who}reading stopped for now`;
    return { ...base, tone: "warn", label: "Waiting to retry", line, problem: { text, action: "check", button: "Check now" } };
  }
  if (status.state === "backoff")
    return {
      ...base,
      tone: "warn",
      label: "Retrying later",
      line: `${who}the last check didn't work`,
      problem: {
        text: `${status.lastError?.message ?? "The last check didn't work."} It tries again ${nextCheck ? `at ${nextCheck}` : "later"}, or check now.`,
        action: "check",
        button: "Check now",
      },
    };
  const toLink = simplyGoCardsToLink(status);
  return {
    ...base,
    tone: toLink ? "warn" : "ok",
    label: status.running ? "Checking now" : "Reading",
    line: `${who}about every 1–2 hours`,
    problem: toLink
      ? {
          text: `${toLink === 1 ? "1 SimplyGo card isn't" : `${toLink} SimplyGo cards aren't`} linked yet, so ${toLink === 1 ? "its" : "their"} journeys wait. Choose where each is booked.`,
          action: "link_cards",
          button: toLink === 1 ? "Link the card" : "Link the cards",
        }
      : null,
  };
}

/** "DBS, UOB, Citi · PayLah needs a look": the banks whose alert layouts Fortuna reads, from the templates in use. */
export function emailBanksText(templates: EmailReaderStatus["templates"]) {
  const banks = (status: string) => [...new Set(templates.filter((row) => row.status === status).map((row) => row.bank))];
  const broken = banks("broken");
  const reading = [...new Set([...banks("active"), ...banks("candidate")])].filter((bank) => !broken.includes(bank));
  const parts = reading.length ? [reading.join(", ")] : [];
  if (broken.length) parts.push(`${broken.join(", ")} ${broken.length === 1 ? "needs" : "need"} a look`);
  return parts.join(" · ") || null;
}
