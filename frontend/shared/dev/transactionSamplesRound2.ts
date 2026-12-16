/**
 * Round 2 of the transaction-row mockups (web /dev/transaction-styles-2, the
 * phone app's dev gallery): every design keeps a stripe on the row's left
 * edge in the category's colour and shows the account its own way. Adds what
 * round 1's samples lack: the staged import rows and the Review rows with
 * the states those pages need, and short names for the accounts.
 */

import { deepFill, UNCATEGORIZED_COLOR } from "../tint";
import { SAMPLE_ACCOUNTS, SAMPLE_CATEGORIES, SAMPLE_TRANSACTIONS, type SampleTransaction } from "./transactionSamples";

export const UNCATEGORIZED = { id: "uncategorized", name: "Uncategorized", color: UNCATEGORIZED_COLOR, icon: "circle-help" };

/** The stripe: the category's colour, deepened like the solid category tiles; grey without a category. */
export const stripeOf = (t: Pick<SampleTransaction, "category">) => deepFill(t.category?.color || UNCATEGORIZED_COLOR);

/** Account colour for a filled surface with white on it (badge, chip, band). */
export const accountFill = (t: Pick<SampleTransaction, "account">) => deepFill(t.account.color);

/** Short names, for badges, chips and legends. */
export const ACCOUNT_SHORT: Record<string, string> = {
  uob: "UOB",
  citi: "Citi",
  dbs: "DBS",
  ocbc: "OCBC",
  paylah: "PayLah",
  mari: "Mari",
  simplygo: "SimplyGo",
};
export const shortAccount = (t: Pick<SampleTransaction, "account">) => ACCOUNT_SHORT[t.account.id] ?? t.account.name;

/** What kind of account it is, for the glyph: a card, a bank account or a wallet. */
export const accountKind = (t: Pick<SampleTransaction, "account" | "card">): "card" | "bank" | "wallet" =>
  t.card || ["uob", "citi", "mari", "simplygo"].includes(t.account.id)
    ? "card"
    : t.account.id === "paylah"
      ? "wallet"
      : "bank";

/** "UOB ·· 4265", or the short name alone for an account without a card. */
export const accountWithCard = (t: Pick<SampleTransaction, "account" | "card">) =>
  t.card ? `${shortAccount(t)} ·· ${t.card.last4}` : shortAccount(t);

/** The accounts the sample list uses, in first-seen order: for legends. */
export const SAMPLE_LEGEND = Array.from(new Map(SAMPLE_TRANSACTIONS.map((t) => [t.account.id, t.account])).values());

/** The sample list grouped by account (busiest first), each with its card and what it spent. */
export function sampleByAccount(rows: SampleTransaction[] = SAMPLE_TRANSACTIONS) {
  const groups: { account: SampleTransaction["account"]; card: SampleTransaction["card"]; rows: SampleTransaction[]; spent: number; in: number }[] = [];
  for (const row of rows) {
    let group = groups.find((g) => g.account.id === row.account.id);
    if (!group) groups.push((group = { account: row.account, card: null, rows: [], spent: 0, in: 0 }));
    group.rows.push(row);
    group.card = group.card ?? row.card ?? null;
    if (row.linkage?.type === "internal") continue;
    group.spent += Number(row.amountOut || 0);
    group.in += Number(row.amountIn || 0);
  }
  return groups.sort((a, b) => b.rows.length - a.rows.length);
}

// ------------------------------------------------------------ staged import

/**
 * A staged row's state, as the import page shows it:
 * - needs_label: no label or category yet; it waits for one.
 * - duplicate: looks like a transaction already saved; left out by default.
 * - suggested: Fortuna filled the label and category; not confirmed.
 * - edited: you changed it here.
 * - ready: nothing to do.
 */
export type StagedState = "needs_label" | "duplicate" | "suggested" | "edited" | "ready";
export interface StagedSample {
  t: SampleTransaction;
  state: StagedState;
  selected: boolean;
  /** The words the row's note shows for its state. */
  note?: string;
}

const C = SAMPLE_CATEGORIES;
const A = SAMPLE_ACCOUNTS;
const visa = (last4: string) => ({ id: `card-${last4}`, last4, network: "visa", nickname: null });
const byId = (id: string) => SAMPLE_TRANSACTIONS.find((t) => t.id === id)!;

/** A Citi Cash Back+ statement, staged: one row in each state, newest first. */
const STAGED: StagedSample[] = [
  {
    t: { ...byId("t16") },
    state: "ready",
    selected: true,
  },
  {
    t: {
      id: "s02", date: "2026-12-12", label: "", description: "TADA*RIDE 88213 SINGAPORE SG", amountIn: null, amountOut: 14.3,
      currency: "SGD", category: UNCATEGORIZED, account: A.citi, card: visa("8812"), entrySource: "statement",
    },
    state: "needs_label",
    selected: true,
    note: "Needs a label",
  },
  {
    t: { ...byId("t03"), statementStatus: null, entrySource: "statement" },
    state: "duplicate",
    selected: false,
    note: "Already saved on 15 Dec",
  },
  {
    t: {
      id: "s04", date: "2026-12-12", label: "Kopitiam", description: "KOPITIAM BT TIMAH PLAZA SG", amountIn: null, amountOut: 5.6,
      currency: "SGD", category: C.dining, account: A.citi, card: visa("8812"), entrySource: "statement",
    },
    state: "suggested",
    selected: true,
    note: "Suggested",
  },
  {
    t: { ...byId("t10") },
    state: "edited",
    selected: true,
    note: "Edited",
  },
  {
    t: { ...byId("t07"), linkage: null, linkedTo: undefined },
    state: "ready",
    selected: true,
  },
];

export const SAMPLE_STAGED = [...STAGED].sort((a, b) => b.t.date.localeCompare(a.t.date));

// ------------------------------------------------------------ review

/**
 * A Review row's state:
 * - to_review: logged by the assistant or the phone; waits for a look. Has a reason.
 * - repayment: looks like money paying an expense back.
 * - reviewed: done (shown when the filter is All).
 * `selected` is the bulk selection (Mark reviewed, Correct…).
 */
export interface ReviewSample {
  t: SampleTransaction;
  state: "to_review" | "repayment" | "reviewed";
  selected: boolean;
  why?: string;
}

const REVIEW: ReviewSample[] = [
  { t: byId("t05"), state: "to_review", selected: false, why: "New merchant for PayLah, logged from the phone" },
  { t: { ...byId("t15"), reviewStatus: "to_review" }, state: "to_review", selected: true, why: "Logged in chat; not on its statement yet" },
  { t: { ...byId("t06"), reviewStatus: "to_review" }, state: "to_review", selected: true, why: "SGD amount is an estimate from ¥68,400" },
  {
    t: { ...byId("t08"), linkage: null, linkedTo: undefined, category: UNCATEGORIZED, reviewStatus: "to_review" },
    state: "repayment",
    selected: false,
    why: "Money in from Tan Wei Ling",
  },
  { t: { ...byId("t03"), reviewStatus: null }, state: "reviewed", selected: false },
];

/** Newest first, as the Review list shows them. */
export const SAMPLE_REVIEW = [...REVIEW].sort((a, b) => b.t.date.localeCompare(a.t.date));

/** Tone of a staged or review state's note. */
export const stateTone = (state: StagedState | ReviewSample["state"]): "amber" | "red" | "purple" | "neutral" | "green" =>
  state === "needs_label" || state === "to_review"
    ? "amber"
    : state === "duplicate"
      ? "red"
      : state === "suggested" || state === "repayment"
        ? "purple"
        : state === "reviewed"
          ? "green"
          : "neutral";

/** The note a Review row shows for its state. */
export const reviewNote = (r: ReviewSample) =>
  r.state === "to_review" ? "To review" : r.state === "repayment" ? "Looks like a repayment" : "Reviewed";

/** Round-2 designs, in order. */
export const ROUND2_NAMES = ["Badge", "Statement", "Calendar", "Wallets", "Bookends", "Eyebrow", "Timeline", "Glyph"] as const;
