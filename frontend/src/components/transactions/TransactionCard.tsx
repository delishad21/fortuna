"use client";

import { ENTRY_TYPE, PAGES, REVIEW, STATEMENT } from "@/lib/glossary";
import { formatDay } from "@/lib/dates";
import { formatDayIn } from "@/lib/timezone";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";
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
import { Button } from "@/components/ui/Button";
import { SplitButton, SplitOriginNote } from "@/components/transactions/SplitActions";
import { SPLIT, splitOriginOf } from "../../../shared/split";
import {
  EntryDetailsLayout,
  EntryTypeControl,
  howClassified,
  type AttentionItem,
  type DetailCell,
} from "@/components/entries/EntryDetails";
import { classificationSummary, entryKind, reviewAttention, statementDataRows } from "@/lib/entryDetails";
import type { EntryClassification } from "@/lib/reviewTypes";
import { PersonTag } from "@/components/reimbursables/OwedByField";
import {
  statementStatusDetail,
  statementStatusLabel,
  type StatementStatus,
  entrySourceLabel,
} from "@/lib/entrySource";
import { isAmountMissing, isEstimated, originalAmountText } from "@/lib/foreignAmounts";
import { entryTitle, titleForOwedBy } from "@/lib/reimbursables";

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
  /** Who pays it back, by name (optional). */
  reimbursableOwedBy?: string | null;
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
  const storedTitle =
    transaction.label && transaction.label.trim().length > 0 ? transaction.label : transaction.description;
  const title = entryTitle(transaction);
  // The bank's text under the title, when the label replaced it.
  const showDescription = compact || storedTitle.trim().toLowerCase() !== transaction.description.trim().toLowerCase();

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
                {transaction.reimbursable && transaction.reimbursableOwedBy && !transaction.reimbursementResolvedAt ? (
                  <PersonTag name={transaction.reimbursableOwedBy} className="shrink-0" />
                ) : transaction.reimbursable || transaction.reimbursementResolvedAt ? (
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
          onEdit={onEdit}
          onDelete={onDelete}
          linkedTransactions={linkedTransactions}
        />
      </div>
    </div>
  );
}

/**
 * A transaction's details as a row shows them when it opens, in the order
 * every open entry has (EntryDetails): what needs attention, its details, its
 * type and links, how it was classified, the statement's data, and Mark
 * reviewed, Edit and Delete. Read-only: changes go through Edit.
 * TransactionCard and the Transactions page's Calendar rows both use it.
 */
export function TransactionDetails({
  transaction,
  accountColor,
  accountName,
  onMarkReviewed,
  onEdit,
  onDelete,
  linkedTransactions,
  onSplitChanged,
}: {
  transaction: TransactionCardTransaction;
  accountColor?: string;
  accountName?: string;
  onMarkReviewed?: (id: string) => void;
  onEdit?: (transaction: TransactionCardTransaction) => void;
  onDelete?: (id: string) => void;
  linkedTransactions?: TransactionCardProps["linkedTransactions"];
  /** Offers Split… (and Undo split on a part); called after either with what happened. */
  onSplitChanged?: (message: string) => void | Promise<void>;
}) {
  const splitOrigin = splitOriginOf(transaction);
  const metadata = (transaction.metadata ?? {}) as Record<string, any>;
  const accountLabel = transaction.account?.name || accountName || transaction.accountIdentifier;
  const hasAccount = Boolean(transaction.accountIdentifier || transaction.account);
  const toReview = transaction.reviewStatus === "to_review";
  const formatDate = (dateString: string) => formatDay(dateString);
  const zone = useTimeZone();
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
  const time = typeof metadata.time === "string" ? metadata.time : null;
  const title = transaction.label && transaction.label.trim().length > 0 ? transaction.label : transaction.description;
  const owedBy = transaction.reimbursable ? transaction.reimbursableOwedBy : null;
  const assistant = transaction.entrySource === "assistant";

  // Needs attention: what's waiting for a decision (answered in To review),
  // an SGD amount still missing, and a statement that doesn't show it.
  const reasons = toReview ? reviewAttention(transaction.reviewReasons) : [];
  const attention: AttentionItem[] = [
    ...reasons.map((item, i) => ({
      key: item.reason,
      text: item.text,
      action:
        i === 0 ? (
          <Link href="/review" className="text-sm font-medium text-primary hover:underline">
            Open {PAGES.review}
          </Link>
        ) : null,
    })),
    ...(isAmountMissing(transaction) && !reasons.some((item) => item.reason === "sgd_amount")
      ? [
          {
            key: "sgd",
            text: "No SGD amount yet",
            action: onEdit ? (
              <Button size="sm" variant="secondary" onClick={() => onEdit(transaction)}>
                Edit
              </Button>
            ) : null,
          },
        ]
      : []),
    ...(transaction.statementStatus?.state === "missing"
      ? [{ key: "statement", text: `${STATEMENT.missing}: ${statementStatusDetail(transaction.statementStatus)}` }]
      : []),
  ];

  const original = originalAmountText(transaction);
  const details = [
    hasAccount
      ? {
          key: "account",
          label: "Account",
          value: (
            <span className="flex items-center gap-2">
              {transaction.account?.color || accountColor ? (
                <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: transaction.account?.color || accountColor }} />
              ) : null}
              <span>{[accountLabel, transaction.card ? cardDisplay(transaction.card) : null].filter(Boolean).join(" · ")}</span>
            </span>
          ),
          note: transaction.account && transaction.accountIdentifier ? transaction.accountIdentifier : null,
        }
      : null,
    transaction.entrySource
      ? {
          key: "source",
          label: "Source",
          value: entrySourceLabel(transaction.entrySource),
          note: `${statementStatusLabel(transaction.statementStatus, transaction.reconciled)}${
            transaction.reconciled && transaction.reconciledAt ? ` on ${formatDayIn(transaction.reconciledAt, zone)}` : ""
          }`,
        }
      : null,
    transaction.balance !== null && transaction.balance !== undefined
      ? { key: "balance", label: "Balance", value: formatAmount(transaction.balance) }
      : null,
    original
      ? { key: "foreign", label: "Charged", value: original, note: isEstimated(transaction) ? "SGD amount estimated" : null }
      : null,
    time ? { key: "time", label: "Time", value: time } : null,
    splitOrigin
      ? {
          key: "split",
          label: SPLIT.splitFrom,
          value: onSplitChanged ? (
            <SplitOriginNote partId={transaction.id} origin={splitOrigin} onDone={onSplitChanged} onError={(error) => window.alert(error instanceof Error ? error.message : String(error))} />
          ) : (
            SPLIT.splitFrom
          ),
        }
      : null,
    title.trim().toLowerCase() !== transaction.description.trim().toLowerCase()
      ? { key: "description", label: "Description", value: titleForOwedBy(transaction.description, owedBy) }
      : null,
    transaction.secondaryAmount && transaction.secondaryAmount.value > 0
      ? {
          key: "secondary",
          label: transaction.secondaryAmount.label || "Other amount",
          value: `${
            (transaction.secondaryAmount.direction ?? (isIncome ? "in" : "out")) === "in" ? "+" : "-"
          }${formatAmountInCurrency(Math.abs(transaction.secondaryAmount.value), transaction.secondaryAmount.currency)}`,
        }
      : null,
  ].filter(Boolean) as DetailCell[];

  const reimburses = linkedTransactions?.reimburses ?? [];
  const reimbursedBy = linkedTransactions?.reimbursedBy ?? [];
  const links =
    reimburses.length || reimbursedBy.length ? (
      <div className="flex max-w-3xl flex-col gap-3">
        {reimbursedBy.length > 0 && hasAmount(transaction.amountOut) ? (
          <p className="text-dark-5 dark:text-dark-6">
            Reimbursed <span className="font-medium text-dark dark:text-white">{formatAmount(reimbursedTotal)}</span> of{" "}
            {formatAmount(currentOut)} · <span className="font-medium text-dark dark:text-white">{formatAmount(remainingOut)}</span> left
          </p>
        ) : null}
        {reimburses.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-dark-5 dark:text-dark-6">Pays back {reimburses.length}</span>
            {reimburses.map((linked) => (
              <LinkedTransactionPreview key={linked.id} transaction={linked} formatDate={formatDate} formatAmount={formatAmount} mode="pays" />
            ))}
          </div>
        ) : null}
        {reimbursedBy.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-xs text-dark-5 dark:text-dark-6">Reimbursed by {reimbursedBy.length}</span>
            {reimbursedBy.map((linked) => (
              <LinkedTransactionPreview key={linked.id} transaction={linked} formatDate={formatDate} formatAmount={formatAmount} mode="received" />
            ))}
          </div>
        ) : null}
      </div>
    ) : null;

  const classification = metadata.classification as EntryClassification | undefined;
  const summary = classificationSummary({
    classification,
    decision: classification?.assistant,
    transactionType: assistant ? metadata.transactionType : null,
    merchant: assistant ? metadata.merchant : null,
    metadata,
    category: transaction.category ? transaction.category.name : null,
  });

  return (
    <div className="border-t border-stroke dark:border-dark-3 bg-gray-1 dark:bg-dark-3/50 p-4">
      <EntryDetailsLayout
        attention={attention}
        details={details}
        type={
          <EntryTypeControl
            kind={entryKind(transaction.linkage)}
            income={isIncome}
            note={
              transaction.reimbursementResolvedAt
                ? "Resolved manually"
                : transaction.reimbursable
                  ? "Reimbursable: someone pays this back"
                  : null
            }
            panel={links}
          />
        }
        classification={howClassified({ summary, formatAmount: (value) => formatAmount(value) })}
        statementData={statementDataRows(metadata, {
          omit: ["time", "accountIdentifier"],
          omitValues: [transaction.accountIdentifier],
        })}
        actions={
          (toReview && onMarkReviewed) || onEdit || onDelete || onSplitChanged ? (
            <>
              {toReview && onMarkReviewed ? (
                <Button size="sm" leftIcon={<Check className="size-4" />} onClick={() => onMarkReviewed(transaction.id)}>
                  {REVIEW.markReviewed}
                </Button>
              ) : null}
              {onEdit ? (
                <Button size="sm" variant="secondary" leftIcon={<Pencil className="size-4" />} onClick={() => onEdit(transaction)}>
                  Edit
                </Button>
              ) : null}
              {onSplitChanged && !splitOrigin ? (
                <SplitButton
                  transaction={{ ...transaction, category: transaction.category ?? null }}
                  onDone={onSplitChanged}
                  onError={(error) => window.alert(error instanceof Error ? error.message : String(error))}
                />
              ) : null}
              {onDelete ? (
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={<Trash2 className="size-4" />}
                  className="text-red hover:text-red"
                  onClick={() => onDelete(transaction.id)}
                >
                  Delete
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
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
