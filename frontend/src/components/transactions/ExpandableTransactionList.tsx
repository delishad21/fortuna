"use client";
import { formatDay } from "@/lib/dates";

import { TransactionCard, type LinkedTransaction, type TransactionCardTransaction } from "./TransactionCard";

interface ExpandableTransactionListProps {
  transactions: TransactionCardTransaction[];
  accountColorMap?: Record<string, string>;
  /** Account display names by identifier (label with identifier). */
  accountNameMap?: Record<string, string>;
  accentColorById?: Record<string, string>;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
  onEdit?: (transaction: TransactionCardTransaction) => void;
  canEdit?: (transaction: TransactionCardTransaction) => boolean;
  onDelete?: (id: string) => void;
  onMarkReviewed?: (id: string) => void;
  /** Shows each transaction's image or category icon. */
  showAvatars?: boolean;
  linkedTransactionsById?: Record<
    string,
    {
      reimburses: LinkedTransaction[];
      reimbursedBy: LinkedTransaction[];
    }
  >;
}

const formatGroupDate = (date: string) => formatDay(date);

export function ExpandableTransactionList({
  transactions,
  accountColorMap = {},
  accountNameMap = {},
  accentColorById = {},
  selectedIds,
  onToggleSelect,
  onEdit,
  canEdit,
  onDelete,
  onMarkReviewed,
  showAvatars = false,
  linkedTransactionsById,
}: ExpandableTransactionListProps) {
  const groupedTransactions = transactions.reduce(
    (groups, transaction) => {
      const date = formatGroupDate(transaction.date);
      if (!groups[date]) groups[date] = [];
      groups[date].push(transaction);
      return groups;
    },
    {} as Record<string, TransactionCardTransaction[]>,
  );

  return (
    <div className="space-y-6">
      {Object.entries(groupedTransactions).map(([date, dateTransactions]) => (
        <div key={date}>
          <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
            <h3 className="text-sm font-semibold text-dark dark:text-white whitespace-nowrap">
              {date}
            </h3>
            <DayTotal transactions={dateTransactions} />
          </div>

          <div className="overflow-hidden rounded-xl bg-white shadow-card dark:bg-dark-2">
            {dateTransactions.map((transaction, index) => (
              <div
                key={transaction.id}
                className={
                  index < dateTransactions.length - 1
                    ? "border-b border-stroke dark:border-dark-3"
                    : ""
                }
              >
                <TransactionCard
                  transaction={transaction}
                  accountColor={
                    transaction.accountIdentifier
                      ? accountColorMap[transaction.accountIdentifier]
                      : undefined
                  }
                  accentColor={accentColorById[transaction.id]}
                  accountName={
                    transaction.accountIdentifier
                      ? accountNameMap[transaction.accountIdentifier]
                      : undefined
                  }
                  onEdit={
                    onEdit &&
                    (canEdit ? canEdit(transaction) : true)
                      ? onEdit
                      : undefined
                  }
                  onDelete={onDelete}
                  onMarkReviewed={onMarkReviewed}
                  showAvatar={showAvatars}
                  selected={selectedIds ? selectedIds.has(transaction.id) : false}
                  onToggleSelect={
                    onToggleSelect ? () => onToggleSelect(transaction.id) : undefined
                  }
                  linkedTransactions={linkedTransactionsById?.[transaction.id]}
                />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The day's net, money in less money out, leaving out internal transfers. */
function DayTotal({ transactions }: { transactions: TransactionCardTransaction[] }) {
  const counted = transactions.filter((transaction) => transaction.linkage?.type !== "internal");
  const currencies = new Set(counted.map((transaction) => transaction.displayCurrency || transaction.currency || "SGD"));
  if (!counted.length || currencies.size !== 1) return null;
  const net = counted.reduce(
    (sum, transaction) => sum + Number(transaction.amountIn ?? 0) - Number(transaction.amountOut ?? 0),
    0,
  );
  const text = new Intl.NumberFormat("en-US", { style: "currency", currency: [...currencies][0] }).format(Math.abs(net));
  return (
    <span className="figure text-xs font-semibold text-dark-5 dark:text-dark-6">
      {net > 0 ? "+" : net < 0 ? "-" : ""}
      {text}
    </span>
  );
}
