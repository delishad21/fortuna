/**
 * Foreign-currency transactions as the apps get them from data-service:
 * amountIn/amountOut are in the local currency (SGD); a purchase made abroad
 * also carries what was charged there, and whether its SGD amount is known,
 * Fortuna's estimate, or still missing.
 */

export type SgdAmountStatus = "known" | "estimated" | "missing";
export type SgdAmountSource = "message" | "user" | "app" | "statement" | "estimate";
/** Who gives an SGD amount in an answer or correction. */
export type SgdAnswerSource = "user" | "app" | "statement";

export interface ForeignAmountFields {
  originalCurrency?: string | null;
  originalAmount?: number | string | null;
  sgdAmountStatus?: SgdAmountStatus | string | null;
  sgdAmountSource?: SgdAmountSource | string | null;
}

/** How an estimate was made (metadata.sgdEstimate). */
export interface SgdEstimate {
  amount: number;
  rate: number;
  samples: number;
  from: string;
  to: string;
  at: string;
}

export const SGD_ANSWER_SOURCES: { value: SgdAnswerSource; label: string }[] = [
  { value: "user", label: "I know it" },
  { value: "app", label: "Bank app" },
  { value: "statement", label: "Statement" },
];

export const SGD_AMOUNT_SOURCE_LABELS: Record<string, string> = {
  message: "the message",
  user: "you",
  app: "the bank's app",
  statement: "the statement",
  estimate: "Fortuna's estimate",
};

/** "JPY 1,030" or "HKD 32.50": whole amounts without decimals. */
export function formatOriginal(currency: string, amount: number | string) {
  const value = Number(amount);
  const whole = Number.isInteger(value);
  return `${currency} ${value.toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** The original amount, when the transaction has one. */
export function originalAmountText(tx: ForeignAmountFields) {
  return tx.originalCurrency && tx.originalAmount != null ? formatOriginal(tx.originalCurrency, tx.originalAmount) : null;
}

/**
 * What a staged statement row was charged in another currency ("USD 30.12"),
 * read as the commit does (the row's own fields or its parsed metadata), or null.
 */
export function stagedRowOriginal(payload: Record<string, any>) {
  const meta = payload.metadata ?? {};
  const currency = String(payload.originalCurrency ?? meta.originalCurrency ?? meta.foreignCurrency ?? "")
    .trim()
    .toUpperCase();
  const amount = Number(payload.originalAmount ?? meta.originalAmount ?? meta.foreignAmount);
  if (!/^[A-Z]{3}$/.test(currency) || currency === String(payload.currency || "SGD").toUpperCase()) return null;
  return Number.isFinite(amount) && amount > 0 ? formatOriginal(currency, amount) : null;
}

export const isEstimated = (tx: ForeignAmountFields) => tx.sgdAmountStatus === "estimated";
export const isAmountMissing = (tx: ForeignAmountFields) => tx.sgdAmountStatus === "missing";
export const isAmountUnknown = (tx: ForeignAmountFields) => isEstimated(tx) || isAmountMissing(tx);

/** One line on where the SGD amount came from, for details. */
export function sgdAmountNote(tx: ForeignAmountFields & { sgdEstimate?: SgdEstimate | null }) {
  if (!tx.originalCurrency) return null;
  if (tx.sgdAmountStatus === "missing")
    return `No SGD amount yet: nothing in ${tx.originalCurrency} to estimate it from.`;
  if (tx.sgdAmountStatus === "estimated") {
    const estimate = tx.sgdEstimate;
    return estimate
      ? `Estimated from ${estimate.samples} of your ${tx.originalCurrency} transaction${estimate.samples === 1 ? "" : "s"} (${estimate.from === estimate.to ? estimate.from : `${estimate.from} to ${estimate.to}`}).`
      : `Estimated from your ${tx.originalCurrency} transactions.`;
  }
  const source = tx.sgdAmountSource ? SGD_AMOUNT_SOURCE_LABELS[tx.sgdAmountSource] : null;
  return source ? `SGD amount from ${source}.` : null;
}

/** Reads a typed SGD amount ("8.28", "S$1,234.50"); null when it isn't one. */
export function parseSgdAmount(value: string) {
  const cleaned = value.trim().replace(/^(?:SGD\s*)?(?:S?\$)?\s*/i, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  return amount > 0 ? amount : null;
}

/** The prefill of an "SGD amount?" question: its estimate, from the question's context. */
export function questionEstimate(question: { context?: Record<string, unknown> }) {
  const estimate = Number(question.context?.estimate);
  return Number.isFinite(estimate) && estimate > 0 ? estimate : null;
}
