export type ReimbursableFlag = { owed: number; note: string | null; resolvedAt?: string | null };
export type ReimbursableInput = { amount?: number; note?: string | null };

export function flagFromRow(row: {
  reimbursable?: boolean | null;
  amountOut?: string | number | null;
  reimbursableAmount?: string | number | null;
  reimbursableNote?: string | null;
  reimbursementResolvedAt?: string | null;
}): ReimbursableFlag | null {
  return row.reimbursable ? {
    owed: Number(row.reimbursableAmount ?? row.amountOut),
    note: row.reimbursableNote ?? null,
    resolvedAt: row.reimbursementResolvedAt ?? null,
  } : null;
}

export function reimbursementInput(value: string, note: string, amountOut?: number): ReimbursableInput {
  const amount = value.trim() ? Number(value) : undefined;
  if (amount !== undefined && (!/^\d*\.?\d{0,2}$/.test(value.trim()) || !Number.isFinite(amount) || !(amount > 0) || (amountOut && amount > amountOut)))
    throw new Error("Enter a positive amount up to the expense, with at most two decimals.");
  return { amount, note: note.trim() || null };
}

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
type OpenItem = Item & { outstanding: number; links: Array<Omit<Item, "id"> & { transactionId: string; amount: number }> };
type ProposalLink = { transactionId: string; date: string; description: string; label: string | null; note?: string | null; owed?: number; outstanding: number; amount: number };
export type ReimbursementOverview = {
  owed: Array<OpenItem & { amountOut: number; owed: number; note: string | null }>;
  unused: Array<OpenItem & { amountIn: number; suggestion?: { match: keyof typeof MATCH_LABELS; named: boolean; links: ProposalLink[]; unallocated: number; remainingOnItems: number } | null }>;
  totals: { owed: number; unused: number };
  /** Resolved by hand (owed or unused), or a Reimbursement whose rest was given a category (rest). */
  resolved: Array<Item & { amount: number; note: string | null; kind?: "owed" | "unused" | "rest"; outstanding?: number; restCategory?: { id: string; name: string; color: string } | null }>;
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
  candidates: Array<{ transactionId: string; date: string; description: string; label: string | null; note: string | null; owed: number; outstanding: number; named: boolean; amount: number }>;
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
