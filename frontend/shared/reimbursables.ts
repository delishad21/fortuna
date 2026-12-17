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

/** What renaming a person in Owed by does (or with preview, would do). */
export type OwedByRename = {
  /** The name as it was, and as it is now (an existing person's spelling when merged). */
  from: string;
  to: string;
  /** The person already called that, and how many entries they had: the two are merged. */
  merged: { name: string; items: number } | null;
  /** Entries owed by them, resolved ones included, and how many of those change. */
  items: number;
  updated: number;
  preview: boolean;
};

/** Why a new name can't be saved ("" when it can): it needs one, of at most 80 characters. */
export function renameProblem(name: string): string {
  const tidy = (name ?? "").replace(/\s+/g, " ").trim();
  if (!tidy) return "Enter a name";
  if (tidy.length > OWED_BY_MAX) return `A name is at most ${OWED_BY_MAX} characters`;
  return "";
}

const entries = (count: number) => (count === 1 ? "1 entry" : `${count} entries`);

/** The confirm for a merge: "Sam is already in Owed by (3 entries). Merge Madeline's 5 entries into Sam?" */
export const mergeConfirmText = (rename: Pick<OwedByRename, "from" | "items" | "merged">) =>
  rename.merged
    ? `${rename.merged.name} is already in Owed by (${entries(rename.merged.items)}). Merge ${rename.from}'s ${entries(rename.items)} into ${rename.merged.name}? They become one person.`
    : "";

/** After renaming: "Madeline is now Maddie (5 entries)." or "Merged Madeline into Sam (8 entries)." */
export const renameDoneText = (rename: Pick<OwedByRename, "from" | "to" | "items" | "merged">) =>
  rename.merged
    ? `Merged ${rename.from} into ${rename.to} (${entries(rename.items + rename.merged.items)}).`
    : `${rename.from} is now ${rename.to} (${entries(rename.items)}).`;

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

// ------------------------------------------------- a person's name in a title

/**
 * Words in brackets that aren't anyone's name ("Coffee (Large)", "Grab
 * (Refund)"). The same idea as the data service's owedByFromNote, which
 * reads a name off a note.
 */
const NOT_A_NAME = new Set([
  "the", "a", "an", "and", "or", "for", "from", "with", "to", "of", "on", "in", "at", "by", "i", "it", "this", "that",
  "me", "my", "mine", "her", "his", "their", "our", "your", "its", "she", "he", "him", "them", "you", "we", "us", "they",
  "half", "full", "all", "share", "shared", "part", "split", "owes", "owed", "paid", "pay", "payment", "back", "refund",
  "refunded", "reversal", "reversed", "reimbursement", "reimbursable", "transfer", "money", "cash", "paynow", "paylah",
  "dinner", "lunch", "breakfast", "brunch", "supper", "food", "meal", "meals", "drink", "drinks", "coffee", "tea", "snacks",
  "dessert", "groceries", "grocery", "taxi", "grab", "gojek", "uber", "cab", "bus", "mrt", "train", "flight", "flights",
  "hotel", "airbnb", "ticket", "tickets", "movie", "movies", "cinema", "concert", "gift", "gifts", "present", "rent", "bill",
  "bills", "utilities", "electricity", "internet", "phone", "subscription", "netflix", "spotify", "shopping", "clothes",
  "shoes", "trip", "holiday", "travel", "parking", "petrol", "fuel", "toll", "fare", "fee", "fees", "deposit", "loan",
  "birthday", "party", "wedding", "christmas", "order", "delivery", "misc", "other", "others", "stuff", "things", "items",
  "today", "yesterday", "tomorrow", "large", "medium", "small", "regular", "online", "contactless", "card", "debit",
  "credit", "annual", "monthly", "weekly", "yearly", "daily", "trial", "promo", "discount", "sale", "adult", "child",
  "senior", "student", "return", "single", "gst", "tax", "service", "charge", "estimate", "estimated", "pending",
  "sg", "uk", "eu", "hk", "jp", "kl", "nz", "au",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);
const PARTICLES = new Set(["bin", "binte", "binti", "bte", "van", "von", "de", "der", "den", "da", "del", "della", "di", "du", "al", "el", "la", "le", "s/o", "d/o"]);

/**
 * Whether bracketed text reads as a person's name: one to four capitalised
 * words ("Madeline", "Mary Ann", "Ahmad bin Ali"), none a common word
 * ("Large", "Refund", "Dec"), no digits, at most 40 characters.
 */
export function looksLikePersonName(text: string): boolean {
  const name = text.replace(/\s+/g, " ").trim();
  if (!name || name.length > 40) return false;
  const words = name.split(" ");
  if (words.length > 4) return false;
  return words.every(
    (word, index) =>
      !NOT_A_NAME.has(word.toLowerCase()) &&
      ((/^\p{Lu}[\p{L}'’.-]*$/u.test(word) && (/\p{Ll}/u.test(word) || word.length <= 2)) ||
        (index > 0 && PARTICLES.has(word.toLowerCase()))),
  );
}

/** A "(Name)" at the end of a title: the title before it and the name; null when there is none. */
export function trailingPerson(title: string): { base: string; name: string } | null {
  const match = /^(.*\S)\s*\(([^()]+)\)\s*$/su.exec(title);
  if (!match || !looksLikePersonName(match[2])) return null;
  return { base: match[1], name: match[2].replace(/\s+/g, " ").trim() };
}

/**
 * An entry's title as shown when it has an Owed by: a "(Name)" at its end
 * that names someone else shows the Owed by person instead ("MRT/Bus
 * (Madeline)" owed by Sam reads "MRT/Bus (Sam)"). Display only: the stored
 * text is never changed.
 */
export function titleForOwedBy(title: string, owedBy: string | null | undefined): string {
  const person = cleanOwedBy(owedBy);
  if (!person || !title) return title;
  const trailing = trailingPerson(title);
  if (!trailing || owedByKey(trailing.name) === owedByKey(person)) return title;
  return `${trailing.base} (${person})`;
}

/**
 * An entry's title: its label, else its description, with the Owed by person
 * in place of another name in brackets (titleForOwedBy). Display only.
 */
export function entryTitle(entry: {
  label?: string | null;
  description: string;
  /** false: no longer owed, so its Owed by doesn't count. */
  reimbursable?: boolean | null;
  reimbursableOwedBy?: string | null;
  owedBy?: string | null;
}): string {
  const title = entry.label?.trim() ? entry.label : entry.description;
  return entry.reimbursable === false ? title : titleForOwedBy(title, entry.owedBy ?? entry.reimbursableOwedBy);
}

/**
 * The title inside a person's group on Reimbursements, where the group already
 * names them: a "(Name)" at its end is dropped, whether it names them or
 * someone else (the group, from Owed by, wins). Display only.
 */
export function withoutPerson(title: string, person: string | null) {
  if (!person) return title;
  const trailing = trailingPerson(title);
  if (trailing) return trailing.base.trim() || title;
  // Their own name in any spelling ("(madeline)"), even when it doesn't read as a name.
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
