import {
  AnalyticsTransaction,
  buildCategoryBreakdown,
  formatMonthKey,
  getCategoryKey,
  getEffectiveOut,
  normalizeMerchant,
  serializeTransaction,
} from "./analytics.utils";

/**
 * The Analytics "Month insights" lists (GET /api/analytics/insights): what
 * changed per category against the previous month, and the month's Big
 * Spendings. While a month runs, the caller passes the previous month cut to
 * the same days, so the changes compare like with like.
 */

/** An entry above this, and above three times the month's average entry, is unusually large. */
export const UNUSUALLY_LARGE_FLOOR = 250;

/**
 * Spending per category against the previous month, largest change first:
 * every category with spending in either month, so one that dropped to
 * nothing shows too. Empty without a previous month to compare.
 */
export const buildCategoryChanges = (
  current: AnalyticsTransaction[],
  previous: AnalyticsTransaction[] | null,
) => {
  if (!previous) return [];
  const iconOf = new Map(
    [...current, ...previous].map((tx) => [getCategoryKey(tx), tx.category?.icon ?? null] as const),
  );
  const now = new Map(buildCategoryBreakdown(current).map((item) => [item.key, item]));
  const before = new Map(buildCategoryBreakdown(previous).map((item) => [item.key, item]));
  return [...new Set([...now.keys(), ...before.keys()])]
    .map((key) => {
      const item = (now.get(key) ?? before.get(key))!;
      const totalOut = now.get(key)?.totalOut || 0;
      const previousTotalOut = before.get(key)?.totalOut || 0;
      const delta = totalOut - previousTotalOut;
      return {
        key,
        name: item.name,
        color: item.color,
        icon: iconOf.get(key) ?? null,
        totalOut,
        totalIn: now.get(key)?.totalIn || 0,
        transactionCount: now.get(key)?.transactionCount || 0,
        previousTotalOut,
        delta,
        percentDelta: previousTotalOut ? Math.round((delta / previousTotalOut) * 1000) / 10 : null,
      };
    })
    .filter((item) => item.totalOut > 0 || item.previousTotalOut > 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
};

/** How many of the month's largest entries Big Spendings carries. */
export const BIG_SPENDINGS_LIMIT = 20;

/**
 * Big Spendings: the month's largest entries, largest first, by what each
 * adds to the month's spending total (getEffectiveOut: internal transfers,
 * reimbursements and what is paid or owed back count nothing), so money in
 * and fully repaid entries never show. `amountOut` is that amount. Tagged
 * "new merchant" when it is the first entry at a merchant never seen before
 * this month (with no earlier entries at all nothing is new), and "unusually
 * large" over three times the month's average entry and over
 * UNUSUALLY_LARGE_FLOOR.
 */
export const buildBigSpendings = (
  selected: AnalyticsTransaction[],
  earlier: AnalyticsTransaction[],
  limit = BIG_SPENDINGS_LIMIT,
) => {
  const known = new Set(earlier.map((tx) => normalizeMerchant(tx).key));
  const average = selected.length
    ? selected.reduce((sum, tx) => sum + getEffectiveOut(tx), 0) / selected.length
    : 0;
  const threshold = Math.max(average * 3, UNUSUALLY_LARGE_FLOOR);
  // The first entry at each merchant this month.
  const firstAt = new Map<string, string>();
  const byDate = [...selected].sort((a, b) => a.date.getTime() - b.date.getTime() || a.id.localeCompare(b.id));
  for (const tx of byDate) {
    const merchant = normalizeMerchant(tx).key;
    if (getEffectiveOut(tx) > 0 && !firstAt.has(merchant)) firstAt.set(merchant, tx.id);
  }
  return byDate
    .filter((tx) => getEffectiveOut(tx) > 0)
    .sort((a, b) => getEffectiveOut(b) - getEffectiveOut(a))
    .slice(0, limit)
    .map((tx) => {
      const merchant = normalizeMerchant(tx).key;
      return {
        ...serializeTransaction(tx),
        newMerchant: known.size > 0 && !known.has(merchant) && firstAt.get(merchant) === tx.id,
        unusuallyLarge: getEffectiveOut(tx) > threshold,
      };
    });
};

/** Entries before the month starts. */
export const entriesBefore = <T extends AnalyticsTransaction>(transactions: T[], month: string) =>
  transactions.filter((tx) => formatMonthKey(tx.date) < month);
