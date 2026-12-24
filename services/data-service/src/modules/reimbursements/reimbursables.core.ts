/**
 * Pure rules for reimbursements, kept free of database access so they can be
 * unit tested; the service (reimbursables.service.ts) loads rows and writes
 * through the links service.
 *
 * An expense is Reimbursable (with what is owed back and a free-text note); money
 * in is a Reimbursement. Links between them are optional. The Reimbursements tab
 * lists what is still owed and money in not used up, each with what is left;
 * Mark resolved takes a row off whatever its amounts.
 */

import { EPSILON, money } from "./links.core";

export type ListLink = { reimbursementId: string; expenseId: string; amount: number };

export type OwedInput = { id: string; owed: number; resolved: boolean };
export type MoneyInInput = { id: string; amountIn: number; resolved: boolean };

export type OwedLine = { id: string; owed: number; covered: number; outstanding: number };
export type UnusedLine = { id: string; amountIn: number; used: number; outstanding: number };

/**
 * The tab's two lists. Owed to me: reimbursables not resolved whose linked
 * reimbursements cover less than is owed. Unused money in: reimbursements not
 * resolved whose links use less than came in. Only saved links count. Covering
 * more than is owed (an expense paid back in full when only part was owed)
 * leaves nothing outstanding.
 */
export function reimbursementLists(input: { reimbursables: OwedInput[]; reimbursements: MoneyInInput[]; links: ListLink[] }) {
  const covered = new Map<string, number>();
  const used = new Map<string, number>();
  for (const link of input.links) {
    covered.set(link.expenseId, (covered.get(link.expenseId) || 0) + link.amount);
    used.set(link.reimbursementId, (used.get(link.reimbursementId) || 0) + link.amount);
  }
  const owed: OwedLine[] = [];
  for (const item of input.reimbursables) {
    if (item.resolved) continue;
    const paid = money(covered.get(item.id) || 0);
    const outstanding = money(Math.max(item.owed - paid, 0));
    if (outstanding > EPSILON) owed.push({ id: item.id, owed: money(item.owed), covered: paid, outstanding });
  }
  const unused: UnusedLine[] = [];
  for (const item of input.reimbursements) {
    if (item.resolved) continue;
    const spent = money(used.get(item.id) || 0);
    const outstanding = money(Math.max(item.amountIn - spent, 0));
    if (outstanding > EPSILON) unused.push({ id: item.id, amountIn: money(item.amountIn), used: spent, outstanding });
  }
  return {
    owed,
    unused,
    totals: {
      owed: money(owed.reduce((sum, item) => sum + item.outstanding, 0)),
      unused: money(unused.reduce((sum, item) => sum + item.outstanding, 0)),
    },
  };
}

/**
 * Where an expense stands: not_marked (no one owes it and no repayment is
 * linked), open (owed, nothing repaid), partly_repaid, repaid (also an
 * expense never marked that a repayment is linked to: nothing more is owed)
 * or resolved (taken off the tab by hand, whatever its amounts).
 */
export const REIMBURSEMENT_STATES = ["not_marked", "open", "partly_repaid", "repaid", "resolved"] as const;
export type ReimbursementState = (typeof REIMBURSEMENT_STATES)[number];
export function reimbursementState(row: { marked: boolean; owed: number; covered: number; resolved: boolean }): ReimbursementState {
  if (row.resolved) return "resolved";
  if (!row.marked) return row.covered > EPSILON ? "repaid" : "not_marked";
  if (money(row.owed - row.covered) <= EPSILON) return "repaid";
  return row.covered > EPSILON ? "partly_repaid" : "open";
}

/**
 * What is owed when an expense is marked reimbursable: the whole amount unless
 * a smaller amount is given. Null when the amount can't be owed.
 */
export function owedAmount(amountOut: number, amount?: number | null): number | null {
  if (!(amountOut > 0)) return null;
  if (amount === undefined || amount === null) return money(amountOut);
  if (!Number.isFinite(amount) || amount <= 0 || amount - amountOut > EPSILON) return null;
  return money(amount);
}

const NOT_OWED = new Set(["no", "none", "not shared", "not reimbursable", "mine", "just me", "only me", "nobody", "no one"]);

/**
 * Reads the answer to a reimbursable question as what is owed: "Full" (or
 * "All"), "Half", "1/3", "50%" or an amount ("12.50", "S$12.50"). "Not
 * shared", "No" or "Mine" means nothing is owed. A trailing note in brackets
 * is ignored ("Half (S$48)"). Null when it says neither.
 */
export function owedFromAnswer(text: string, amountOut: number): number | "not_owed" | null {
  const value = text.trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").replace(/[.!]+$/, "").trim();
  if (!value) return null;
  if (NOT_OWED.has(value) || value.startsWith("not ")) return "not_owed";
  const fraction = (part: number) => (part > 0 && part <= 1 ? money(amountOut * part) : null);
  if (["full", "all", "all of it", "the full amount", "in full"].includes(value)) return money(amountOut);
  if (value === "half") return fraction(0.5);
  const percent = /^(\d+(?:\.\d+)?)\s*%$/.exec(value);
  if (percent) return fraction(Number(percent[1]) / 100);
  const ratio = /^(\d+)\s*\/\s*(\d+)$/.exec(value);
  if (ratio) return Number(ratio[2]) ? fraction(Number(ratio[1]) / Number(ratio[2])) : null;
  const amount = /^(?:sgd\s*|s?\$\s*)?(\d+(?:\.\d{1,2})?)$/.exec(value);
  if (amount) return owedAmount(amountOut, Number(amount[1]));
  return null;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words too common in notes to say who or what a payment is for. */
const COMMON = new Set([
  "the", "and", "for", "her", "his", "its", "our", "their", "half", "full", "owes", "owed", "paid", "pay", "back",
  "from", "with", "share", "shared", "part", "split", "me", "she", "him", "them", "you", "to", "of", "on", "in",
  "reimbursement", "reimbursable", "transfer", "payment", "money",
]);

/** The words of a note that can name who pays it back: three or more letters, not common words. */
export function noteWords(note: string | null | undefined) {
  return [...new Set((note || "").split(/[^\p{L}\p{N}]+/u).map((word) => word.trim()).filter((word) => /\p{L}{3,}/u.test(word) && !COMMON.has(word.toLowerCase())))];
}

/** Matches text naming any word of the note, as a whole word in any case. */
export function noteMatcher(note: string | null | undefined) {
  const patterns = noteWords(note).map((word) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(word)}(?=$|[^\\p{L}\\p{N}])`, "iu"));
  return (...texts: Array<string | null | undefined>) =>
    patterns.length > 0 && patterns.some((pattern) => texts.some((text) => !!text && pattern.test(text)));
}

export type OpenItem = {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  outstanding: number;
};

/**
 * How the items were chosen: one item owing exactly the amount (exact), items
 * adding up exactly (exact_set) or nearly (near_set), the oldest first
 * (oldest_first), the oldest first within dates (date_range), or the items
 * adding up closest to the amount (closest_total).
 */
export type AllocationMatch = "exact" | "exact_set" | "near_set" | "oldest_first" | "date_range" | "closest_total" | "none";

/** The orders the user can match by on the Reimbursements tab. */
export const MATCH_ORDERS = ["oldest_first", "date_range", "closest_total"] as const;
export type MatchOrder = (typeof MATCH_ORDERS)[number];

export type Allocation = {
  match: AllocationMatch;
  links: Array<{ transactionId: string; amount: number }>;
  /** What the reimbursement covers beyond the proposed items (stays unused). */
  unallocated: number;
  /** What the proposed items still owe after this reimbursement (a partial payment). */
  remainingOnItems: number;
};

const cents = (value: number) => Math.round(value * 100);
const byAge = (a: OpenItem, b: OpenItem) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

/** Above this many item × cent steps the exact search is skipped (it stays fast). */
const SEARCH_LIMIT = 30_000_000;

/** How far below the amount a set may add up and still count as nearly: $1, or 0.5% of a larger amount. */
export const nearGap = (totalCents: number) => Math.max(100, Math.round(totalCents * 0.005));

/**
 * The items (oldest preferred) adding up closest to `target` cents without
 * going over, at most `maxGap` short. Null when none comes that close, or
 * when there are too many items for the search.
 */
export function closestSubset<T extends OpenItem>(target: number, items: T[], maxGap = target): T[] | null {
  const amounts = items.map((item) => cents(item.outstanding));
  if (target <= 0 || !items.length || items.length * target > SEARCH_LIMIT) return null;
  // reach[s]: the item that first made s reachable (older items first), -1 when not yet; 0 is the start.
  const reach = new Int32Array(target + 1).fill(-1);
  reach[0] = -2;
  for (let index = 0; index < items.length; index += 1) {
    const amount = amounts[index];
    if (amount <= 0 || amount > target) continue;
    for (let sum = target; sum >= amount; sum -= 1)
      if (reach[sum] === -1 && reach[sum - amount] !== -1) reach[sum] = index;
    if (reach[target] !== -1) break;
  }
  for (let sum = target; sum > 0 && sum >= target - maxGap; sum -= 1) {
    if (reach[sum] === -1) continue;
    const chosen: T[] = [];
    for (let left = sum; left > 0; left -= amounts[reach[left]]) chosen.push(items[reach[left]]);
    return chosen.sort(byAge);
  }
  return null;
}

/** Pays the items off in the order given, the last one partly. */
function inOrder(available: number, items: OpenItem[], match: AllocationMatch): Allocation {
  const links: Allocation["links"] = [];
  let left = cents(available);
  let remainingOnItems = 0;
  for (const item of items) {
    if (left <= 0) break;
    const owing = cents(item.outstanding);
    const take = Math.min(owing, left);
    links.push({ transactionId: item.id, amount: take / 100 });
    remainingOnItems += owing - take;
    left -= take;
  }
  return links.length
    ? { match, links, unallocated: money(left / 100), remainingOnItems: money(remainingOnItems / 100) }
    : { match: "none", links: [], unallocated: money(Math.max(available, 0)), remainingOnItems: 0 };
}

const whole = (available: number, chosen: OpenItem[], match: AllocationMatch): Allocation => ({
  match,
  links: chosen.map((item) => ({ transactionId: item.id, amount: money(item.outstanding) })),
  unallocated: money(Math.max(cents(available) - chosen.reduce((sum, item) => sum + cents(item.outstanding), 0), 0) / 100),
  remainingOnItems: 0,
});

/** Open items owing something, dated on or before the payment, oldest first. */
function openBefore(items: OpenItem[], repaymentDate?: string) {
  return items.filter((item) => cents(item.outstanding) > 0 && (!repaymentDate || item.date <= repaymentDate)).sort(byAge);
}

/**
 * How a reimbursement of `available` pays off open items dated on or before
 * the payment: one item owing exactly that much (the oldest such), else items
 * adding up exactly (the oldest run, one month's, or any set, older items
 * preferred), else items adding up nearly (within nearGap), else the oldest
 * items first, the last one partly.
 */
export function proposeAllocation(available: number, items: OpenItem[], repaymentDate?: string): Allocation {
  const total = cents(available);
  const open = openBefore(items, repaymentDate);
  if (total <= 0 || !open.length) return { match: "none", links: [], unallocated: money(Math.max(available, 0)), remainingOnItems: 0 };

  const single = open.find((item) => cents(item.outstanding) === total);
  if (single) return whole(available, [single], "exact");

  // The oldest items, in order, adding up exactly.
  let sum = 0;
  for (let index = 0; index < open.length; index += 1) {
    sum += cents(open[index].outstanding);
    if (sum === total) return whole(available, open.slice(0, index + 1), "exact_set");
    if (sum > total) break;
  }
  // One month's items adding up exactly (e.g. "September spending").
  const months = new Map<string, OpenItem[]>();
  for (const item of open) months.set(item.date.slice(0, 7), [...(months.get(item.date.slice(0, 7)) || []), item]);
  for (const monthItems of months.values()) {
    if (monthItems.reduce((acc, item) => acc + cents(item.outstanding), 0) === total)
      return whole(available, monthItems, "exact_set");
  }
  // Any set adding up exactly, or nearly; everything owed when it all comes to less is not "nearly".
  const owedInAll = open.reduce((acc, item) => acc + cents(item.outstanding), 0);
  if (owedInAll > total) {
    const set = closestSubset(total, open, nearGap(total));
    if (set) {
      const setTotal = set.reduce((acc, item) => acc + cents(item.outstanding), 0);
      return whole(available, set, setTotal === total ? "exact_set" : "near_set");
    }
  }
  return inOrder(available, open, "oldest_first");
}

/**
 * Matches a reimbursement against open items in the order the user picks:
 * oldest first, oldest first within dates (dateFrom/dateTo, YYYY-MM-DD), or the
 * items adding up closest to the amount. Only items dated on or before the
 * payment count.
 */
export function matchAllocation(
  order: MatchOrder,
  available: number,
  items: OpenItem[],
  options: { repaymentDate?: string; dateFrom?: string; dateTo?: string } = {},
): Allocation {
  const open = openBefore(items, options.repaymentDate);
  if (order === "date_range") {
    const inRange = open.filter((item) => (!options.dateFrom || item.date >= options.dateFrom) && (!options.dateTo || item.date <= options.dateTo));
    return inOrder(available, inRange, "date_range");
  }
  if (order === "closest_total") {
    const total = cents(available);
    const owedInAll = open.reduce((acc, item) => acc + cents(item.outstanding), 0);
    if (owedInAll <= total) return open.length ? whole(available, open, "closest_total") : inOrder(available, open, "closest_total");
    const set = closestSubset(total, open);
    return set ? whole(available, set, "closest_total") : inOrder(available, open, "oldest_first");
  }
  return inOrder(available, open, "oldest_first");
}

/**
 * The links Fortuna suggests for money in, or null: among open items whose
 * note or Owed by names a word of the money in's text, any allocation; without such
 * items, only an exact one (one item, or items adding up exactly) among all
 * open items. Only items dated on or before the payment count. A suggestion
 * is never applied without the user.
 */
export function suggestAllocation(
  moneyIn: { date: string; available: number; texts: Array<string | null | undefined> },
  items: Array<OpenItem & { note: string | null; owedBy?: string | null; shares?: PersonLeft[] }>,
): (Allocation & { named: boolean }) | null {
  if (moneyIn.available <= EPSILON) return null;
  const named = forPayer(moneyIn.texts, namedItems(moneyIn.texts, items));
  if (named.length) {
    const allocation = proposeAllocation(moneyIn.available, named, moneyIn.date);
    if (allocation.match !== "none") return { ...allocation, named: true };
  }
  const allocation = proposeAllocation(moneyIn.available, items, moneyIn.date);
  return allocation.match === "exact" || allocation.match === "exact_set" ? { ...allocation, named: false } : null;
}

/**
 * The open items whose note or Owed by names a word of the money in's text
 * (a PayNow "FROM PRIYA NAIR" names items owed by Priya).
 */
export function namedItems<T extends { note: string | null; owedBy?: string | null }>(texts: Array<string | null | undefined>, items: T[]) {
  return items.filter((item) => noteMatcher([item.owedBy, item.note].filter(Boolean).join(" "))(...texts));
}

/** One person's share of an open item and what they still have to pay back. */
export type PersonLeft = { name: string | null; left: number };

/**
 * What a repayment naming people can pay back on an expense owed by several:
 * what those people have left (null when it names no one on it). A PayNow
 * from Alice suggests Alice's share of a dinner, not the whole of it.
 */
export function namedLeft(texts: Array<string | null | undefined>, shares: PersonLeft[] | undefined): number | null {
  if (!shares || shares.length < 2) return null;
  const named = shares.filter((share) => share.name && noteMatcher(share.name)(...texts));
  if (!named.length) return null;
  return money(named.reduce((sum, share) => sum + Math.max(share.left, 0), 0));
}

/**
 * Named items as the payer can pay them back: an item owed by several people
 * offers what the people the money in names have left on it (never more than
 * the item has outstanding), and drops out when they have paid their part.
 */
export function forPayer<T extends OpenItem & { shares?: PersonLeft[] }>(texts: Array<string | null | undefined>, items: T[]): T[] {
  return items
    .map((item) => {
      const left = namedLeft(texts, item.shares);
      return left === null ? item : { ...item, outstanding: money(Math.min(left, item.outstanding)) };
    })
    .filter((item) => item.outstanding > EPSILON);
}

/** The reimbursable part of a transaction as the APIs show it, or null. */
export function reimbursableOf(row: {
  reimbursable?: boolean | null;
  reimbursableAmount?: unknown;
  reimbursableNote?: string | null;
  reimbursableOwedBy?: string | null;
  reimbursementResolvedAt?: Date | string | null;
  /** The people who owe it, when loaded (reimbursable_shares, in order). */
  reimbursableShares?: Array<{ id: string; name: string | null; amount: unknown; note: string | null }>;
}) {
  if (!row.reimbursable) return null;
  return {
    owed: money(Number(row.reimbursableAmount ?? 0)),
    note: row.reimbursableNote ?? null,
    /** The names joined ("Alice, Bob"); null when no one is named. */
    owedBy: row.reimbursableOwedBy ?? null,
    resolved: !!row.reimbursementResolvedAt,
    ...(row.reimbursableShares
      ? { shares: row.reimbursableShares.map((share) => ({ id: share.id, name: share.name, owed: money(Number(share.amount)), note: share.note })) }
      : {}),
  };
}

// ---------------------------------------------------------------- who owes it

export const OWED_BY_MAX = 80;

/** A name as stored: trimmed, single spaces; null when empty. Undefined stays undefined (leave as is). */
export function cleanOwedBy(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const name = (value ?? "").replace(/\s+/g, " ").trim();
  return name ? name.slice(0, OWED_BY_MAX) : null;
}

/** The key names match by: case and spacing don't matter. */
export const owedByKey = (name: string) => name.replace(/\s+/g, " ").trim().toLocaleLowerCase();

/** Words a note may start with that aren't anyone's name (kept in step with the migration's list). */
const NOT_A_NAME = new Set([
  "the", "a", "an", "and", "or", "for", "from", "with", "to", "of", "on", "in", "at", "by", "i", "it", "this", "that",
  "me", "my", "mine", "her", "his", "their", "our", "your", "its", "she", "he", "him", "them", "you", "we", "us", "they",
  "half", "full", "all", "share", "shared", "part", "split", "owes", "owed", "paid", "pay", "payment", "back", "refund",
  "reimbursement", "reimbursable", "transfer", "money", "cash", "paynow", "paylah",
  "dinner", "lunch", "breakfast", "brunch", "supper", "food", "meal", "meals", "drink", "drinks", "coffee", "tea", "snacks", "dessert",
  "groceries", "grocery", "taxi", "grab", "gojek", "uber", "cab", "bus", "mrt", "train", "flight", "flights", "hotel", "airbnb",
  "ticket", "tickets", "movie", "movies", "cinema", "concert", "gift", "gifts", "present", "rent", "bill", "bills", "utilities",
  "electricity", "internet", "phone", "subscription", "netflix", "spotify", "shopping", "clothes", "shoes", "trip", "holiday",
  "travel", "parking", "petrol", "fuel", "toll", "fare", "fee", "fees", "deposit", "loan", "birthday", "party", "wedding", "christmas",
  "order", "delivery", "misc", "other", "others", "stuff", "things", "items", "today", "yesterday", "tomorrow",
  "january", "february", "march", "july", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);
const PARTICLES = new Set(["bin", "binte", "binti", "bte", "van", "von", "de", "der", "den", "da", "del", "della", "di", "du", "al", "el", "la", "le", "s/o", "d/o"]);

/**
 * Who owes it, when the note says so confidently, for the migration's
 * backfill (20261217000200_reimbursable_owed_by, which does the same in SQL):
 * the note starts with a name followed by ":", ",", "(", a dash or a new line,
 * or is just a name. A name is one to four capitalised words ("Mary Ann",
 * "Ahmad bin Ali"), none a common word ("Dinner", "Half", "Dec"). Anything
 * else (lower case, a sentence, "Madeline's share") is null.
 */
export function owedByFromNote(note: string | null | undefined): string | null {
  // As the SQL does it: btrim (spaces only), cut at the first separator, single spaces.
  const head = (note || "")
    .replace(/^ +| +$/g, "")
    .replace(/\s*(\n|[:,(]|\s-\s|[–—])[\s\S]*$/u, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!head || head.length > 40) return null;
  const words = head.split(" ");
  if (words.length > 4) return null;
  const nameWord = (word: string, index: number) =>
    !NOT_A_NAME.has(word.toLowerCase()) &&
    ((/^\p{Lu}[\p{L}'’.-]*$/u.test(word) && (/\p{Ll}/u.test(word) || word.length <= 2)) || (index > 0 && PARTICLES.has(word.toLowerCase())));
  return words.every(nameWord) ? head : null;
}
