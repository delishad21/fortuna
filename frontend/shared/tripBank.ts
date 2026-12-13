/**
 * Adding bank transactions to a trip: what each row can become, its defaults,
 * and the request it makes. Shared by the web modal and the phone screen.
 */

export type TripBankEntryType = "spending" | "funding_in" | "reimbursement" | "funding_out" | "settlement";

export type BankDirection = "in" | "out";

export const TRIP_BANK_ENTRY_TYPES: Array<{
  value: TripBankEntryType;
  label: string;
  /** Which bank rows it fits: money out or money in. */
  direction: BankDirection;
  hint: string;
}> = [
  { value: "spending", label: "Spending", direction: "out", hint: "Paid straight from the bank (a booking, a card payment abroad)." },
  { value: "funding_in", label: "Wallet top-up", direction: "out", hint: "Bank money into a trip wallet; what you spend from the wallet is the spending." },
  { value: "settlement", label: "Settlement", direction: "out", hint: "Paying someone back; not counted as spending again." },
  { value: "reimbursement", label: "Money back", direction: "in", hint: "A repayment or refund for the trip. Link a booking refund to its purchase in Reimbursements." },
  { value: "funding_out", label: "Wallet to bank", direction: "in", hint: "SGD taken out of a trip wallet back to the bank." },
];

export const tripBankEntryTypeLabel = (type: TripBankEntryType) =>
  TRIP_BANK_ENTRY_TYPES.find((option) => option.value === type)?.label ?? type;

export interface BankCandidate {
  id: string;
  amountIn: number | null;
  amountOut: number | null;
  category?: { id: string; name: string } | null;
  /** Already behind a trip record: this trip's or another's. */
  usedBy?: { tripId: string; tripName: string; thisTrip: boolean } | null;
}

export const bankDirection = (candidate: Pick<BankCandidate, "amountIn" | "amountOut">): BankDirection =>
  Number(candidate.amountOut || 0) > 0 ? "out" : "in";

export const entryTypesFor = (direction: BankDirection) =>
  TRIP_BANK_ENTRY_TYPES.filter((option) => option.direction === direction);

export const fitsDirection = (type: TripBankEntryType, direction: BankDirection) =>
  TRIP_BANK_ENTRY_TYPES.some((option) => option.value === type && option.direction === direction);

/** Categories that are linkage marks in the main ledger, not things a trip spends on. */
const NOT_TRIP_CATEGORIES = new Set(["internal", "reimbursement", "uncategorized"]);

/** Whether a bank category should be copied automatically. */
export const isTripCategory = (category: { name: string }) =>
  !NOT_TRIP_CATEGORIES.has(category.name.trim().toLowerCase());

/** The categories a trip's pickers offer, by name. */
export function tripCategoryOptions<T extends { name: string }>(categories: T[]): T[] {
  return categories
    .filter((category) => category.name.trim().toLowerCase() !== "uncategorized")
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export interface BankRowDraft {
  entryType: TripBankEntryType;
  categoryId: string;
  counterpartyId: string;
  /** Wallet top-ups and wallet-to-bank rows: the wallet and its amount in the wallet's currency. */
  walletId?: string;
  walletAmount?: string;
}

/** Whether a type moves money in or out of a trip wallet. */
export const usesWallet = (type: TripBankEntryType) => type === "funding_in" || type === "funding_out";

/**
 * A row's starting type and category: spending for money out, a reimbursement
 * for money in, and the main ledger's category when it is one a trip can use.
 */
export function defaultBankRowDraft(
  candidate: BankCandidate,
  categories: Array<{ id: string; name: string }>,
): BankRowDraft {
  const mainCategory = candidate.category
    ? categories.find((category) => category.id === candidate.category?.id)
    : undefined;
  return {
    entryType: bankDirection(candidate) === "out" ? "spending" : "reimbursement",
    categoryId: mainCategory && isTripCategory(mainCategory) ? mainCategory.id : "",
    counterpartyId: "",
  };
}

/** A bulk change on a row; a type that doesn't fit its direction leaves the row as it was. */
export function applyBulkToRow(
  candidate: Pick<BankCandidate, "amountIn" | "amountOut">,
  draft: BankRowDraft,
  change: Partial<BankRowDraft>,
): BankRowDraft {
  if (change.entryType && !fitsDirection(change.entryType, bankDirection(candidate))) {
    const { entryType: _skip, ...rest } = change;
    return { ...draft, ...rest };
  }
  return { ...draft, ...change };
}

export interface AddFromBankItem {
  transactionId: string;
  entryType: TripBankEntryType;
  categoryId: string | null;
  counterpartyId: string | null;
  walletId?: string;
  walletAmount?: number;
}

export type AddFromBankPayload<FundingOut> = {
  items: AddFromBankItem[];
  fundingOut: FundingOut | null;
};

/**
 * The add-from-bank request for the selected rows, or what to fix first: a
 * row already in a trip, a type that doesn't fit money in or out, or a
 * settlement without the person it paid back.
 */
export function buildAddFromBankPayload<FundingOut>(
  rows: Array<{ candidate: BankCandidate; draft: BankRowDraft; label?: string }>,
  fundingOut: FundingOut | null,
): { ok: true; payload: AddFromBankPayload<FundingOut> } | { ok: false; error: string } {
  if (rows.length === 0) return { ok: false, error: "Select at least one transaction to add." };
  const items: AddFromBankItem[] = [];
  for (const { candidate, draft, label } of rows) {
    const name = label ? `“${label}”` : "A selected transaction";
    if (candidate.usedBy) {
      return {
        ok: false,
        error: `${name} is already in ${candidate.usedBy.thisTrip ? "this trip" : `the trip “${candidate.usedBy.tripName}”`}.`,
      };
    }
    const direction = bankDirection(candidate);
    if (!fitsDirection(draft.entryType, direction)) {
      return {
        ok: false,
        error: `${name} is money ${direction}, so it can't be ${tripBankEntryTypeLabel(draft.entryType).toLowerCase()}.`,
      };
    }
    if (draft.entryType === "settlement" && !draft.counterpartyId) {
      return { ok: false, error: `Choose who ${name} paid back.` };
    }
    if (draft.entryType === "funding_in" && !draft.walletId) {
      return { ok: false, error: `Choose the wallet ${name} topped up.` };
    }
    const walletAmount = Number(draft.walletAmount || 0);
    if (usesWallet(draft.entryType) && draft.walletAmount && !(walletAmount > 0)) {
      return { ok: false, error: `Enter the wallet amount for ${name}.` };
    }
    items.push({
      transactionId: candidate.id,
      entryType: draft.entryType,
      categoryId: draft.entryType === "spending" ? draft.categoryId || null : null,
      counterpartyId: draft.entryType === "settlement" ? draft.counterpartyId : null,
      ...(usesWallet(draft.entryType) && draft.walletId
        ? { walletId: draft.walletId, ...(walletAmount > 0 ? { walletAmount } : {}) }
        : {}),
    });
  }
  const needsFundingOut = items.some((item) => item.entryType === "funding_out");
  return { ok: true, payload: { items, fundingOut: needsFundingOut ? fundingOut : null } };
}
