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

export const MATCH_LABELS = {
  exact: "Exact amount",
  exact_set: "Adds up exactly",
  oldest_first: "Oldest first",
  none: "No match",
};

type Item = { id: string; date: string; label: string | null; description: string };
type OpenItem = Item & { outstanding: number; links: Array<Omit<Item, "id"> & { transactionId: string; amount: number }> };
export type ReimbursementOverview = {
  owed: Array<OpenItem & { amountOut: number; owed: number; note: string | null }>;
  unused: Array<OpenItem & { amountIn: number }>;
  totals: { owed: number; unused: number };
  resolved: Array<Item & { amount: number; note: string | null }>;
};

export type RepaymentProposal = {
  transactionId: string;
  match: keyof typeof MATCH_LABELS;
  links: Array<{ transactionId: string; date: string; description: string; label: string | null; outstanding: number; amount: number }>;
  remainingOnItems: number;
  unallocated: number;
  marksReimbursement: boolean;
};

export type ReimbursableSummary = {
  countsAsOwn: boolean;
  spentFor: number;
  repaid: number;
  outstanding: number;
};
