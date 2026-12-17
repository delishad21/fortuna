/**
 * The dashboard's account cards (web and phone): one per account with
 * spending this month, from the daily overview's monthToDate.accounts. Each
 * shows the month's figure, what waits for review, the change against the
 * same days of last month and when its statement closes.
 */

/** monthToDate.accounts[number] from GET /api/analytics/daily-overview. */
export type MonthAccount = {
  key: string;
  name: string;
  color: string;
  spent: number;
  transactionCount: number;
  /** Spent on the same days of last month (1st to today's day). */
  previousSameDay?: number;
  /** Entries on it still to review this month. */
  waiting?: { count: number; amountOut: number };
  /** savings | current | credit_card | other; null for "No account". */
  type?: string | null;
  /** The card used most this month, else its first. */
  last4?: string | null;
  /** The next statement closing expected, on or after today (YYYY-MM-DD). */
  statementCloses?: string | null;
};

export type AccountKind = "card" | "bank" | "wallet" | "transit";

/** What the account's round icon shows: transit for SimplyGo, else by its type. */
export const accountKind = (name: string, type: string | null | undefined): AccountKind =>
  /simplygo/i.test(name) ? "transit" : type === "credit_card" ? "card" : type === "savings" || type === "current" ? "bank" : "wallet";

/** The line under the name when there are no card digits. */
export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = {
  card: "Credit card",
  bank: "Bank account",
  wallet: "Wallet",
  transit: "Transit",
};

/**
 * This month against the same days of last month: up or down by a percentage
 * (more spending is bad), "new" when nothing was spent then, null when
 * neither month has anything (or the server didn't say).
 */
export type AccountChange =
  | { kind: "up" | "down"; percent: string; good: boolean }
  | { kind: "same" }
  | { kind: "new" };

export function accountChange(spent: number, previous: number | null | undefined): AccountChange | null {
  if (previous == null) return null;
  if (previous <= 0) return spent > 0 ? { kind: "new" } : null;
  const ratio = (spent - previous) / previous;
  const rounded = Math.round(Math.abs(ratio) * 100);
  if (rounded === 0) return { kind: "same" };
  const percent = rounded > 999 ? ">999%" : `${rounded}%`;
  return ratio > 0 ? { kind: "up", percent, good: false } : { kind: "down", percent, good: true };
}

/** "↘ 12%", "↗ 40%", "No change" or "New": the change's words, without "vs …". */
export const accountChangeText = (change: AccountChange) =>
  change.kind === "new" ? "New" : change.kind === "same" ? "No change" : `${change.kind === "up" ? "↗" : "↘"} ${change.percent}`;

/** The account has its own Transactions list ("No account" doesn't). */
export const accountHasList = (account: Pick<MonthAccount, "key">) => Boolean(account.key) && account.key !== "none";
