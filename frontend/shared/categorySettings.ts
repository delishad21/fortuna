/** What Settings › Categories needs to know about a category (web and mobile). */
export type CategoryForSettings = {
  id: string;
  name: string;
  tripOnly?: boolean;
  countInSpending?: boolean;
  transactionCount?: number;
  tripEntryCount?: number;
};

export const COUNT_IN_SPENDING = {
  label: "Count in spending",
  hint: "Off for money that isn't really spending, such as transfers or investments. Its entries stay in your ledger but are left out of totals and analytics.",
  offTag: "Not counted in spending",
} as const;

export const COUNT_REIMBURSABLE = {
  label: "Count what others owe me as my spending until it's repaid",
  hint: "Off: what others owe you is shown apart from your spending. On: it counts until it is repaid.",
} as const;

const entries = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;

/** "212 entries", "3 trip entries", "40 entries · 2 on trips" or "No entries". */
export function categoryEntryCountText(category: CategoryForSettings): string {
  const ledger = category.transactionCount ?? 0;
  const trips = category.tripEntryCount ?? 0;
  if (!ledger && !trips) return "No entries";
  if (!trips) return entries(ledger);
  if (!ledger) return `${trips} trip ${trips === 1 ? "entry" : "entries"}`;
  return `${entries(ledger)} · ${trips} on trips`;
}

/** The main list (A–Z) and the trip-only list (A–Z), as Settings shows them. */
export function splitCategoriesForSettings<T extends CategoryForSettings>(categories: readonly T[]) {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return {
    main: categories.filter((category) => !category.tripOnly).sort(byName),
    tripOnly: categories.filter((category) => category.tripOnly).sort(byName),
  };
}

/**
 * Where a category's entries can go when it's deleted: any other category,
 * except trip-only ones when ledger entries use it (those only hold trip
 * entries). `allowNone` says whether they may be left without a category,
 * which trip entries can't be.
 */
export function categoryMoveTargets<T extends CategoryForSettings>(categories: readonly T[], deleting: CategoryForSettings) {
  const hasLedger = (deleting.transactionCount ?? 0) > 0;
  const hasTrips = (deleting.tripEntryCount ?? 0) > 0;
  const { main, tripOnly } = splitCategoriesForSettings(categories.filter((category) => category.id !== deleting.id));
  return {
    needsChoice: hasLedger || hasTrips,
    targets: hasLedger ? main : [...main, ...tripOnly],
    allowNone: !hasTrips,
  };
}
