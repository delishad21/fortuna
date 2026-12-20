/**
 * Recording repayments someone sent the user (PayLah transfers in, read from
 * a screenshot, or a "Paid back" tap): which open reimbursable share each
 * payment pays back, and whether the match is certain enough to record it
 * without asking. Pure rules, free of database access (repayments.service.ts
 * loads the shares and writes the entries).
 *
 * A payment matches the shares whose person its sender names (as namedItems
 * does: any word of three letters or more of the share's name, or of an
 * unnamed share's Owed by and note), dated on or before the payment, with at
 * least the payment left on them. It is certain when exactly one of those has
 * exactly the payment left, or when only one share fits at all. Several that
 * fit, an amount no single share fits, a sender who names no one, a row that
 * couldn't be read and a payment that looks already logged (same amount and
 * date on the account) are for the user to confirm, all in one card.
 */
import { EPSILON, money } from "./links.core";
import { noteMatcher, noteWords, proposeAllocation } from "./reimbursables.core";

/** A share of an open reimbursable with what is left on it after the saved links. */
export type OpenShare = {
  transactionId: string;
  shareId: string;
  /** The person; null when the expense doesn't say who owes it. */
  name: string | null;
  /** The expense's date, YYYY-MM-DD. */
  date: string;
  description: string;
  label: string | null;
  note: string | null;
  owedBy: string | null;
  owed: number;
  left: number;
  /** The expense waits in To review (it can still be paid back). */
  toReview?: boolean;
};

/** One incoming payment as read from a screenshot. */
export type PaymentInput = {
  /** YYYY-MM-DD, or null when it couldn't be read. */
  date: string | null;
  time?: string | null;
  sender: string | null;
  amount: number | null;
  reference?: string | null;
  /** Why the row couldn't be read, when it couldn't. */
  unreadable?: string | null;
};

/** Money in already on the account (any review status, internal transfers left out). */
export type LoggedIncoming = {
  id: string;
  date: string;
  description: string;
  label: string | null;
  amountIn: number;
  /** Recorded by an earlier repayment batch. */
  batchId?: string | null;
};

export type ShareLink = { transactionId: string; shareId: string; amount: number };

/** What to do with a payment: link it to shares, record it as an unlinked Reimbursement, or leave it out. */
export type Choice = { action: "link"; links: ShareLink[] } | { action: "record" } | { action: "skip" };

export type RowStatus = "certain" | "choose" | "no_fit" | "no_match" | "duplicate" | "unreadable";

export type CandidateView = {
  transactionId: string;
  shareId: string;
  name: string | null;
  date: string;
  description: string;
  label: string | null;
  owed: number;
  /** Left before this payment (after the rows above it in the batch). */
  left: number;
  /** The sender names this share's person. */
  named: boolean;
  /** Exactly the payment is left on it. */
  exact: boolean;
  toReview?: boolean;
};

export type DuplicateView = { id: string | null; row: number | null; date: string; description: string; label: string | null; amountIn: number; sameSender: boolean };

export type RowPlan = {
  index: number;
  payment: PaymentInput;
  status: RowStatus;
  /** Why, in a few words, for the card and the assistant. */
  reason: string;
  /** What Fortuna suggests (applied as is when the whole batch is certain). */
  choice: Choice;
  candidates: CandidateView[];
  duplicates: DuplicateView[];
};

const cents = (value: number) => Math.round(value * 100);
/** At most this many shares are offered per payment in the card. */
export const CANDIDATES_MAX = 15;

/** The words a share's person goes by: its name, or an unnamed share's Owed by and note. */
const personText = (share: OpenShare) => share.name ?? [share.owedBy, share.note].filter(Boolean).join(" ");

/** How many of the share's person's words the sender names (0: not this person). */
export function namedScore(share: OpenShare, sender: string | null | undefined) {
  if (!sender) return 0;
  return noteWords(personText(share)).filter((word) => noteMatcher(word)(sender)).length;
}

const byDate = (a: { date: string; shareId: string }, b: { date: string; shareId: string }) =>
  a.date.localeCompare(b.date) || a.shareId.localeCompare(b.shareId);

/**
 * Plans each payment in order: the rows above count against the shares
 * before the rows below (two payments from Alice don't both pay her one
 * share). `logged` is the money in already on the account around the
 * payments' dates, for the duplicate check.
 */
export function planPayments(payments: PaymentInput[], shares: OpenShare[], logged: LoggedIncoming[]): RowPlan[] {
  const left = new Map(shares.map((share) => [share.shareId, cents(share.left)]));
  const plans: RowPlan[] = [];
  payments.forEach((payment, index) => {
    const amount = payment.amount !== null && Number.isFinite(payment.amount) ? money(payment.amount) : null;
    const view = (share: OpenShare, named: boolean): CandidateView => ({
      transactionId: share.transactionId,
      shareId: share.shareId,
      name: share.name,
      date: share.date,
      description: share.description,
      label: share.label,
      owed: share.owed,
      left: (left.get(share.shareId) ?? 0) / 100,
      named,
      exact: amount !== null && (left.get(share.shareId) ?? 0) === cents(amount),
      ...(share.toReview ? { toReview: true } : {}),
    });
    const plan = (status: RowStatus, reason: string, choice: Choice, candidates: CandidateView[] = [], duplicates: DuplicateView[] = []) => {
      plans.push({ index, payment: { ...payment, amount }, status, reason, choice, candidates, duplicates });
      if (choice.action === "link")
        for (const link of choice.links) left.set(link.shareId, (left.get(link.shareId) ?? 0) - cents(link.amount));
    };
    if (payment.unreadable || amount === null || amount <= 0 || !payment.date)
      return plan("unreadable", payment.unreadable || "Couldn't read the date or amount", { action: "skip" });

    const open = shares.filter((share) => share.date <= payment.date! && (left.get(share.shareId) ?? 0) > cents(EPSILON));
    const scored = open.map((share) => ({ share, score: namedScore(share, payment.sender) })).filter((item) => item.score > 0);
    const best = Math.max(0, ...scored.map((item) => item.score));
    // "Alice Tan" over "Bob Tan" when the sender is ALICE TAN.
    const named = scored.filter((item) => item.score === best).map((item) => item.share).sort(byDate);
    const fits = named.filter((share) => (left.get(share.shareId) ?? 0) >= cents(amount));
    const exact = fits.filter((share) => (left.get(share.shareId) ?? 0) === cents(amount));
    const namedIds = new Set(named.map((share) => share.shareId));
    // Others that fit, for the card: exact amounts first, then the newest.
    const others = open
      .filter((share) => !namedIds.has(share.shareId) && (left.get(share.shareId) ?? 0) >= cents(amount))
      .sort((a, b) => Number((left.get(b.shareId) ?? 0) === cents(amount)) - Number((left.get(a.shareId) ?? 0) === cents(amount)) || b.date.localeCompare(a.date));
    const candidates = [...named.map((share) => view(share, true)), ...others.map((share) => view(share, false))].slice(0, CANDIDATES_MAX);
    const link = (share: OpenShare, value = amount): Choice => ({ action: "link", links: [{ transactionId: share.transactionId, shareId: share.shareId, amount: money(value) }] });

    const duplicates: DuplicateView[] = [
      ...logged
        .filter((row) => cents(row.amountIn) === cents(amount) && Math.abs(dayNumber(row.date) - dayNumber(payment.date!)) <= 1)
        .map((row) => ({
          id: row.id,
          row: null,
          date: row.date,
          description: row.description,
          label: row.label,
          amountIn: row.amountIn,
          sameSender: !!payment.sender && noteMatcher(payment.sender)(row.description, row.label),
        })),
      ...plans
        .filter(
          (other) =>
            other.payment.amount !== null &&
            cents(other.payment.amount) === cents(amount) &&
            other.payment.date === payment.date &&
            (other.payment.sender || "").trim().toLowerCase() === (payment.sender || "").trim().toLowerCase(),
        )
        .map((other) => ({
          id: null,
          row: other.index,
          date: other.payment.date!,
          description: other.payment.sender || "",
          label: null,
          amountIn: amount,
          sameSender: true,
        })),
    ];
    if (duplicates.length) {
      const first = duplicates[0];
      return plan(
        "duplicate",
        first.row !== null ? `Same as row ${first.row + 1}` : `Already logged: ${first.label || first.description} on ${dayLabel(first.date)}`,
        { action: "skip" },
        candidates,
        duplicates,
      );
    }
    if (exact.length === 1) return plan("certain", `${exact[0].name ?? "The share"} has exactly ${amount.toFixed(2)} left`, link(exact[0]), candidates);
    if (!exact.length && fits.length === 1)
      return plan("certain", `Only open share for ${fits[0].name ?? payment.sender}; ${((left.get(fits[0].shareId) ?? 0) / 100 - amount).toFixed(2)} stays owed`, link(fits[0]), candidates);
    if (exact.length > 1) return plan("choose", `${exact.length} shares have exactly ${amount.toFixed(2)} left`, link(exact[0]), candidates);
    if (fits.length > 1) return plan("choose", `${fits.length} open shares could take it`, link(fits[0]), candidates);
    if (named.length) {
      // More than any one share has left: suggest several of this person's shares.
      const allocation = proposeAllocation(
        amount,
        named.map((share) => ({ id: share.shareId, date: share.date, outstanding: (left.get(share.shareId) ?? 0) / 100 })),
        payment.date,
      );
      const byShare = new Map(named.map((share) => [share.shareId, share]));
      const links = allocation.links.map((item) => ({ transactionId: byShare.get(item.transactionId)!.transactionId, shareId: item.transactionId, amount: item.amount }));
      const extra = named.filter((share) => !candidates.some((candidate) => candidate.shareId === share.shareId)).map((share) => view(share, true));
      return plan(
        "no_fit",
        allocation.match === "exact_set" || allocation.match === "near_set"
          ? `More than any one share; ${links.length} of ${named[0].name ?? "their"} shares add up to it`
          : `More than ${named[0].name ?? "their"} single shares; ${allocation.unallocated > 0 ? `${allocation.unallocated.toFixed(2)} would stay unused` : "spread over the oldest"}`,
        links.length ? { action: "link", links } : { action: "record" },
        [...candidates, ...extra].slice(0, CANDIDATES_MAX),
      );
    }
    return plan("no_match", payment.sender ? `No open share names ${payment.sender}` : "No sender to match", { action: "record" }, candidates);
  });
  return plans;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "18 Dec" for 2026-12-18. */
const dayLabel = (day: string) => `${Number(day.slice(8, 10))} ${MONTH_NAMES[Number(day.slice(5, 7)) - 1]}`;

function dayNumber(day: string) {
  return Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / 86_400_000;
}

/** Every row is certain: the batch is recorded at once, with Undo. */
export const allCertain = (plans: RowPlan[]) => plans.length > 0 && plans.every((plan) => plan.status === "certain");

/**
 * A screenshot's date as YYYY-MM-DD: an ISO date as it is, or a month and day
 * (MM-DD, "20 Dec", "Dec 20") on the latest such day not after today.
 */
export function resolvePaymentDate(input: string | null | undefined, today: string): string | null {
  const text = (input || "").trim();
  if (!text) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return validDay(`${iso[1]}-${iso[2]}-${iso[3]}`);
  let month: number | null = null;
  let day: number | null = null;
  const numeric = /^(\d{1,2})-(\d{1,2})$/.exec(text);
  if (numeric) [month, day] = [Number(numeric[1]), Number(numeric[2])];
  const named = /^(\d{1,2})\s+([A-Za-z]{3,})\.?$/.exec(text) ?? null;
  const namedFirst = /^([A-Za-z]{3,})\.?\s+(\d{1,2})$/.exec(text) ?? null;
  if (named) [day, month] = [Number(named[1]), monthOf(named[2])];
  if (namedFirst) [month, day] = [monthOf(namedFirst[1]), Number(namedFirst[2])];
  if (!month || !day) return null;
  const year = Number(today.slice(0, 4));
  const pad = (value: number) => String(value).padStart(2, "0");
  const thisYear = validDay(`${year}-${pad(month)}-${pad(day)}`);
  if (thisYear && thisYear <= today) return thisYear;
  return validDay(`${year - 1}-${pad(month)}-${pad(day)}`);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (name: string) => {
  const index = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  return index >= 0 ? index + 1 : null;
};
function validDay(day: string) {
  const date = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null;
}

/** The label a repayment gets: it names the person, so it counts against their share (shareProgress). */
export function repaymentLabel(input: { names: Array<string | null>; sender: string | null; expense?: { label: string | null; description: string } | null }) {
  const names = [...new Set(input.names.filter((name): name is string => !!name))];
  if (names.length) return `Reimbursement from ${names.join(", ")}`.slice(0, 200);
  if (input.expense) return `Reimbursement for ${input.expense.label || input.expense.description}`.slice(0, 200);
  return input.sender ? `Reimbursement from ${input.sender}`.slice(0, 200) : "Reimbursement";
}
