import { hasMoney } from "./text";

/**
 * The cheap filter in front of the templates and the AI. Mail from a known
 * sender always passes (its templates decide what it is). Anything else
 * passes only when it looks like a transaction: an amount with a currency and
 * words such as "card ending", "debited", "transferred". Marketing drops out
 * here, so nothing reaches the AI without passing.
 */

const MARKETING_SENDER = /marketing|promo|newsletter|^cards_m@|^hello@|^news@|^offers?@|^deals?@/i;
const MARKETING_SUBJECT = /^\s*<\s*ADV\s*>|\b(?:\d+% off|sale ends|limited time|exclusive offer|promo code|deals? of the|don't miss)\b/i;
const MARKETING_BODY = /\bunsubscribe\b/i;
const TRANSACTION_WORDS =
  /\b(?:card ending|ending (?:with )?\d{4}|debited|credited|transferred|payment of|spent|you paid|you have paid|you(?:'ve| have) received|was withdrawn|transaction of|charged|purchase of|has been deducted|was made with your|paynow|transaction alert)\b/i;

export type FilterVerdict = { pass: true; why: "known_sender" | "looks_like_a_transaction" } | { pass: false; why: string };

/** On the envelope alone (no body read yet): drop marketing and Gmail's Promotions/Social. */
export function envelopeVerdict(mail: { sender: string; subject: string; promotional: boolean }, known: boolean): FilterVerdict | null {
  if (known) return { pass: true, why: "known_sender" };
  if (mail.promotional) return { pass: false, why: "promotions" };
  if (MARKETING_SENDER.test(mail.sender) || MARKETING_SUBJECT.test(mail.subject)) return { pass: false, why: "marketing" };
  return null;
}

/** With the body: does mail from an unknown sender look like a transaction? */
export function bodyVerdict(mail: { subject: string; text: string }): FilterVerdict {
  const text = `${mail.subject}\n${mail.text}`;
  if (!hasMoney(text)) return { pass: false, why: "no amount" };
  if (!TRANSACTION_WORDS.test(text)) return { pass: false, why: "no transaction words" };
  // Newsletters carry an unsubscribe link; bank alerts don't, unless they say what was spent.
  if (MARKETING_BODY.test(text) && !/\b(?:card ending|debited|credited|was made with your|you paid)\b/i.test(text))
    return { pass: false, why: "marketing" };
  return { pass: true, why: "looks_like_a_transaction" };
}
