"use client";

import { ENTRY_TYPE, REVIEW, STATEMENT } from "@/lib/glossary";
import { formatDay } from "@/lib/dates";
import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Pencil,
  Trash2,
  Check,
  ArrowLeftRight,
  Receipt,
  Link2,
  Plane,
  AlertTriangle,
} from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { TransactionAvatar } from "@/components/ui/CategoryIcon";
import { DotLabel } from "@/components/ui/DotLabel";
import { cardDisplay, type AccountCard } from "@/lib/accountTypes";
import Link from "next/link";
import { ReviewBadge } from "@/components/transactions/ReviewBadge";
import { RowMenu } from "@/components/ui/RowMenu";
import { AssistantDecision } from "@/components/review/AssistantDecision";
import {
  statementStatusDetail,
  statementStatusLabel,
  type StatementStatus,
  entrySourceLabel,
  reviewReasonsText,
  classificationLabel,
} from "@/lib/entrySource";
import { isAmountMissing, isEstimated, originalAmountText } from "@/lib/foreignAmounts";

export interface TransactionLinkage {
  type: "internal" | "reimbursement" | "reimbursed";
  reimbursesAllocations?: Array<{
    transactionId?: string;
    pendingBatchIndex?: number;
    amount: number;
  }>;
  reimbursedByAllocations?: Array<{
    transactionId: string;
    amount: number;
  }>;
  autoDetected?: boolean;
  detectionReason?: string;
}

export interface LinkedTransaction {
  id: string;
  date: string;
  label?: string | null;
  description: string;
  amountIn: number | null;
  amountOut: number | null;
  reimbursementAmount?: number | null;
}

export interface TransactionCardTransaction {
  id: string;
  date: string;
  description: string;
  label?: string;
  amountIn: number | null;
  amountOut: number | null;
  balance: number | null;
  currency?: string | null;
  displayCurrency?: string;
  accountIdentifier?: string | null;
  /** assistant | manual | statement | mobile; rows not yet saved have none. */
  entrySource?: string | null;
  reconciled?: boolean | null;
  reconciledAt?: string | null;
  statementStatus?: StatementStatus | null;
  /** to_review while an assistant entry waits for review. */
  reviewStatus?: string | null;
  reviewReasons?: string[] | null;
  accountId?: string | null;
  cardId?: string | null;
  /** Merchant logo or receipt; shown instead of the category icon. */
  imageId?: string | null;
  /** A foreign purchase: what was charged there; amountIn/amountOut are SGD (maybe estimated or missing). */
  originalCurrency?: string | null;
  originalAmount?: string | number | null;
  sgdAmountStatus?: string | null;
  account?: { id: string; name: string; color: string } | null;
  card?: Pick<AccountCard, "id" | "last4" | "network" | "nickname"> | null;
  category?: {
    id: string;
    name: string;
    color: string;
    icon?: string | null;
  };
  tripFundings?: Array<{
    id: string;
    trip: { id: string; name: string };
  }>;
  /** Trip entries created from this bank transaction. */
  tripEntries?: Array<{
    id: string;
    type: string;
    trip: { id: string; name: string };
  }>;
  /** Short warning shown as a badge under the description. */
  notice?: string;
  /** Paid for someone who pays it back. */
  reimbursable?: boolean;
  reimbursementResolvedAt?: string | null;
  metadata?: Record<string, any>;
  linkage?: TransactionLinkage | null;
  accentColor?: string;
  secondaryAmount?: {
    value: number;
    currency: string;
    direction?: "in" | "out";
    label?: string;
    muted?: boolean;
  };
}

/**
 * Metadata only the system uses: ids (gmail message ids, external ids, links
 * to other rows) and nested objects. Not shown under Additional details.
 */
export const isInternalDetail = (key: string, value: unknown) =>
  /(^id$|Id$|Ids$|_id$|^externalId|^messageId|^threadId|^parserId$|^reviewTint$)/.test(key) ||
  (value !== null && typeof value === "object");

/** A zero on the unused side (stored as 0 instead of null) is not an amount. */
const hasAmount = (value: number | string | null | undefined) =>
  value !== null && value !== undefined && Number(value) !== 0;

interface TransactionCardProps {
  transaction: TransactionCardTransaction;
  accountColor?: string;
  accentColor?: string;
  className?: string;
  wrapText?: boolean;
  onEdit?: (transaction: TransactionCardTransaction) => void;
  onDelete?: (id: string) => void;
  /** Shown on rows waiting for review. */
  onMarkReviewed?: (id: string) => void;
  selected?: boolean;
  selectionTone?: "primary" | "success";
  onToggleSelect?: () => void;
  showDate?: boolean;
  /** Dense, read-only row for lists inside other views, such as approval previews. */
  compact?: boolean;
  /** How to show the account, e.g. "UOB One credit card · 4265-…"; defaults to the identifier. */
  accountName?: string;
  /** Shows the transaction's image or category icon before the description. */
  showAvatar?: boolean;
  linkedTransactions?: {
    reimburses: LinkedTransaction[];
    reimbursedBy: LinkedTransaction[];
  };
}

export type TransactionCardPrimaryClickAction =
  | "toggle-selection"
  | "toggle-expansion";

export const getTransactionCardPrimaryClickAction = ({
  hasSelectionToggle,
}: {
  hasSelectionToggle: boolean;
}): TransactionCardPrimaryClickAction =>
  hasSelectionToggle ? "toggle-selection" : "toggle-expansion";

// One badge per trip and kind, linking to where the trip shows the transaction.
const getTripBadges = (transaction: TransactionCardTransaction) => {
  const badges: Array<{ key: string; href: string; label: string }> = [];
  const seen = new Set<string>();
  const add = (kind: "funding" | "entry", trip: { id: string; name: string }) => {
    const key = `${kind}:${trip.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    badges.push(
      kind === "funding"
        ? { key, href: `/trips/${trip.id}`, label: `Funding: ${trip.name}` }
        : { key, href: `/trips/${trip.id}/manage`, label: `Trip: ${trip.name}` },
    );
  };
  transaction.tripFundings?.forEach((funding) => add("funding", funding.trip));
  transaction.tripEntries?.forEach((entry) => add("entry", entry.trip));
  return badges;
};

export function TransactionCard({
  transaction,
  accountColor,
  accentColor,
  className,
  wrapText = false,
  onEdit,
  onDelete,
  onMarkReviewed,
  selected = false,
  selectionTone = "primary",
  onToggleSelect,
  showDate = false,
  compact = false,
  accountName,
  showAvatar = false,
  linkedTransactions,
}: TransactionCardProps) {
  // The linked account's name when there is one, else the identifier's label.
  const accountText = [
    transaction.account?.name || accountName || transaction.accountIdentifier,
    transaction.card ? cardDisplay(transaction.card) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasAccount = Boolean(transaction.accountIdentifier || transaction.account);
  const [isExpanded, setIsExpanded] = useState(false);
  const primaryClickAction = getTransactionCardPrimaryClickAction({
    hasSelectionToggle: Boolean(onToggleSelect),
  });

  const tripBadges = getTripBadges(transaction);
  const toReview = transaction.reviewStatus === "to_review";

  const linkageType = transaction.linkage?.type;
  const isInternal = linkageType === "internal";
  const isReimbursement = linkageType === "reimbursement";
  const isReimbursed = linkageType === "reimbursed";

  const formatDate = (dateString: string) => formatDay(dateString);

  const formatAmountInCurrency = (amount: number | null, currency?: string | null) => {
    if (amount === null) return "-";
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || transaction.displayCurrency || transaction.currency || "SGD",
    }).format(amount);
  };
  const formatAmount = (amount: number | null) =>
    formatAmountInCurrency(amount, transaction.displayCurrency || transaction.currency || "SGD");

  const isIncome = hasAmount(transaction.amountIn);
  const amount = (isIncome ? transaction.amountIn : transaction.amountOut) ?? 0;
  // The left edge is the row's colour: the account's (or the list's accent),
  // green for a reimbursement, grey for internal. Chips stay neutral beside it.
  const showEdge = Boolean(accentColor || accountColor || isReimbursement || isInternal);
  const statementNote =
    !transaction.entrySource || transaction.reconciled
      ? null
      : transaction.statementStatus?.state === "waiting"
        ? STATEMENT.waiting
        : transaction.statementStatus?.state === "missing"
          ? STATEMENT.missing
          : null;
  // The stripe shows the account when it is the account's colour: then the
  // row names only the card, else the account too.
  const stripeIsAccount =
    !isReimbursement && !isInternal && !accentColor && Boolean(transaction.account?.color || accountColor);
  const accountPart = stripeIsAccount
    ? transaction.card
      ? cardDisplay(transaction.card)
      : null
    : accountText;
  // Account (or card) and statement state as one plain line after the category.
  const metaLine = [hasAccount && !compact ? accountPart : null, statementNote].filter(Boolean) as string[];
  const title =
    transaction.label && transaction.label.trim().length > 0 ? transaction.label : transaction.description;
  // The bank's text under the title, when the label replaced it.
  const showDescription = compact || title.trim().toLowerCase() !== transaction.description.trim().toLowerCase();

  const getLeftBorderColor = () => {
    if (isReimbursement) return "#22c55e"; // bright green for reimbursement
    if (isInternal) return "#9ca3af"; // gray for internal
    if (accentColor) return accentColor;
    return accountColor;
  };

  return (
    <div
      className={`bg-white dark:bg-dark-2 transition-colors border ${
        isExpanded || selected
          ? selectionTone === "success"
            ? "border-green bg-green/5 dark:bg-green/10"
            : "border-primary"
          : "border-transparent"
      } ${isInternal ? "opacity-70" : ""} ${className || ""}`}
    >
      {/* Main Content */}
      <div
        onClick={() => {
          if (compact) return;
          if (primaryClickAction === "toggle-selection") {
            onToggleSelect?.();
            return;
          }

          setIsExpanded((prev) => !prev);
        }}
        className={
          compact
            ? "relative px-3 py-2.5 pl-5"
            : `relative cursor-pointer p-3 hover:bg-gray-1 dark:hover:bg-dark-3/50 sm:p-4 ${showEdge ? "pl-5 sm:pl-6" : ""}`
        }
      >
        {showEdge && (
          <span
            className="absolute left-0 top-0 h-full w-1"
            style={{ backgroundColor: getLeftBorderColor() }}
          />
        )}
          <div className="flex items-start justify-between gap-3 sm:gap-4">
          {onToggleSelect && (
            <div className="pt-1" onClick={(event) => event.stopPropagation()}>
              <Checkbox checked={selected} onChange={onToggleSelect} />
            </div>
          )}
          {showAvatar && (
            <TransactionAvatar
              transaction={transaction}
              size={compact ? 28 : 40}
              className="mt-0.5"
            />
          )}
          {/* Left: Description */}
          <div className="flex-1 min-w-0">
            {showDate && (
              <div className="mb-1 text-xs font-semibold text-primary">
                {formatDate(transaction.date)}
              </div>
            )}
            <div
              className={`font-semibold text-dark dark:text-white ${
                wrapText ? "break-words whitespace-normal" : "truncate"
              }`}
            >
              {title}
            </div>
            {showDescription ? (
              <div
                className={`mt-0.5 text-xs text-dark-5 dark:text-dark-6 ${
                  wrapText ? "break-words whitespace-normal" : "truncate"
                }`}
              >
                {compact && `${formatDate(transaction.date)} · `}
                {transaction.description}
                {compact && hasAccount && ` · ${accountText}`}
              </div>
            ) : null}
            {transaction.notice && (
              <div className="mt-1">
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="h-3 w-3" />
                  {transaction.notice}
                </span>
              </div>
            )}
            {tripBadges.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {tripBadges.map((badge) => (
                  <Link
                    key={badge.key}
                    href={badge.href}
                    onClick={(event) => event.stopPropagation()}
                    className="inline-flex items-center gap-1 rounded-full border border-stroke dark:border-dark-3 px-2 py-0.5 text-[11px] text-primary hover:border-primary"
                  >
                    <Plane className="h-3 w-3" />
                    {badge.label}
                  </Link>
                ))}
              </div>
            )}
            {(transaction.category || metaLine.length > 0 || toReview || transaction.reimbursable || transaction.reimbursementResolvedAt) && (
              <div
                className={`mt-1 flex items-center gap-2 text-xs text-dark-5 dark:text-dark-6 ${
                  wrapText ? "flex-wrap whitespace-normal break-words" : "min-w-0"
                }`}
              >
                {transaction.category ? (
                  <DotLabel color={transaction.category.color} className="shrink-0 font-medium">
                    {transaction.category.name}
                  </DotLabel>
                ) : null}
                {transaction.category && metaLine.length > 0 ? <span aria-hidden className="-mx-1">·</span> : null}
                {metaLine.length > 0 && (
                  <span className={wrapText ? "" : "min-w-0 truncate"} title={metaLine.join(" · ")}>
                    {metaLine.join(" · ")}
                  </span>
                )}
                {toReview && <ReviewBadge reasons={transaction.reviewReasons} />}
                {transaction.reimbursable || transaction.reimbursementResolvedAt ? (
                  <span className="shrink-0">
                    {transaction.reimbursementResolvedAt ? "Resolved manually" : "Reimbursable"}
                  </span>
                ) : null}
              </div>
            )}
          </div>

          {/* Right: Amount & Actions */}
          <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
            <div className="flex flex-col items-end">
              {/* Linkage badge */}
              {linkageType && (
                <div className="flex items-center gap-1 mb-1">
                  {isInternal && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-gray-2 dark:bg-dark-3 text-dark-5 dark:text-dark-6">
                      <ArrowLeftRight className="w-3 h-3" />
                      {ENTRY_TYPE.internal}
                    </span>
                  )}
                  {isReimbursement && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-gray-2 dark:bg-dark-3 text-dark-5 dark:text-dark-6">
                      <Receipt className="w-3 h-3" />
                      {ENTRY_TYPE.reimbursement}
                    </span>
                  )}
                  {isReimbursed && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-gray-2 dark:bg-dark-3 text-dark-5 dark:text-dark-6">
                      <Link2 className="w-3 h-3" />
                      {ENTRY_TYPE.reimbursed}
                    </span>
                  )}
                </div>
              )}
              {/* Amount display */}
              <div
                className={`figure ${compact ? "text-sm" : "text-base sm:text-lg"} whitespace-nowrap font-semibold ${
                  isInternal
                    ? "text-dark-5 dark:text-dark-6 line-through"
                    : isIncome
                      ? "text-green dark:text-green-light"
                      : "text-red dark:text-red-light"
                }`}
              >
                {isAmountMissing(transaction) ? (
                  "SGD ?"
                ) : (
                  <>
                    {isIncome ? "+" : "-"}
                    {formatAmount(Math.abs(amount))}
                  </>
                )}
              </div>
              {originalAmountText(transaction) ? (
                <div className="text-xs text-dark-5 dark:text-dark-6">
                  {originalAmountText(transaction)}
                  {isEstimated(transaction) ? (
                    <span className="ml-1.5 inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-px text-[11px] text-amber-700 dark:text-amber-300">
                      Estimated
                    </span>
                  ) : null}
                </div>
              ) : null}
              {transaction.secondaryAmount && transaction.secondaryAmount.value > 0 && (
                <div
                  className={`text-xs ${
                    transaction.secondaryAmount.muted
                      ? "text-dark-5 dark:text-dark-6"
                      : isIncome ||
                          transaction.secondaryAmount.direction === "in"
                        ? "text-green dark:text-green-light"
                        : "text-red dark:text-red-light"
                  }`}
                >
                  {transaction.secondaryAmount.direction
                    ? transaction.secondaryAmount.direction === "in"
                      ? "+"
                      : "-"
                    : isIncome
                      ? "+"
                      : "-"}
                  {formatAmountInCurrency(
                    Math.abs(transaction.secondaryAmount.value),
                    transaction.secondaryAmount.currency,
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1">
              {(onEdit || onDelete || (toReview && onMarkReviewed)) && !compact && (
                <RowMenu
                  label="Transaction actions"
                  items={[
                    {
                      label: REVIEW.markReviewed,
                      icon: <Check className="h-4 w-4" />,
                      hidden: !(toReview && onMarkReviewed),
                      onSelect: () => onMarkReviewed?.(transaction.id),
                    },
                    {
                      label: "Edit",
                      icon: <Pencil className="h-4 w-4" />,
                      hidden: !onEdit,
                      onSelect: () => onEdit?.(transaction),
                    },
                    {
                      label: "Delete",
                      icon: <Trash2 className="h-4 w-4" />,
                      hidden: !onDelete,
                      danger: true,
                      onSelect: () => onDelete?.(transaction.id),
                    },
                  ]}
                />
              )}
              {!compact && (
              <button
                onClick={(event) => {
                  event.stopPropagation();
                  setIsExpanded((prev) => !prev);
                }}
                className="p-1.5 text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white hover:bg-gray-2 dark:hover:bg-dark-3 rounded transition-colors"
                title={isExpanded ? "Collapse" : "Expand"}
              >
                {isExpanded ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Expanded Details */}
      <div
        className={`overflow-hidden transition-[max-height,opacity] duration-300 ease-out ${
          isExpanded ? "max-h-[1400px] opacity-100" : "max-h-0 opacity-0"
        }`}
      >
        <TransactionDetails
          transaction={transaction}
          accountColor={accountColor}
          accountName={accountName}
          onMarkReviewed={onMarkReviewed}
          linkedTransactions={linkedTransactions}
        />
      </div>
    </div>
  );
}

/**
 * A transaction's details as a row shows them when it opens: dates, label,
 * category, account, source and statement, review, amounts, extra details and
 * linked reimbursements. TransactionCard and the Transactions page's
 * Calendar rows both use it.
 */
export function TransactionDetails({
  transaction,
  accountColor,
  accountName,
  onMarkReviewed,
  linkedTransactions,
}: {
  transaction: TransactionCardTransaction;
  accountColor?: string;
  accountName?: string;
  onMarkReviewed?: (id: string) => void;
  linkedTransactions?: TransactionCardProps["linkedTransactions"];
}) {
  const accountText = [
    transaction.account?.name || accountName || transaction.accountIdentifier,
    transaction.card ? cardDisplay(transaction.card) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasAccount = Boolean(transaction.accountIdentifier || transaction.account);
  const toReview = transaction.reviewStatus === "to_review";
  const formatDate = (dateString: string) => formatDay(dateString);
  const formatAmountInCurrency = (amount: number | null, currency?: string | null) => {
    if (amount === null) return "-";
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || transaction.displayCurrency || transaction.currency || "SGD",
    }).format(amount);
  };
  const formatAmount = (amount: number | null) =>
    formatAmountInCurrency(amount, transaction.displayCurrency || transaction.currency || "SGD");
  const isIncome = hasAmount(transaction.amountIn);
  const reimbursedTotal =
    linkedTransactions?.reimbursedBy.reduce(
      (sum, linked) => sum + (linked.reimbursementAmount ?? 0),
      0,
    ) ?? 0;
  const currentOut = Math.max(transaction.amountOut ?? 0, 0);
  const remainingOut = Math.max(currentOut - reimbursedTotal, 0);
  const extraDetails = Object.entries(transaction.metadata ?? {}).filter(
    ([key, value]) =>
      key !== "classification" &&
      !isInternalDetail(key, value) &&
      !(transaction.entrySource === "assistant" && (key === "merchant" || key === "transactionType")),
  );

  return (
    <div className="border-t border-stroke dark:border-dark-3 bg-gray-1 dark:bg-dark-3/50 p-4">
      <div className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <div className="text-dark-5 dark:text-dark-6">Date</div>
          <div className="font-medium text-dark dark:text-white mt-0.5">
            {formatDate(transaction.date)}
            {typeof transaction.metadata?.time === "string" &&
              ` · ${transaction.metadata.time}`}
          </div>
        </div>

        <div>
          <div className="text-dark-5 dark:text-dark-6">Label</div>
          <div className="font-medium text-dark dark:text-white mt-0.5">
            {transaction.label && transaction.label.trim().length > 0
              ? transaction.label
              : transaction.description}
          </div>
        </div>

        <div>
          <div className="text-dark-5 dark:text-dark-6">Description</div>
          <div className="font-medium text-dark dark:text-white mt-0.5">
            {transaction.description}
          </div>
        </div>

        {transaction.category && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Category</div>
            <div className="font-medium text-dark dark:text-white mt-0.5 flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: transaction.category.color }}
              />
              <span>{transaction.category.name}</span>
            </div>
          </div>
        )}

        {hasAccount && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Account</div>
            <div className="font-medium text-dark dark:text-white mt-0.5 flex items-center gap-2">
              {(transaction.account?.color || accountColor) && (
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: transaction.account?.color || accountColor }}
                />
              )}
              <span>{accountText}</span>
            </div>
            {transaction.account && transaction.accountIdentifier && (
              <div className="text-xs text-dark-5 dark:text-dark-6 mt-0.5">
                {transaction.accountIdentifier}
              </div>
            )}
          </div>
        )}

        {transaction.entrySource && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Source</div>
            <div className="font-medium text-dark dark:text-white mt-0.5">
              {entrySourceLabel(transaction.entrySource)}
            </div>
          </div>
        )}

        {transaction.entrySource && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Statement</div>
            <div className="font-medium text-dark dark:text-white mt-0.5">
              {statementStatusLabel(transaction.statementStatus, transaction.reconciled)}
              {transaction.reconciled && transaction.reconciledAt
                ? ` on ${formatDate(transaction.reconciledAt)}`
                : ""}
            </div>
            {statementStatusDetail(transaction.statementStatus) ? (
              <div className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">
                {statementStatusDetail(transaction.statementStatus)}
              </div>
            ) : null}
          </div>
        )}

        {classificationLabel(transaction.metadata?.classification) && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Category from</div>
            <div className="font-medium text-dark dark:text-white mt-0.5">
              {classificationLabel(transaction.metadata?.classification)}
            </div>
          </div>
        )}

        {toReview && (
          <div className="col-span-2">
            <div className="text-dark-5 dark:text-dark-6">Review</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 font-medium text-dark dark:text-white">
              <span>
                To review
                {transaction.reviewReasons?.length
                  ? ` · ${reviewReasonsText(transaction.reviewReasons)}`
                  : ""}
              </span>
              {onMarkReviewed && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onMarkReviewed(transaction.id);
                  }}
                  className="rounded border border-stroke px-2 py-0.5 text-xs text-dark hover:bg-gray-2 dark:border-dark-3 dark:text-white dark:hover:bg-dark-3"
                >
                  Mark reviewed
                </button>
              )}
            </div>
          </div>
        )}

        {transaction.entrySource === "assistant" &&
          transaction.metadata?.classification && (
            <div className="col-span-2">
              <div className="text-dark-5 dark:text-dark-6 mb-2">
                How it was classified
              </div>
              <AssistantDecision
                classification={transaction.metadata.classification}
                decision={transaction.metadata.classification.assistant}
                transactionType={transaction.metadata.transactionType}
                merchant={transaction.metadata.merchant}
              />
            </div>
          )}

        {transaction.balance !== null && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Balance</div>
            <div className="font-medium text-dark dark:text-white mt-0.5">
              {formatAmount(transaction.balance)}
            </div>
          </div>
        )}

        {hasAmount(transaction.amountIn) && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Amount In</div>
            <div className="font-medium text-green dark:text-green-light mt-0.5">
              {formatAmount(transaction.amountIn)}
            </div>
          </div>
        )}

        {hasAmount(transaction.amountOut) && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">Amount Out</div>
            <div className="font-medium text-red dark:text-red-light mt-0.5">
              {formatAmount(transaction.amountOut)}
            </div>
          </div>
        )}

        {transaction.secondaryAmount && transaction.secondaryAmount.value > 0 && (
          <div>
            <div className="text-dark-5 dark:text-dark-6">
              {transaction.secondaryAmount.label || "Secondary Amount"}
            </div>
            <div
              className={`font-medium mt-0.5 ${
                transaction.secondaryAmount.muted
                  ? "text-dark-5 dark:text-dark-6"
                  : transaction.secondaryAmount.direction
                    ? transaction.secondaryAmount.direction === "in"
                      ? "text-green dark:text-green-light"
                      : "text-red dark:text-red-light"
                    : isIncome
                      ? "text-green dark:text-green-light"
                      : "text-red dark:text-red-light"
              }`}
            >
              {transaction.secondaryAmount.direction
                ? transaction.secondaryAmount.direction === "in"
                  ? "+"
                  : "-"
                : isIncome
                  ? "+"
                  : "-"}
              {formatAmountInCurrency(
                Math.abs(transaction.secondaryAmount.value),
                transaction.secondaryAmount.currency,
              )}
            </div>
          </div>
        )}

        {extraDetails.length > 0 && (
            <div className="col-span-2">
              <div className="text-dark-5 dark:text-dark-6 mb-2">
                Additional details
              </div>
              <div className="bg-white dark:bg-dark-2 rounded border border-stroke dark:border-dark-3 p-3">
                <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-xs">
                  {extraDetails
                    .map(
                    ([key, value]) => (
                      <div key={key} className="flex gap-2">
                        <dt className="text-dark-5 dark:text-dark-6">
                          {key.replace(/([A-Z])/g, " $1").trim()}:
                        </dt>
                        <dd className="text-dark dark:text-white font-medium truncate">
                          {String(value)}
                        </dd>
                      </div>
                    ),
                  )}
                </dl>
              </div>
            </div>
          )}

        {/* Linked Transactions Section */}
        {linkedTransactions &&
          (linkedTransactions.reimburses.length > 0 ||
            linkedTransactions.reimbursedBy.length > 0) && (
            <div className="col-span-2 mt-2">
              {linkedTransactions.reimbursedBy.length > 0 &&
                hasAmount(transaction.amountOut) && (
                  <div className="mb-3 grid grid-cols-1 gap-2 rounded border border-stroke bg-white p-3 dark:border-dark-3 dark:bg-dark-2 md:grid-cols-3">
                    <div>
                      <div className="text-[11px] text-dark-5 dark:text-dark-6">
                        Original Out
                      </div>
                      <div className="text-sm font-semibold text-red dark:text-red-light">
                        {formatAmount(currentOut)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-dark-5 dark:text-dark-6">
                        Reimbursed
                      </div>
                      <div className="text-sm font-semibold text-green dark:text-green-light">
                        {formatAmount(reimbursedTotal)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-dark-5 dark:text-dark-6">
                        Remaining
                      </div>
                      <div className="text-sm font-semibold text-primary">
                        {formatAmount(remainingOut)}
                      </div>
                    </div>
                  </div>
                )}

              {/* Reimburses Section */}
              {linkedTransactions.reimburses.length > 0 && (
                <div className="mb-4">
                  <div className="text-dark-5 dark:text-dark-6 mb-3 flex items-center gap-2">
                    <Receipt className="w-4 h-4 text-green" />
                    <span>
                      This reimbursement pays ({linkedTransactions.reimburses.length})
                    </span>
                  </div>
                  <div className="space-y-3">
                    {linkedTransactions.reimburses.map((linked) => (
                      <LinkedTransactionPreview
                        key={linked.id}
                        transaction={linked}
                        formatDate={formatDate}
                        formatAmount={formatAmount}
                        mode="pays"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Reimbursed By Section */}
              {linkedTransactions.reimbursedBy.length > 0 && (
                <div>
                  <div className="text-dark-5 dark:text-dark-6 mb-3 flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-green" />
                    <span>
                      Reimbursed by (
                      {linkedTransactions.reimbursedBy.length})
                    </span>
                  </div>
                  <div className="space-y-3">
                    {linkedTransactions.reimbursedBy.map((linked) => (
                      <LinkedTransactionPreview
                        key={linked.id}
                        transaction={linked}
                        formatDate={formatDate}
                        formatAmount={formatAmount}
                        mode="received"
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
      </div>
    </div>
  );
}

// Helper component for displaying linked transactions
function LinkedTransactionPreview({
  transaction,
  formatDate,
  formatAmount,
  mode,
}: {
  transaction: LinkedTransaction;
  formatDate: (date: string) => string;
  formatAmount: (amount: number | null) => string;
  mode: "pays" | "received";
}) {
  const isIncome = hasAmount(transaction.amountIn);
  const amount = (isIncome ? transaction.amountIn : transaction.amountOut) ?? 0;
  const accentColor =
    mode === "pays"
      ? "bg-primary"
      : "bg-green dark:bg-green-light";
  const title =
    transaction.label && transaction.label.trim().length > 0
      ? transaction.label
      : transaction.description;

  return (
    <div className="relative flex items-center justify-between gap-4 rounded border border-stroke bg-white px-4 py-3 dark:border-dark-3 dark:bg-dark-2">
      <span
        aria-hidden
        className={`absolute left-0 top-0 h-full w-1 rounded-l ${accentColor}`}
      />
      <div className="min-w-0 flex-1 pl-2">
        <div className="flex items-center gap-2.5 text-xs text-dark-5 dark:text-dark-6">
          <span>{formatDate(transaction.date)}</span>
          <span className="rounded bg-gray-1 px-1.5 py-0.5 text-[10px] text-dark-5 dark:bg-dark-3 dark:text-dark-6">
            {mode === "pays" ? "Paid by reimbursement" : "Reimbursed by"}
          </span>
        </div>
        <div className="mt-1 truncate text-sm font-semibold text-dark dark:text-white">
          {title}
        </div>
        <div className="mt-0.5 truncate text-xs text-dark-5 dark:text-dark-6">
          {transaction.description}
        </div>
      </div>
      <div className="text-right pl-3">
        <div className="text-[11px] text-dark-5 dark:text-dark-6">
          {mode === "pays" ? "Allocated" : "Received"}
        </div>
        <div className="text-sm font-semibold text-primary">
          {formatAmount(transaction.reimbursementAmount ?? 0)}
        </div>
        {transaction.reimbursementAmount === null ||
        transaction.reimbursementAmount === undefined ? (
          <div
            className={`text-xs ${
              isIncome
                ? "text-green dark:text-green-light"
                : "text-red dark:text-red-light"
            }`}
          >
            {isIncome ? "+" : "-"}
            {formatAmount(Math.abs(amount))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
