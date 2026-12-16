"use client";

/**
 * The Transactions page's list in the Calendar style: each day a section with
 * a date block on the left (day, weekday and month, the day's total), a stripe
 * in the category's colour on every row, the merchant logo (or the solid
 * category tile) in a circle, and the account as a small solid chip in its
 * colour under the amount. Only the Transactions page uses it; every other
 * list keeps TransactionCard.
 *
 * A row works like TransactionCard: clicking it toggles its selection, the
 * chevron opens its details, the "…" menu edits, deletes or marks it reviewed.
 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeftRight, Check, ChevronDown, ChevronUp, Link2, Pencil, Plane, Receipt, Trash2 } from "lucide-react";
import { ENTRY_TYPE, REVIEW, STATEMENT } from "@/lib/glossary";
import { Checkbox } from "@/components/ui/Checkbox";
import { TransactionAvatar } from "@/components/ui/CategoryIcon";
import { RowMenu } from "@/components/ui/RowMenu";
import { reviewReasonsText } from "@/lib/entrySource";
import { isAmountMissing, isEstimated, originalAmountText } from "@/lib/foreignAmounts";
import {
  accountChipFill,
  accountChipText,
  dayKey,
  dayNet,
  dayParts,
  dayTotalText,
  plainMoney,
  rowStripe,
} from "../../../shared/calendarDays";
import {
  TransactionDetails,
  type LinkedTransaction,
  type TransactionCardTransaction,
} from "./TransactionCard";

type Linked = { reimburses: LinkedTransaction[]; reimbursedBy: LinkedTransaction[] };

interface CalendarTransactionListProps {
  transactions: TransactionCardTransaction[];
  accountColorMap?: Record<string, string>;
  /** Account display names by identifier (label with identifier). */
  accountNameMap?: Record<string, string>;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onEdit?: (transaction: TransactionCardTransaction) => void;
  onDelete?: (id: string) => void;
  onMarkReviewed?: (id: string) => void;
  linkedTransactionsById?: Record<string, Linked>;
}

const muted = "text-dark-5 dark:text-dark-6";
const hasAmount = (value: number | string | null | undefined) =>
  value !== null && value !== undefined && Number(value) !== 0;

export function CalendarTransactionList({
  transactions,
  accountColorMap = {},
  accountNameMap = {},
  selectedIds,
  onToggleSelect,
  onEdit,
  onDelete,
  onMarkReviewed,
  linkedTransactionsById,
}: CalendarTransactionListProps) {
  const days: { key: string; rows: TransactionCardTransaction[] }[] = [];
  for (const transaction of transactions) {
    const key = dayKey(transaction.date);
    const last = days[days.length - 1];
    if (last?.key === key) last.rows.push(transaction);
    else days.push({ key, rows: [transaction] });
  }

  return (
    <div className="space-y-4">
      {days.map((day) => {
        const p = dayParts(day.key);
        const total = dayNet(day.rows);
        return (
          <section key={day.key} className="flex gap-1.5 sm:gap-4" aria-label={`${p.weekday} ${p.day} ${p.month}`}>
            <div className="w-12 shrink-0 pt-2 text-center sm:w-[76px]">
              <div className="font-display text-2xl font-bold leading-none text-dark dark:text-white sm:text-[28px]">
                {p.day}
              </div>
              <div className={`mt-1 text-[10px] font-semibold uppercase tracking-wider sm:text-[11px] ${muted}`}>
                {p.weekday}
                <span className="hidden sm:inline"> · {p.month}</span>
                <span className="block sm:hidden">{p.month}</span>
              </div>
              {p.year && <div className={`text-[10px] font-semibold sm:text-[11px] ${muted}`}>{p.year}</div>}
              {total && (
                <div className={`figure mt-2 whitespace-nowrap text-[10px] sm:text-xs ${muted}`} title="The day's net, leaving out internal transfers">
                  {dayTotalText(total)}
                </div>
              )}
            </div>
            <div className="min-w-0 flex-1 overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
              {day.rows.map((transaction, index) => {
                const identifier = transaction.accountIdentifier ?? "";
                return (
                  <CalendarRow
                    key={transaction.id}
                    transaction={transaction}
                    first={index === 0}
                    accountColor={transaction.account?.color || accountColorMap[identifier]}
                    accountName={transaction.account?.name || accountNameMap[identifier] || identifier || undefined}
                    selected={selectedIds ? selectedIds.has(transaction.id) : false}
                    onToggleSelect={onToggleSelect ? () => onToggleSelect(transaction.id) : undefined}
                    onEdit={onEdit}
                    onDelete={onDelete}
                    onMarkReviewed={onMarkReviewed}
                    linkedTransactions={linkedTransactionsById?.[transaction.id]}
                  />
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// One link per trip and kind, to where the trip shows the transaction.
const tripBadges = (transaction: TransactionCardTransaction) => {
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

function CalendarRow({
  transaction,
  first,
  accountColor,
  accountName,
  selected,
  onToggleSelect,
  onEdit,
  onDelete,
  onMarkReviewed,
  linkedTransactions,
}: {
  transaction: TransactionCardTransaction;
  first: boolean;
  accountColor?: string;
  accountName?: string;
  selected: boolean;
  onToggleSelect?: () => void;
  onEdit?: (transaction: TransactionCardTransaction) => void;
  onDelete?: (id: string) => void;
  onMarkReviewed?: (id: string) => void;
  linkedTransactions?: Linked;
}) {
  const [expanded, setExpanded] = useState(false);
  const title = transaction.label?.trim() ? transaction.label : transaction.description;
  const linkage = transaction.linkage?.type;
  const internal = linkage === "internal";
  const income = hasAmount(transaction.amountIn);
  const amount = Number((income ? transaction.amountIn : transaction.amountOut) ?? 0);
  const currency = transaction.displayCurrency || transaction.currency || "SGD";
  const toReview = transaction.reviewStatus === "to_review";
  const statementNote =
    !transaction.entrySource || transaction.reconciled
      ? null
      : transaction.statementStatus?.state === "waiting"
        ? { text: STATEMENT.waiting, amber: false }
        : transaction.statementStatus?.state === "missing"
          ? { text: STATEMENT.missing, amber: true }
          : null;
  const original = originalAmountText(transaction);
  const chip = accountChipText(accountName, transaction.card);
  const trips = tripBadges(transaction);
  const hasMenu = Boolean(onEdit || onDelete || (toReview && onMarkReviewed));

  return (
    <div
      className={`relative ${first ? "" : "border-t border-stroke dark:border-dark-3"} ${
        selected || expanded ? "ring-[1.5px] ring-inset ring-primary" : ""
      } ${selected ? "bg-primary/[0.04] dark:bg-primary/10" : ""}`}
    >
      <span aria-hidden className="absolute inset-y-0 left-0 z-[1] w-1" style={{ backgroundColor: rowStripe(transaction.category) }} />
      <div
        onClick={() => (onToggleSelect ? onToggleSelect() : setExpanded((open) => !open))}
        className="flex cursor-pointer items-center gap-2 py-3 pl-3 pr-1 hover:bg-gray-1 dark:hover:bg-dark-3/50 sm:gap-3.5 sm:py-3.5 sm:pl-5 sm:pr-3"
      >
        {onToggleSelect && (
          <div onClick={(event) => event.stopPropagation()}>
            <Checkbox checked={selected} onChange={onToggleSelect} aria-label={`Select ${title}`} />
          </div>
        )}
        <TransactionAvatar transaction={transaction} size={36} className="!rounded-full" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium text-dark dark:text-white">{title}</div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className={`truncate ${muted}`}>{transaction.category?.name || "Uncategorized"}</span>
            {internal && <Note icon={<ArrowLeftRight className="size-3" />}>{ENTRY_TYPE.internal}</Note>}
            {linkage === "reimbursement" && transaction.category?.name !== ENTRY_TYPE.reimbursement && <Note icon={<Receipt className="size-3" />}>{ENTRY_TYPE.reimbursement}</Note>}
            {linkage === "reimbursed" && <Note icon={<Link2 className="size-3" />}>{ENTRY_TYPE.reimbursed}</Note>}
            {toReview && <Note amber title={reviewReasonsText(transaction.reviewReasons) || undefined}>{REVIEW.toReview}</Note>}
            {statementNote && <Note amber={statementNote.amber}>{statementNote.text}</Note>}
            {transaction.notice && <Note amber>{transaction.notice}</Note>}
            {transaction.reimbursable || transaction.reimbursementResolvedAt ? (
              <Note>{transaction.reimbursementResolvedAt ? "Resolved manually" : "Reimbursable"}</Note>
            ) : null}
            {trips.map((trip) => (
              <Link
                key={trip.key}
                href={trip.href}
                onClick={(event) => event.stopPropagation()}
                className="inline-flex shrink-0 items-center gap-1 text-primary hover:underline dark:text-[#9A91FF]"
              >
                <Plane className="size-3" />
                {trip.label}
              </Link>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            className={`figure whitespace-nowrap text-base sm:text-[17px] ${
              internal ? muted : income ? "text-green dark:text-green-light" : "text-dark dark:text-white"
            }`}
          >
            {isAmountMissing(transaction) ? "SGD ?" : `${income ? "+" : internal ? "" : "−"}${plainMoney(Math.abs(amount), currency)}`}
          </span>
          {original && (
            <span className={`whitespace-nowrap text-[11px] ${isEstimated(transaction) ? "text-amber-700 dark:text-amber-300" : muted}`}>
              {original}
              {isEstimated(transaction) ? " · Estimated" : ""}
            </span>
          )}
          {chip && (
            <span
              title={accountName}
              className="inline-block max-w-[150px] truncate whitespace-nowrap rounded px-1.5 py-px text-[10px] font-semibold leading-4 text-white"
              style={{ backgroundColor: accountChipFill(accountColor) }}
            >
              {chip}
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-center sm:flex-row" onClick={(event) => event.stopPropagation()}>
          {hasMenu && (
            <RowMenu
              label="Transaction actions"
              items={[
                {
                  label: REVIEW.markReviewed,
                  icon: <Check className="h-4 w-4" />,
                  hidden: !(toReview && onMarkReviewed),
                  onSelect: () => onMarkReviewed?.(transaction.id),
                },
                { label: "Edit", icon: <Pencil className="h-4 w-4" />, hidden: !onEdit, onSelect: () => onEdit?.(transaction) },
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
          <button
            type="button"
            onClick={() => setExpanded((open) => !open)}
            className={`rounded p-1.5 transition-colors hover:bg-gray-2 hover:text-dark dark:hover:bg-dark-3 dark:hover:text-white ${muted}`}
            title={expanded ? "Collapse" : "Expand"}
            aria-expanded={expanded}
          >
            {expanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
        </div>
      </div>
      {expanded && (
        <TransactionDetails
          transaction={transaction}
          accountColor={accountColor}
          accountName={accountName}
          onMarkReviewed={onMarkReviewed}
          linkedTransactions={linkedTransactions}
        />
      )}
    </div>
  );
}

/** A short note after the category: a link or state, grey or amber. */
function Note({ children, icon, amber = false, title }: { children: ReactNode; icon?: ReactNode; amber?: boolean; title?: string }) {
  return (
    <span title={title} className={`inline-flex min-w-0 max-w-full items-center gap-1 ${amber ? "text-amber-700 dark:text-amber-300" : muted}`}>
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}
