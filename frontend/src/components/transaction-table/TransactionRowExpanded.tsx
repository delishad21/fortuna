import { ENTRY_TYPE } from "@/lib/glossary";
import { ArrowLeftRight, ChevronRight, Receipt, Scissors, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { AccountIdentifierSelect } from "@/components/ui/AccountIdentifierSelect";
import { Transaction, TransactionLinkage } from "./types";

interface AccountIdentifier {
  id: string;
  accountIdentifier: string;
  color: string;
}

interface TransactionRowExpandedProps {
  transaction: Transaction;
  colSpan: number;
  linkage?: TransactionLinkage | null;
  showOptions?: boolean;
  disabled?: boolean;
  linkedCount?: number;
  reimbursedByCount?: number;
  accountIdentifiers?: AccountIdentifier[];
  isNewAccount?: boolean;
  renderExpandedActions?: () => ReactNode;
  /** More type buttons, at the end of the Internal / Reimbursement / Reimbursed by… line (e.g. Reimbursable…). */
  renderTypeActions?: () => ReactNode;
  onAccountIdentifierChange?: (accountIdentifier: string) => void;
  onAddAccountIdentifier?: () => void;
  onLinkageChange?: (linkage: TransactionLinkage | null) => void;
  onSelectReimbursement?: () => void;
  onSelectReimbursedBy?: () => void;
  onSplitTransaction?: () => void;
}

export function TransactionRowExpanded({ colSpan, ...props }: TransactionRowExpandedProps) {
  return (
    <tr className="border-b border-stroke dark:border-dark-3 bg-gray-1 dark:bg-dark-3/30">
      <td colSpan={colSpan} className="py-3 px-3 sm:px-4">
        {/* On a phone the table scrolls sideways: keep the details in view and wrapped to the screen. */}
        <div className="sticky left-3 max-w-[calc(100vw-3.5rem)] text-sm sm:static sm:max-w-none sm:pl-8">
          <TransactionRowDetails {...props} />
        </div>
      </td>
    </tr>
  );
}

/**
 * What an open row shows: its account, its type (Internal, Reimbursement,
 * Reimbursed by…), the screen's own actions, and the review details and raw
 * data folded under "More details". The table's expanded row and the phone's
 * entry cards both use it.
 */
export function TransactionRowDetails({
  transaction,
  linkage,
  showOptions = false,
  disabled = false,
  linkedCount = 0,
  reimbursedByCount = 0,
  accountIdentifiers = [],
  isNewAccount = false,
  renderExpandedActions,
  renderTypeActions,
  onAccountIdentifierChange,
  onAddAccountIdentifier,
  onLinkageChange,
  onSelectReimbursement,
  onSelectReimbursedBy,
  onSplitTransaction,
}: Omit<TransactionRowExpandedProps, "colSpan">) {
  const canMarkReimbursement = (transaction.amountIn ?? 0) > 0;
  const canBeReimbursed =
    Number(transaction.amountOut ?? 0) > 0 &&
    linkage?.type !== "internal" &&
    linkage?.type !== "reimbursement";
  const suggestionReason = String(transaction.metadata?.suggestionReason || "");
  const reviewStatus = String(transaction.metadata?.reviewStatus || "");
  // Rows the assistant added to a staged import because the parser missed them.
  const addedRow = transaction.metadata?.addedRow as { reason?: unknown } | undefined;
  const addedReason = addedRow ? String(addedRow.reason || "") : "";

  const handleMarkInternal = () => {
    if (!onLinkageChange) return;
    if (linkage?.type === "internal") {
      onLinkageChange(null);
    } else {
      onLinkageChange({
        type: "internal",
        autoDetected: false,
      });
    }
  };

  // Marks the row (when needed) and opens the picker; "Clear" unmarks it.
  const handleMarkReimbursement = () => {
    onSelectReimbursement?.();
  };

  const handleClearLinkage = () => {
    onLinkageChange?.(null);
  };

  // Why Mark as Reimbursement can't be pressed, shown on hover rather than as a line of its own.
  const reimbursementHint = disabled
    ? undefined
    : linkage?.type === "internal"
      ? "Clear Internal to mark this as a reimbursement."
      : !canMarkReimbursement
        ? "Reimbursement is available only for positive inflow transactions."
        : undefined;
  const typeActions = renderTypeActions?.();
  const hasReviewDetails = Boolean(transaction.suggestionSource || suggestionReason || reviewStatus || addedRow);

  const rawData = Object.entries(transaction.metadata ?? {}).filter(([key]) => key !== "reviewTint");

  return (
    <>
          {onAccountIdentifierChange && (
            <div className="mb-4">
              <div className="mb-2 font-medium text-dark dark:text-white">
                Account
              </div>
              <div className="max-w-sm">
                <AccountIdentifierSelect
                  value={transaction.accountIdentifier || ""}
                  accountIdentifiers={accountIdentifiers}
                  onChange={onAccountIdentifierChange}
                  onAddClick={onAddAccountIdentifier || (() => {})}
                  disabled={disabled}
                  newAccountBadge={isNewAccount}
                />
              </div>
              <p className="mt-2 text-xs text-dark-5 dark:text-dark-6">
                Changing this account only updates this transaction row.
              </p>
            </div>
          )}

          {!showOptions && typeActions && (
            <div className="mb-4 flex flex-wrap items-center gap-2">{typeActions}</div>
          )}

          {showOptions && (
            <div className="mb-4">
              <div className="flex flex-wrap items-center gap-2">
                {linkage && (
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-medium ${
                      linkage.type === "internal"
                        ? "bg-gray-2 dark:bg-dark-3 text-dark-5 dark:text-dark-6"
                        : "bg-green/10 text-green dark:text-green-light"
                    }`}
                  >
                    {linkage.type === "internal"
                      ? "Internal"
                      : linkage.type === "reimbursed"
                        ? "Reimbursed"
                        : "Reimbursement"}
                    {linkage.autoDetected && " (Auto)"}
                  </span>
                )}
                <Button
                  variant={linkage?.type === "internal" ? "primary" : "secondary"}
                  size="sm"
                  onClick={handleMarkInternal}
                  disabled={disabled}
                  leftIcon={<ArrowLeftRight className="w-4 h-4" />}
                >
                  {linkage?.type === "internal"
                    ? "Marked as Internal"
                    : ENTRY_TYPE.markInternal}
                </Button>

                {onSplitTransaction && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onSplitTransaction}
                    disabled={disabled}
                    leftIcon={<Scissors className="w-4 h-4" />}
                  >
                    Split transaction
                  </Button>
                )}

                <span title={reimbursementHint} className="inline-flex">
                  <Button
                    aria-label={
                      reimbursementHint
                        ? `${ENTRY_TYPE.markReimbursement} (${reimbursementHint})`
                        : undefined
                    }
                    variant={
                      linkage?.type === "reimbursement" ? "primary" : "secondary"
                    }
                    size="sm"
                    onClick={handleMarkReimbursement}
                    disabled={
                      disabled ||
                      linkage?.type === "internal" ||
                      !canMarkReimbursement
                    }
                    leftIcon={<Receipt className="w-4 h-4" />}
                    className={
                      linkage?.type === "reimbursement"
                        ? "!bg-green hover:!bg-green/90"
                        : ""
                    }
                  >
                    {linkage?.type === "reimbursement"
                      ? `Reimbursement (${linkedCount} linked)`
                      : ENTRY_TYPE.markReimbursement}
                  </Button>
                </span>

                {onSelectReimbursedBy && canBeReimbursed && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onSelectReimbursedBy}
                    disabled={disabled}
                    leftIcon={<Receipt className="w-4 h-4" />}
                  >
                    {reimbursedByCount > 0
                      ? `Reimbursed by ${reimbursedByCount}`
                      : "Reimbursed by…"}
                  </Button>
                )}

                {typeActions}

                {linkage && linkage.type !== "reimbursed" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleClearLinkage}
                    disabled={disabled}
                    leftIcon={<X className="w-4 h-4" />}
                    className="text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white"
                  >
                    Clear
                  </Button>
                )}

                {linkage?.autoDetected && (
                  <span className="text-xs text-dark-5 dark:text-dark-6">
                    Auto-detected: {linkage.detectionReason}
                  </span>
                )}
              </div>

              {linkage?.type === "reimbursement" && linkedCount > 0 && (
                <p className="mt-2 text-sm text-dark dark:text-white">
                  This transaction reimburses{" "}
                  <span className="font-medium">{linkedCount}</span> transaction
                  {linkedCount !== 1 ? "s" : ""}.
                </p>
              )}
            </div>
          )}

          {renderExpandedActions && <div className="mb-4">{renderExpandedActions()}</div>}

          {(hasReviewDetails || rawData.length > 0) && (
            <details className="group">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-4 transition-transform group-open:rotate-90" />
                More details
              </summary>
              <div className="mt-3">
                {hasReviewDetails && (
                  <div className="mb-4 rounded-lg border border-primary/20 bg-primary/5 p-3">
                    <div className="mb-1 font-medium text-dark dark:text-white">
                      Review details
                    </div>
                    {reviewStatus && (
                      <p className="text-dark-5 dark:text-dark-6">Status: {reviewStatus}</p>
                    )}
                    {addedRow && (
                      <p className="text-dark-5 dark:text-dark-6">
                        Added to this import by the assistant{addedReason ? `: ${addedReason}` : ""}
                      </p>
                    )}
                    {transaction.suggestionSource && (
                      <p className="text-dark-5 dark:text-dark-6">
                        Suggested by {transaction.suggestionSource} · {Math.round(Number(transaction.suggestionConfidence || 0) * 100)}% confidence
                        {transaction.suggestionApplied ? " · applied" : " · awaiting review"}
                      </p>
                    )}
                    {suggestionReason && (
                      <p className="mt-1 text-dark-5 dark:text-dark-6">{suggestionReason}</p>
                    )}
                  </div>
                )}

                {rawData.length > 0 && (
                <div className="space-y-1">
                  <div className="font-medium text-dark dark:text-white mb-2">
                    Raw data
                  </div>
                  {rawData.map(([key, value]) => (
                    <div key={key} className="flex gap-2 text-dark-5 dark:text-dark-6">
                      <span className="font-medium capitalize min-w-[120px]">
                        {key}:
                      </span>
                      <span className="break-all">
                        {value === null || value === undefined
                          ? "-"
                          : typeof value === "object"
                            ? JSON.stringify(value)
                            : String(value)}
                      </span>
                    </div>
                  ))}
                </div>
                )}
              </div>
            </details>
          )}
    </>
  );
}
