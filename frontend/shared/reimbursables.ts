/** owedBy: who owes it, by name; null when not assigned. */
export type ReimbursableFlag = { owed: number; note: string | null; owedBy?: string | null; resolvedAt?: string | null };
/** owedBy left out leaves it as it is; null clears it. */
export type ReimbursableInput = { amount?: number; note?: string | null; owedBy?: string | null };

export function flagFromRow(row: {
  reimbursable?: boolean | null;
  amountOut?: string | number | null;
  reimbursableAmount?: string | number | null;
  reimbursableNote?: string | null;
  reimbursableOwedBy?: string | null;
  reimbursementResolvedAt?: string | null;
}): ReimbursableFlag | null {
  return row.reimbursable ? {
    owed: Number(row.reimbursableAmount ?? row.amountOut),
    note: row.reimbursableNote ?? null,
    owedBy: row.reimbursableOwedBy ?? null,
    resolvedAt: row.reimbursementResolvedAt ?? null,
  } : null;
}

/**
 * The editor's fields as what to save. Owed by is optional: empty clears it,
 * or with keepOwedBy (several entries at once) leaves each as it is.
 */
export function reimbursementInput(
  value: string,
  note: string,
  amountOut?: number,
  owedBy?: { name: string; keepWhenEmpty?: boolean },
): ReimbursableInput {
  const amount = value.trim() ? Number(value) : undefined;
  if (amount !== undefined && (!/^\d*\.?\d{0,2}$/.test(value.trim()) || !Number.isFinite(amount) || !(amount > 0) || (amountOut && amount > amountOut)))
    throw new Error("Enter a positive amount up to the expense, with at most two decimals.");
  const name = owedBy ? cleanOwedBy(owedBy.name) : undefined;
  return {
    amount,
    note: note.trim() || null,
    ...(owedBy && (name || !owedBy.keepWhenEmpty) ? { owedBy: name || null } : {}),
  };
}

// ---------------------------------------------------------------- who owes it

export const OWED_BY_MAX = 80;

/** A name as saved: single spaces, trimmed, at most 80 characters ("" when empty). */
export const cleanOwedBy = (name: string | null | undefined) => (name ?? "").replace(/\s+/g, " ").trim().slice(0, OWED_BY_MAX);

/** What names match by: case and spacing don't matter. */
export const owedByKey = (name: string | null | undefined) => cleanOwedBy(name).toLocaleLowerCase();

/** The letter in a person's circle. */
export const initialOf = (name: string) => (cleanOwedBy(name).charAt(0) || "?").toLocaleUpperCase();

/** A name used before, for suggestions (most recently used first). */
export type OwedByName = { name: string; items: number; open: number; lastUsed: string };

/**
 * The suggestions to show under the Owed by input: the most recent names when
 * it is empty, else the names starting with what is typed, then those
 * containing it. The name typed exactly isn't suggested again.
 */
export function owedBySuggestions(names: Array<{ name: string }>, typed: string, limit = 6): string[] {
  const query = owedByKey(typed);
  const all = names.map((entry) => entry.name);
  if (!query) return all.slice(0, limit);
  const starts = all.filter((name) => owedByKey(name).startsWith(query) || owedByKey(name).split(" ").some((word) => word.startsWith(query)));
  const contains = all.filter((name) => !starts.includes(name) && owedByKey(name).includes(query));
  return [...starts, ...contains].filter((name) => owedByKey(name) !== query).slice(0, limit);
}

/** "Owed by Madeline · $7.40", or "Reimbursable · $7.40" when no one is assigned. */
export const owedSummary = (flag: Pick<ReimbursableFlag, "owed" | "owedBy">, format: (value: number) => string) =>
  `${flag.owedBy ? `Owed by ${flag.owedBy}` : "Reimbursable"} · ${format(flag.owed)}`;

/** How the suggested items were chosen (the matching order used). */
export const MATCH_LABELS = {
  exact: "Exact amount",
  exact_set: "Adds up exactly",
  near_set: "Adds up nearly",
  oldest_first: "Oldest first",
  date_range: "Within dates",
  closest_total: "Closest total",
  none: "No match",
};

/** The orders the user can match a repayment by on the Reimbursements tab. */
export const MATCH_ORDERS = [
  { value: "oldest_first", label: "Oldest first" },
  { value: "date_range", label: "Within a date range" },
  { value: "closest_total", label: "Closest total" },
] as const;
export type MatchOrder = (typeof MATCH_ORDERS)[number]["value"];

type Item = { id: string; date: string; label: string | null; description: string };
type OpenItem = Item & {
  outstanding: number;
  links: Array<Omit<Item, "id"> & { transactionId: string; amount: number }>;
  category?: { id: string; name: string; color: string; icon: string | null } | null;
  /** The merchant logo or receipt, shown in place of the category icon. */
  imageId?: string | null;
};
type ProposalLink = {
  transactionId: string;
  date: string;
  description: string;
  label: string | null;
  note?: string | null;
  owedBy?: string | null;
  owed?: number;
  outstanding: number;
  amount: number;
};
export type ReimbursementOverview = {
  owed: Array<OpenItem & { amountOut: number; owed: number; note: string | null; owedBy: string | null }>;
  unused: Array<OpenItem & { amountIn: number; suggestion?: { match: keyof typeof MATCH_LABELS; named: boolean; links: ProposalLink[]; unallocated: number; remainingOnItems: number } | null }>;
  totals: { owed: number; unused: number };
  /** Owed items still waiting for review: outside the lists and totals until reviewed. */
  waiting?: { count: number; owed: number };
  /** Resolved by hand (owed or unused), or a Reimbursement whose rest was given a category (rest). */
  resolved: Array<Item & { amount: number; note: string | null; owedBy?: string | null; kind?: "owed" | "unused" | "rest"; outstanding?: number; restCategory?: { id: string; name: string; color: string } | null }>;
};

export type RepaymentProposal = {
  transactionId: string;
  /** The money in, and what of it can still pay items back. */
  amountIn?: number;
  available?: number;
  match: keyof typeof MATCH_LABELS;
  named?: boolean;
  links: ProposalLink[];
  /** What the links add up to. */
  total?: number;
  remainingOnItems: number;
  unallocated: number;
  marksReimbursement: boolean;
};

/** Full matching of one money in against what is owed (the Reimbursements tab). */
export type RepaymentMatch = {
  repayment: { id: string; date: string; description: string; label: string | null; amountIn: number };
  available: number;
  order: MatchOrder;
  match: keyof typeof MATCH_LABELS;
  scope: "named" | "all";
  namedCount: number;
  candidates: Array<{
    transactionId: string;
    date: string;
    description: string;
    label: string | null;
    note: string | null;
    owedBy?: string | null;
    owed: number;
    outstanding: number;
    named: boolean;
    amount: number;
  }>;
  total: number;
  unallocated: number;
  remainingOnItems: number;
};

export type RepaymentLink = { transactionId: string; amount: number };

/** What the links add up to, in cents-safe dollars. */
export const linksTotal = (links: Array<{ amount: number }>) =>
  Math.round(links.reduce((sum, link) => sum + link.amount, 0) * 100) / 100;

/** "Looks like it pays back $X across N items" */
export const proposalSummary = (total: number, count: number, format: (value: number) => string) =>
  `Looks like it pays back ${format(total)} across ${count === 1 ? "1 item" : `${count} items`}`;

export type ReimbursableSummary = {
  countsAsOwn: boolean;
  spentFor: number;
  repaid: number;
  outstanding: number;
};

/** "Settles 24 items ($78.15)" */
export const settlesSummary = (total: number, count: number, format: (value: number) => string) =>
  `Settles ${count === 1 ? "1 item" : `${count} items`} (${format(total)})`;

/** The title without a "(Name)" at its end naming the person it's grouped under. Display only. */
export function withoutPerson(title: string, person: string | null) {
  if (!person) return title;
  const escaped = person.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return title.replace(new RegExp(`\\s*\\(${escaped}\\)\\s*$`, "i"), "").trim() || title;
}

export type OwedGroup<T> = {
  /** The person's name in lower case, or "" for items not assigned to anyone. */
  key: string;
  person: string | null;
  items: T[];
  total: number;
  /** The oldest item's date. */
  since: string;
};

/**
 * What is owed, by who owes it (owedBy; case doesn't matter, the newest
 * item's spelling names the group): the biggest total first, items not
 * assigned to anyone last, each group's items newest first.
 */
export function groupOwed<T extends { date: string; outstanding: number; owedBy?: string | null }>(rows: T[]): OwedGroup<T>[] {
  const groups = new Map<string, OwedGroup<T>>();
  const newestFirst = [...rows].sort((a, b) => b.date.localeCompare(a.date));
  for (const row of newestFirst) {
    const key = owedByKey(row.owedBy);
    const group = groups.get(key) ?? { key, person: key ? cleanOwedBy(row.owedBy) : null, items: [], total: 0, since: row.date };
    group.items.push(row);
    group.total = Math.round((group.total + row.outstanding) * 100) / 100;
    if (row.date < group.since) group.since = row.date;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => (a.key === "") !== (b.key === "") ? (a.key === "" ? 1 : -1) : b.total - a.total);
}

/** Who a suggestion's items are owed by, from what is owed. */
export function suggestionPeople(links: Array<{ transactionId: string }>, owed: Array<{ id: string; owedBy?: string | null }>) {
  const names = new Map(owed.map((row) => [row.id, row.owedBy]));
  const people = new Map<string, string>();
  for (const link of links) {
    const name = cleanOwedBy(names.get(link.transactionId));
    if (name && !people.has(owedByKey(name))) people.set(owedByKey(name), name);
  }
  return [...people.values()];
}

/** The proposal a money in's suggestion makes, for the card that confirms it. */
export function proposalFromSuggestion(row: ReimbursementOverview["unused"][number]): RepaymentProposal | null {
  const suggestion = row.suggestion;
  if (!suggestion?.links.length) return null;
  return {
    transactionId: row.id,
    amountIn: row.amountIn,
    available: row.outstanding,
    match: suggestion.match,
    named: suggestion.named,
    links: suggestion.links,
    total: linksTotal(suggestion.links),
    remainingOnItems: suggestion.remainingOnItems,
    unallocated: suggestion.unallocated,
    marksReimbursement: false,
  };
}
