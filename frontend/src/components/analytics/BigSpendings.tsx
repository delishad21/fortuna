"use client";

/**
 * Month insights' Big Spendings: the month's largest entries, largest first,
 * as the Transactions page's rows with their date and the small New merchant
 * and Unusually large tags. A row opens its details as on Transactions; Edit,
 * Delete, Mark reviewed, Split… and Undo split work the same, and the
 * month's insights reload after each so the list and the totals stay in step.
 */

import { useState } from "react";
import { CalendarRow } from "@/components/transactions/CalendarTransactionList";
import { EditTransactionModal } from "@/components/transactions/EditTransactionModal";
import type { LinkedTransaction, TransactionCardTransaction } from "@/components/transactions/TransactionCard";
import { AddCategoryModal } from "@/components/ui/AddCategoryModal";
import { Modal } from "@/components/ui/Modal";
import { ShowAll, Tag } from "@/components/analytics/InsightsParts";
import { formatCurrency } from "@/components/analytics/parts";
import { createCategory, getCategories } from "@/app/actions/categories";
import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { deleteTransaction, setTransactionsReviewStatus, splitTransaction, updateTransaction } from "@/app/actions/transactions";
import { INSIGHTS_LIMIT, bigSpendingTags, type BigSpendingFacts } from "../../../shared/monthInsights";

export type BigSpending = TransactionCardTransaction &
  BigSpendingFacts & {
    linkedTransactions?: { reimburses: LinkedTransaction[]; reimbursedBy: LinkedTransaction[] };
  };

type EditModalProps = Parameters<typeof EditTransactionModal>[0];
type Notice = { type: "error" | "warning"; title: string; message: string; onConfirm?: () => void } | null;

const failure = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

export function BigSpendingsList({
  entries,
  onChanged,
  limit = INSIGHTS_LIMIT,
}: {
  entries: BigSpending[];
  /** Reloads the month's insights after an entry changed. */
  onChanged: () => Promise<void> | void;
  limit?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<BigSpending | null>(null);
  // What the edit form picks from, loaded the first time an entry is edited.
  const [choices, setChoices] = useState<{ categories: EditModalProps["categories"]; accounts: EditModalProps["accountIdentifiers"] } | null>(null);
  const [addingCategory, setAddingCategory] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const shown = expanded ? entries : entries.slice(0, limit);

  const edit = async (entry: BigSpending) => {
    try {
      if (!choices) {
        const [categories, accounts] = await Promise.all([getCategories({ scope: "main" }), getAccountNumbers()]);
        setChoices({ categories, accounts });
      }
      setEditing(entry);
    } catch (error) {
      setNotice({ type: "error", title: "Error", message: failure(error, "Failed to open the transaction.") });
    }
  };

  const markReviewed = async (id: string) => {
    try {
      await setTransactionsReviewStatus([id], "reviewed");
      await onChanged();
    } catch (error) {
      setNotice({ type: "error", title: "Error", message: failure(error, "Failed to mark the transaction reviewed.") });
    }
  };

  const remove = (id: string) =>
    setNotice({
      type: "warning",
      title: "Delete transaction",
      message: "Are you sure you want to delete this transaction? This action cannot be undone.",
      onConfirm: async () => {
        try {
          await deleteTransaction(id);
          await onChanged();
        } catch (error) {
          setNotice({ type: "error", title: "Error", message: failure(error, "Failed to delete transaction") });
        }
      },
    });

  const save: EditModalProps["onSave"] = async (updated) => {
    try {
      await updateTransaction(updated.id, {
        date: new Date(updated.date).toISOString(),
        description: updated.description,
        label: updated.label,
        categoryId: updated.category?.id || null,
        amountIn: updated.amountIn ?? undefined,
        amountOut: updated.amountOut ?? undefined,
        balance: updated.balance ?? undefined,
        accountIdentifier: updated.accountIdentifier ?? undefined,
        // undefined keeps the current linkage and links; null clears them.
        linkage: updated.linkage,
      });
      await onChanged();
    } catch (error) {
      setNotice({ type: "error", title: "Error", message: failure(error, "Failed to update transaction") });
      throw error;
    }
  };

  return (
    <div>
      <div className="overflow-hidden rounded-xl border border-stroke dark:border-dark-3">
        {shown.map((entry, index) => {
          const tags = bigSpendingTags(entry, (amount) => formatCurrency(amount));
          return (
            <CalendarRow
              key={entry.id}
              transaction={entry}
              first={index === 0}
              accountColor={entry.account?.color}
              accountName={entry.account?.name || entry.accountIdentifier || undefined}
              selected={false}
              showDate
              extra={tags.length ? tags.map((tag) => <Tag key={tag}>{tag}</Tag>) : null}
              onEdit={(transaction) => void edit(transaction as BigSpending)}
              onDelete={remove}
              onMarkReviewed={markReviewed}
              // Split… and Undo split in its details: the insights reload with the parts.
              onSplitChanged={async () => {
                await onChanged();
              }}
              linkedTransactions={entry.linkedTransactions}
            />
          );
        })}
      </div>
      {entries.length > limit ? <ShowAll total={entries.length} expanded={expanded} onToggle={() => setExpanded(!expanded)} /> : null}

      {editing && choices ? (
        <EditTransactionModal
          isOpen
          transaction={editing as unknown as EditModalProps["transaction"]}
          categories={choices.categories}
          accountIdentifiers={choices.accounts}
          onClose={() => setEditing(null)}
          onSave={save}
          onLinksChanged={async (warnings) => {
            await onChanged();
            if (warnings.length) setNotice({ type: "warning", title: "Links saved", message: warnings.join("\n") });
          }}
          onImageChanged={() => void onChanged()}
          onSplit={async (id, children) => {
            try {
              await splitTransaction(id, children);
              await onChanged();
            } catch (error) {
              setNotice({ type: "error", title: "Split failed", message: failure(error, "Failed to split transaction") });
              throw error;
            }
          }}
          onAddCategory={() => setAddingCategory(true)}
          onAddAccountIdentifier={() =>
            setNotice({ type: "warning", title: "Add account", message: "Add accounts in Settings → Accounts." })
          }
        />
      ) : null}
      <AddCategoryModal
        isOpen={addingCategory}
        onClose={() => setAddingCategory(false)}
        onAdd={async (name, color) => {
          try {
            const category = await createCategory(name, color);
            setChoices((current) => (current ? { ...current, categories: [...current.categories, category] } : current));
          } catch (error) {
            setNotice({ type: "error", title: "Error", message: failure(error, "Failed to create category") });
          }
        }}
      />
      <Modal
        isOpen={notice !== null}
        onClose={() => setNotice(null)}
        title={notice?.title ?? ""}
        message={notice?.message ?? ""}
        type={notice?.type ?? "error"}
        onConfirm={notice?.onConfirm}
      />
    </div>
  );
}
