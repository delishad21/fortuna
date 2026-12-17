"use client";
import { useToday } from "@/components/providers/TimeZoneProvider";

/**
 * The Transactions page's list in the Calendar style: each day a section with
 * a date block on the left (day, weekday and month, the day's total in red
 * when money went out), a stripe in the category's colour on every row, the merchant logo (or the solid
 * category tile) in a circle, the bank's text under the name when the name
 * replaced it, the category as a dot and its name in its colour, and the
 * account as a small solid chip in its colour under the amount. The Transactions page uses it, and
 * Analytics' Big Spendings uses its rows (CalendarRow); every other list keeps TransactionCard.
 *
 * A row works like TransactionCard: clicking it toggles its selection, the
 * chevron opens its details, the "…" menu edits, deletes or marks it reviewed.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeftRight, Check, ChevronDown, ChevronUp, Link2, Pencil, Plane, Receipt, Trash2 } from "lucide-react";
import { ENTRY_TYPE, REIMBURSEMENTS, REVIEW, STATEMENT } from "@/lib/glossary";
import { Initial } from "@/components/reimbursables/OwedByField";
import { Checkbox } from "@/components/ui/Checkbox";
import { TransactionAvatar } from "@/components/ui/CategoryIcon";
import { RowMenu } from "@/components/ui/RowMenu";
import { reviewReasonsText } from "@/lib/entrySource";
import { formatDay } from "@/lib/dates";
import { isAmountMissing, isEstimated, originalAmountText } from "@/lib/foreignAmounts";
import { entryTitle } from "@/lib/reimbursables";
import {
  accountChipFill,
  accountChipText,
  categoryInk,
  dayKey,
  dayNet,
  dayParts,
  dayTone,
  dayTotalText,
  plainMoney,
  rowDescription,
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
  /** Offers Split… and Undo split in a row's details; called after either. */
  onSplitChanged?: (message: string) => void | Promise<void>;
  /** A row to open, scroll to and briefly highlight (a link to one entry). */
  focusId?: string | null;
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
  onSplitChanged,
  focusId,
}: CalendarTransactionListProps) {
  const currentYear = Number(useToday().slice(0, 4));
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
        const p = dayParts(day.key, currentYear);
        const total = dayNet(day.rows);
        const tone = dayTone(total);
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
                <div
                  className={`figure mt-2 whitespace-nowrap text-[10px] font-semibold sm:text-xs ${
                    tone === "spent" ? "text-red dark:text-red-light" : tone === "earned" ? "text-green dark:text-green-light" : muted
                  }`}
                  title="The day's net, leaving out internal transfers">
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
                    onSplitChanged={onSplitChanged}
                    focus={focusId === transaction.id}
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

/** One transaction in the Calendar style; outside a day's card it can show its date and extra tags. */
export function CalendarRow({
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
  showDate = false,
  extra,
  onSplitChanged,
  focus = false,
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
  /** The date before the bank's text, for rows not grouped by day. */
  showDate?: boolean;
  /** Small tags after the row's own notes. */
  extra?: ReactNode;
  /** Offers Split… and Undo split in its details. */
  onSplitChanged?: (message: string) => void | Promise<void>;
  /** Opens with its details shown, scrolled into view, with a brief primary tint that fades. */
  focus?: boolean;
}) {
  const [expanded, setExpanded] = useState(focus);
  const [flash, setFlash] = useState(focus);
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    setExpanded(true);
    setFlash(true);
    rowRef.current?.scrollIntoView({ block: "center" });
    const timer = window.setTimeout(() => setFlash(false), 1200);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const title = entryTitle(transaction);
  const linkage = transaction.linkage?.type;
  const internal = linkage === "internal";
  const income = hasAmount(transaction.amountIn);
  const amount = Number((income ? transaction.amountIn : transaction.amountOut) ?? 0);
  const currency = transaction.displayCurrency || transaction.currency || "SGD";
  const toReview = transaction.reviewStatus === "to_review";
  // Only a real mismatch: "Waiting for statement" is left out here.
  const notOnStatement =
    Boolean(transaction.entrySource) && !transaction.reconciled && transaction.statementStatus?.state === "missing";
  const description = [showDate ? formatDay(transaction.date, false) : null, rowDescription(transaction)].filter(Boolean).join(" · ");
  // The category's colour as CSS variables, so light and dark each pick theirs.
  const colours = {
    "--cal-ink": categoryInk(transaction.category, false),
    "--cal-ink-dark": categoryInk(transaction.category, true),
  } as CSSProperties;
  const original = originalAmountText(transaction);
  const chip = accountChipText(accountName, transaction.card);
  const trips = tripBadges(transaction);
  const hasMenu = Boolean(onEdit || onDelete || (toReview && onMarkReviewed));

  return (
    <div
      ref={rowRef}
      data-entry-id={transaction.id}
      style={colours}
      className={`relative scroll-mt-4 transition-colors duration-[1500ms] ease-out ${first ? "" : "border-t border-stroke dark:border-dark-3"} ${
        selected || expanded ? "ring-[1.5px] ring-inset ring-primary" : ""
      } ${flash ? "bg-primary/10 dark:bg-primary/20" : selected ? "bg-primary/[0.04] dark:bg-primary/10" : ""}`}
    >
      <span aria-hidden className="absolute inset-y-0 left-0 z-[1] w-[5px]" style={{ backgroundColor: rowStripe(transaction.category) }} />
      <div
        onClick={() => (onToggleSelect ? onToggleSelect() : setExpanded((open) => !open))}
        className="flex cursor-pointer items-center gap-2 py-3 pl-3.5 pr-1 hover:bg-gray-1 dark:hover:bg-dark-3/50 sm:gap-3.5 sm:py-3.5 sm:pl-5 sm:pr-3"
      >
        {onToggleSelect && (
          <div onClick={(event) => event.stopPropagation()}>
            <Checkbox checked={selected} onChange={onToggleSelect} aria-label={`Select ${title}`} />
          </div>
        )}
        <TransactionAvatar transaction={transaction} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-dark dark:text-white">{title}</div>
          {description && (
            <div className={`mt-0.5 truncate text-xs ${muted}`} title={description}>
              {description}
            </div>
          )}
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-(--cal-ink) dark:text-(--cal-ink-dark)">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-(--cal-ink) dark:bg-(--cal-ink-dark)" />
              <span className="truncate">{transaction.category?.name || "Uncategorized"}</span>
            </span>
            {internal && <Note icon={<ArrowLeftRight className="size-3" />}>{ENTRY_TYPE.internal}</Note>}
            {linkage === "reimbursement" && transaction.category?.name !== ENTRY_TYPE.reimbursement && <Note icon={<Receipt className="size-3" />}>{ENTRY_TYPE.reimbursement}</Note>}
            {linkage === "reimbursed" && <Note icon={<Link2 className="size-3" />}>{ENTRY_TYPE.reimbursed}</Note>}
            {toReview && <Note amber title={reviewReasonsText(transaction.reviewReasons) || undefined}>{REVIEW.toReview}</Note>}
            {notOnStatement && <Note amber>{STATEMENT.missing}</Note>}
            {transaction.notice && <Note amber>{transaction.notice}</Note>}
            {transaction.reimbursable && transaction.reimbursableOwedBy && !transaction.reimbursementResolvedAt ? (
              <Note icon={<Initial name={transaction.reimbursableOwedBy} size="xs" />} title={`${REIMBURSEMENTS.owedBy} ${transaction.reimbursableOwedBy}`}>
                {transaction.reimbursableOwedBy}
              </Note>
            ) : transaction.reimbursable || transaction.reimbursementResolvedAt ? (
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
            {extra}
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
          onEdit={onEdit}
          onDelete={onDelete}
          linkedTransactions={linkedTransactions}
          onSplitChanged={onSplitChanged}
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
