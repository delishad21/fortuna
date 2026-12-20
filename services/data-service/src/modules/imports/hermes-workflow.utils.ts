import { cleanShares, type ShareInput } from "../reimbursements/shares.core";
import { createHash } from "node:crypto";

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashValue(value: unknown) {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

export function sanitizeStatementFilename(value: string) {
  const filename = value.replace(/\\/g, "/").split("/").pop()?.trim() || "statement";
  const safe = filename.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 180);
  return safe || "statement";
}

export function proposalCanAutoApply(input: {
  confidence: number;
  proposedLabel?: string | null;
  proposedCategoryId?: string | null;
  proposedLinkage?: unknown;
  proposedTripId?: string | null;
  proposedTripEntryType?: string | null;
}) {
  if (input.proposedLinkage || input.proposedTripEntryType === "reimbursement") return false;
  if (input.proposedTripEntryType === "funding_in" || input.proposedTripEntryType === "funding_out") {
    return false;
  }
  if (input.proposedTripId && input.confidence < 0.95) return false;
  if (input.proposedCategoryId && input.confidence < 0.9) return false;
  if (input.proposedLabel && input.confidence < 0.85) return false;
  return Boolean(input.proposedLabel || input.proposedCategoryId || input.proposedTripId);
}

export function applyProposalPayload(
  current: Record<string, unknown>,
  proposal: {
    proposedLabel?: string | null;
    proposedCategoryId?: string | null;
    proposedLinkage?: unknown;
    proposedTripId?: string | null;
    proposedTripEntryType?: string | null;
    proposedWalletId?: string | null;
  },
) {
  return {
    ...current,
    ...(proposal.proposedLabel !== undefined && proposal.proposedLabel !== null
      ? { label: proposal.proposedLabel }
      : {}),
    ...(proposal.proposedCategoryId !== undefined && proposal.proposedCategoryId !== null
      ? { categoryId: proposal.proposedCategoryId }
      : {}),
    ...(proposal.proposedLinkage !== undefined && proposal.proposedLinkage !== null
      ? { linkage: proposal.proposedLinkage }
      : {}),
    ...(proposal.proposedTripId ? { tripId: proposal.proposedTripId } : {}),
    ...(proposal.proposedTripEntryType
      ? { entryType: proposal.proposedTripEntryType }
      : {}),
    ...(proposal.proposedWalletId ? { walletId: proposal.proposedWalletId } : {}),
  };
}

export function validateDraftTransaction(value: Record<string, unknown>) {
  const errors: string[] = [];
  const date = new Date(String(value.date || ""));
  const amountIn = Number(value.amountIn || 0);
  const amountOut = Number(value.amountOut || 0);
  if (value.reimbursable === true) {
    const owed = value.reimbursableAmount ?? amountOut;
    if (typeof owed !== "number" || !Number.isFinite(owed) || owed < 0.01 || owed > amountOut)
      errors.push("amount owed must be positive and no more than money out");
    if (value.reimbursableNote != null && (typeof value.reimbursableNote !== "string" || value.reimbursableNote.length > 500))
      errors.push("reimbursable note must be text up to 500 characters");
    // With several people (reimbursableShares) it is their names joined, which can be longer.
    if (value.reimbursableOwedBy != null && (typeof value.reimbursableOwedBy !== "string" || (value.reimbursableShares == null && value.reimbursableOwedBy.length > 80)))
      errors.push("owed by must be a name up to 80 characters");
    if (value.reimbursableShares != null) {
      const shares = Array.isArray(value.reimbursableShares) ? cleanShares(value.reimbursableShares as ShareInput[], amountOut) : null;
      if (!shares) errors.push("the people who owe it must be a list of names and amounts");
      else if (!shares.ok) errors.push(shares.error);
    }
  }
  if (Number.isNaN(date.getTime())) errors.push("invalid date");
  if (!String(value.description || "").trim()) errors.push("missing description");
  if (amountIn <= 0 && amountOut <= 0) errors.push("missing positive amount");
  if (amountIn > 0 && amountOut > 0) errors.push("both amountIn and amountOut are positive");
  return errors;
}

export function validateDraftAccountAssignment(
  mode: string,
  value: Record<string, unknown>,
  knownAccountIdentifiers: ReadonlySet<string>,
) {
  if (mode !== "main") return [];
  const accountIdentifier = String(value.accountIdentifier || "").trim();
  if (!accountIdentifier) {
    return ["missing accountIdentifier; inspect the statement and assign an existing account before commit"];
  }
  if (!knownAccountIdentifiers.has(accountIdentifier)) {
    return [`unknown accountIdentifier: ${accountIdentifier}; create the account before commit`];
  }
  return [];
}

/** A staged row as a ledger transaction: a blank label falls back to the description. */
export function materializeDraftTransaction(value: Record<string, unknown>) {
  const label = typeof value.label === "string" ? value.label.trim() : "";
  const accountIdentifier =
    typeof value.accountIdentifier === "string"
      ? value.accountIdentifier.trim()
      : "";
  return {
    ...value,
    date: new Date(String(value.date || "")),
    label: label || value.description,
    accountIdentifier: accountIdentifier || undefined,
  };
}
