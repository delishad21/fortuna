/**
 * The Analytics "Month insights" tab for the web and the phone app: the
 * title, the pace comparison, the category changes and Big Spendings
 * (GET /api/analytics/insights). While a month runs, every comparison
 * is with the same days of earlier months, never with whole months.
 */

const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = LONG.map((name) => name.slice(0, 3));

const monthIndex = (month: string) => Number(month.slice(5, 7)) - 1;

/** "December" from "2026-12". */
export const longMonth = (month: string) => LONG[monthIndex(month)] ?? month;
/** "Dec" from "2026-12". */
export const shortMonth = (month: string) => SHORT[monthIndex(month)] ?? month;

export type RunningMonth = { asOf: string; elapsedDays: number; totalDays: number } | null | undefined;

/** "December so far" and "day 17 of 31" while it runs; "November 2026" once it's over. */
export const insightsTitle = (month: string, partial: RunningMonth) =>
  partial
    ? { title: `${longMonth(month)} so far`, detail: `day ${partial.elapsedDays} of ${partial.totalDays}` }
    : { title: `${longMonth(month)} ${month.slice(0, 4)}`, detail: null };

/** "Sep–Nov average", "Oct–Nov average" or "Nov average", for the months the average is of. */
export const averageName = (months: string[]) => {
  if (months.length === 0) return "Average";
  if (months.length === 1) return `${shortMonth(months[0])} average`;
  return `${shortMonth(months[0])}–${shortMonth(months[months.length - 1])} average`;
};

/** How the comparisons are worded: "vs same days of Nov" while the month runs, else "vs Nov". */
export const versus = (name: string, partial: RunningMonth) => (partial ? `vs same days of ${name}` : `vs ${name}`);

export type PaceSummary = {
  totalOut: number;
  previousMonth: string | null;
  previousTotalOut: number | null;
  spendingDelta: number | null;
  threeMonthAverage: number | null;
  threeMonthMonths?: string[];
  threeMonthDelta: number | null;
};

export type PaceBar = { key: "current" | "previous" | "average"; name: string; value: number; share: number };

/**
 * This month against last month and the three-month average, as bars on one
 * scale: the same days of each month while it runs, whole months after.
 */
export const paceBars = (month: string, summary: PaceSummary): PaceBar[] => {
  const rows: Array<Omit<PaceBar, "share">> = [{ key: "current", name: longMonth(month), value: summary.totalOut }];
  if (summary.previousMonth && summary.spendingDelta !== null) {
    rows.push({ key: "previous", name: longMonth(summary.previousMonth), value: summary.previousTotalOut ?? 0 });
  }
  // One earlier month makes the average the same as last month: not shown twice.
  if (summary.threeMonthAverage !== null && (summary.threeMonthMonths?.length ?? 0) > 1) {
    rows.push({ key: "average", name: averageName(summary.threeMonthMonths ?? []), value: summary.threeMonthAverage });
  }
  const max = Math.max(...rows.map((row) => row.value), 0);
  return rows.map((row) => ({ ...row, share: max > 0 ? row.value / max : 0 }));
};

export type CategoryChange = {
  key: string;
  name: string;
  color?: string | null;
  icon?: string | null;
  totalOut: number;
  previousTotalOut: number;
  delta: number;
  percentDelta: number | null;
};

export type ChangeRow = CategoryChange & {
  /** Spent on this month and not in the month compared with. */
  isNew: boolean;
  /** The bar's length against the largest change, 0 to 1. */
  share: number;
};

/** Categories whose spending changed, largest change first, with each bar's length. */
export const changeRows = (changes: CategoryChange[]): ChangeRow[] => {
  const rows = changes.filter((item) => Math.abs(item.delta) > 0.004).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const max = Math.max(...rows.map((item) => Math.abs(item.delta)), 0);
  return rows.map((item) => ({
    ...item,
    isNew: !(item.previousTotalOut > 0) && item.totalOut > 0,
    share: max > 0 ? Math.abs(item.delta) / max : 0,
  }));
};

/** "−90%" or "+979%"; null for a new category. */
export const percentText = (row: Pick<ChangeRow, "delta" | "previousTotalOut">) => {
  if (!(row.previousTotalOut > 0)) return null;
  const percent = Math.round((row.delta / row.previousTotalOut) * 100);
  return `${percent > 0 ? "+" : percent < 0 ? "−" : ""}${Math.abs(percent)}%`;
};

/** What Big Spendings adds to an entry the Transactions list shows. */
export type BigSpendingFacts = {
  id: string;
  amountOut: number | string | null;
  /** What it adds to the month's spending: its amount less what is paid or owed back. */
  spent: number;
  newMerchant: boolean;
  unusuallyLarge: boolean;
};

/** The month's largest entries, largest first (the server's order, kept if it ever changes). */
export const bigSpendings = <T extends BigSpendingFacts>(entries: T[] | undefined) =>
  [...(entries ?? [])].sort((a, b) => b.spent - a.spent);

/**
 * The small tags on a big spending: "New merchant", "Unusually large", and
 * "Your share $75.00" when less of it counts than it shows (paid or owed back).
 */
export const bigSpendingTags = (entry: BigSpendingFacts, money: (amount: number) => string) =>
  [
    entry.newMerchant ? "New merchant" : null,
    entry.unusuallyLarge ? "Unusually large" : null,
    entry.spent < Number(entry.amountOut ?? 0) - 0.004 ? `Your share ${money(entry.spent)}` : null,
  ].filter(Boolean) as string[];

/** How many rows the lists show before "Show all". */
export const INSIGHTS_LIMIT = 8;
