"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { updateTransaction } from "@/app/actions/transactions";
import { TransactionTable } from "@/components/transaction-table/TransactionTable";
import type { Transaction, TransactionLinkage } from "@/components/transaction-table/types";
import {
  entryCategoryChange,
  entryEdit,
  entryLinkageChange,
  entryShownCategoryId,
  withReservedCategories,
  type EntryCategoryChange,
  type EntryEdit,
  type EntryField,
  type EntryLinkage,
} from "@/lib/entryEdit";
import { originalAmountText, isEstimated, isAmountMissing } from "@/lib/foreignAmounts";
import type { SgdAmountStatus } from "@/lib/foreignAmounts";
import { NewCategoryModal } from "@/components/ui/NewCategoryModal";
import { ReimbursementLinkPicker } from "@/components/reimbursement/ReimbursementLinkPicker";
import { PHONE_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { EntryCards } from "./EntryCards";
import { TransactionAvatar } from "@/components/ui/CategoryIcon";

/** A saved transaction as the editable table shows it. */
export interface EditableEntry {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  description: string;
  label: string | null;
  categoryId: string | null;
  amountIn: number | null;
  amountOut: number | null;
  /** The statement identifier of its account. */
  accountIdentifier: string | null;
  originalCurrency?: string | null;
  originalAmount?: number | null;
  sgdAmountStatus?: SgdAmountStatus;
  /** Internal, a reimbursement paying back expenses, or an expense paid back ("reimbursed"). */
  linkage?: EntryLinkage;
  /** Tints the row: it needs an answer or a look. */
  attention?: boolean;
  /** What the expanded row lists under "Raw Data". */
  details?: Record<string, string>;
  /** The merchant logo or receipt, shown instead of the category tile. */
  imageId?: string | null;
}

type Category = { id: string; name: string; color: string; icon?: string | null };
type Selection = { selected: Set<string>; onToggle: (id: string) => void; onSelectAll: (ids: string[]) => void; onDeselectAll: (ids: string[]) => void };

const toRow = (entry: EditableEntry): Transaction => ({
  date: entry.date,
  description: entry.description,
  label: entry.label ?? "",
  categoryId: entry.categoryId ?? undefined,
  amountIn: entry.amountIn ?? undefined,
  amountOut: entry.amountOut ?? undefined,
  accountIdentifier: entry.accountIdentifier ?? "",
  linkage: ["internal", "reimbursement", "reimbursed"].includes(entry.linkage?.type ?? "") ? (entry.linkage as TransactionLinkage) : null,
  metadata: { ...(entry.details ?? {}), ...(entry.attention ? { reviewTint: "needs_label" } : {}) },
});

/** An entry's merchant logo or receipt, else its category's tile (Internal and Reimbursement included). */
export function EntryAvatar({ entry, categories, size = 36 }: { entry: EditableEntry; categories: Category[]; size?: number }) {
  const shown = withReservedCategories(categories);
  const id = entryShownCategoryId(entry, shown);
  const category = id ? shown.find((item) => item.id === id) ?? null : null;
  return <TransactionAvatar transaction={{ imageId: entry.imageId, category }} size={size} />;
}

/** Badges under the description: a foreign charge and whether its SGD amount is a guess. */
export function ForeignBadges({ entry }: { entry: Pick<EditableEntry, "originalCurrency" | "originalAmount" | "sgdAmountStatus"> }) {
  const original = originalAmountText(entry);
  if (!original) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-dark-5 dark:text-dark-6">
      <span className="tabular-nums">{original} charged</span>
      {isEstimated(entry) ? (
        <span className="rounded bg-amber-500/10 px-1.5 py-px text-[11px] text-amber-700 dark:text-amber-300">estimated SGD</span>
      ) : null}
      {isAmountMissing(entry) ? (
        <span className="rounded bg-amber-500/10 px-1.5 py-px text-[11px] text-amber-700 dark:text-amber-300">SGD amount needed</span>
      ) : null}
    </span>
  );
}

/**
 * Saved transactions in the import review's table: the same cells, with the
 * same checks, and each change saved on the transaction as it is made (the
 * same server action as the transaction editor). A change that fails goes
 * back and says why.
 */
export function EntryTable({
  entries,
  pendingEdits,
  categories,
  onSaved,
  onError,
  renderDetails,
  renderBadges,
  renderActions,
  selection,
  defaultOpen,
  height,
  nothing,
  onCategoryCreated,
  linkControls = false,
  onLinked,
}: {
  entries: EditableEntry[];
  pendingEdits?: React.MutableRefObject<Map<string, Promise<boolean>>>;
  categories: Category[];
  /** After a change was saved, e.g. to refresh totals. */
  onSaved?: (entry: EditableEntry, patch: Record<string, unknown>) => void;
  onError: (err: unknown) => void;
  /** What the expanded row shows besides the cells: questions, who owes it, repayments. */
  renderDetails?: (entry: EditableEntry) => ReactNode;
  /** Extra badges under the description. */
  renderBadges?: (entry: EditableEntry) => ReactNode;
  /** At phone width, where rows are cards: buttons shown on the closed card (e.g. Mark reviewed). */
  renderActions?: (entry: EditableEntry) => ReactNode;
  selection?: Selection;
  /** Entries that start open, e.g. the ones that ask a question. */
  defaultOpen?: (entry: EditableEntry) => boolean;
  /** The table scrolls inside this; by default it fits its rows up to most of the screen. */
  height?: number | string;
  nothing?: ReactNode;
  /**
   * Lets "New category" in a row's picker create one: the screen adds it to
   * `categories`, and the row gets it. Without it the button points to Settings.
   */
  onCategoryCreated?: (category: Category) => void;
  /**
   * The staged import review's linkage on each row, saved as it is made:
   * Internal and Reimbursement in the category picker (Reimbursement marks
   * money in and opens the expense picker; an ordinary category undoes
   * either), and in the open row Mark as Internal, Mark as Reimbursement,
   * Reimbursed by… (an expense's repayments) and Clear.
   */
  linkControls?: boolean;
  /** After an entry's linkage or expense links changed, e.g. to reload what depends on them. */
  onLinked?: (message: string) => void | Promise<void>;
}) {
  const [rows, setRows] = useState(entries);
  const phone = useMediaQuery(PHONE_QUERY);
  // The entry whose "New category" was pressed (null: none in particular); undefined while closed.
  const [newCategoryFor, setNewCategoryFor] = useState<string | null | undefined>(undefined);
  // The entry whose links are being chosen: a reimbursement's expenses, or an
  // expense's repayments.
  const [linking, setLinking] = useState<{ entry: EditableEntry; mode: "expenses" | "reimbursements" } | null>(null);
  const onLinkedRef = useRef(onLinked);
  onLinkedRef.current = onLinked;
  const [accounts, setAccounts] = useState<Awaited<ReturnType<typeof getAccountNumbers>>>([]);
  const queues = useRef(new Map<string, Promise<unknown>>());
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  useEffect(() => setRows(entries), [entries]);
  useEffect(() => {
    getAccountNumbers().then(setAccounts).catch(() => undefined);
  }, []);

  const transactions = useMemo(() => rows.map(toRow), [rows]);

  const save = useCallback(
    (entry: EditableEntry, edit: EntryEdit, after?: () => void) => {
      const before = Object.fromEntries(Object.keys(edit.local).map((key) => [key, (entry as unknown as Record<string, unknown>)[key]]));
      const changed = Object.entries(edit.local).some(([key, next]) => before[key] !== next);
      if (!changed) return after?.();
      const known = ("amountIn" in edit.local || "amountOut" in edit.local) && entry.originalCurrency ? { sgdAmountStatus: "known" as const } : {};
      const local = { ...edit.local, ...known };
      setRows((previous) => previous.map((row) => (row.id === entry.id ? { ...row, ...local } : row)));
      // One save at a time per entry, in the order they were made.
      const run = (queues.current.get(entry.id) ?? Promise.resolve()).then(async () => {
        try {
          await updateTransaction(entry.id, edit.body);
          onSaved?.({ ...entry, ...local } as EditableEntry, edit.local);
          after?.();
          return true;
        } catch (err) {
          setRows((previous) => previous.map((row) => (row.id === entry.id ? { ...row, ...before, sgdAmountStatus: entry.sgdAmountStatus } : row)));
          onError(err);
          return false;
        }
      });
      queues.current.set(entry.id, run);
      pendingEdits?.current.set(entry.id, run);
      void run.then((ok) => { if (ok && pendingEdits?.current.get(entry.id) === run) pendingEdits.current.delete(entry.id); });
    },
    [onError, onSaved, pendingEdits],
  );

  /** A category or linkage change: confirm, save, then pick expenses or reload what depends on it. */
  const applyChange = useCallback(
    (entry: EditableEntry, change: EntryCategoryChange) => {
      if ("error" in change) {
        onError(new Error(change.error));
        setRows((previous) => [...previous]);
        return;
      }
      if (change.confirm && !window.confirm(change.confirm)) return setRows((previous) => [...previous]);
      const linkageChanged = change.edit !== null && "linkage" in change.edit.body;
      const after = change.pickExpenses
        ? () =>
            setLinking({
              entry: rowsRef.current.find((row) => row.id === entry.id) ?? entry,
              mode: "expenses",
            })
        : linkageChanged
          ? () => void onLinkedRef.current?.(change.edit?.body.linkage ? "Transaction type updated." : "Link removed.")
          : undefined;
      if (change.edit) save(entry, change.edit, after);
      else after?.();
    },
    [onError, save],
  );

  const apply = useCallback(
    (index: number, field: EntryField, value: unknown) => {
      const entry = rowsRef.current[index];
      if (!entry) return;
      if (field === "categoryId" && linkControls) return applyChange(entry, entryCategoryChange(entry, value, categories));
      const edit = entryEdit(entry, field, value);
      if ("error" in edit) {
        onError(new Error(edit.error));
        setRows((previous) => [...previous]);
        return;
      }
      save(entry, edit);
    },
    [applyChange, categories, linkControls, onError, save],
  );

  const changeLinkage = (index: number, linkage: TransactionLinkage | null) => {
    const entry = rowsRef.current[index];
    if (entry) applyChange(entry, entryLinkageChange(entry, linkage, categories));
  };

  const pickReimbursedBy = (index: number) => {
    const entry = rowsRef.current[index];
    if (!entry) return;
    if (!(Number(entry.amountOut ?? 0) > 0)) return onError(new Error("Only money-out rows can be reimbursed."));
    setLinking({ entry, mode: "reimbursements" });
  };

  if (!rows.length) return <>{nothing ?? null}</>;

  const selectedIndices = selection
    ? new Set(rows.flatMap((row, index) => (selection.selected.has(row.id) ? [index] : [])))
    : undefined;
  const idsAt = (indices: number[]) => indices.map((index) => rows[index]?.id).filter(Boolean) as string[];

  const addCategoryFor = (index?: number) =>
    onCategoryCreated
      ? setNewCategoryFor(index === undefined ? null : rows[index]?.id ?? null)
      : onError(new Error("Create new categories in Settings."));

  return (
    <div className="flex flex-col" style={phone ? undefined : { height: height ?? `min(${Math.max(420, 170 + rows.length * 88)}px, 85vh)` }}>
      {phone ? (
        <EntryCards
          rows={rows}
          transactions={transactions}
          categories={categories}
          linkControls={linkControls}
          selection={selection ? { selected: selection.selected, onToggle: selection.onToggle } : undefined}
          initiallyOpen={new Set(defaultOpen ? rows.filter(defaultOpen).map((row) => row.id) : [])}
          renderBadges={(entry) => (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <ForeignBadges entry={entry} />
              {renderBadges?.(entry)}
            </div>
          )}
          renderDetails={renderDetails}
          renderActions={renderActions}
          onChange={apply}
          onLinkageChange={changeLinkage}
          onReimbursement={(index) => apply(index, "categoryId", "__reimbursement__")}
          onReimbursedBy={pickReimbursedBy}
          onAddCategory={addCategoryFor}
          accountIdentifiers={accounts}
          onAccountChange={(index, value) => apply(index, "accountIdentifier", value)}
        />
      ) : (
      <TransactionTable
        parsedData={{ success: true, filename: "", parserId: "saved", transactions, count: transactions.length }}
        transactions={transactions}
        categories={categories}
        accountIdentifier=""
        accountIdentifiers={accounts}
        selectedIndices={selectedIndices}
        showToolbar={false}
        hideNeedsReviewFilter
        initiallyExpanded={defaultOpen ? rows.flatMap((row, index) => (defaultOpen(row) ? [index] : [])) : undefined}
        showAccountSelector={false}
        showSelection={Boolean(selection)}
        deferCellCommit
        lockLinkedReimbursements={false}
        allowReservedCategorySelection={linkControls}
        clearLinkageOnCategoryChange={!linkControls}
        onLinkageChange={linkControls ? changeLinkage : undefined}
        onOpenReimbursementSelector={linkControls ? (index) => apply(index, "categoryId", "__reimbursement__") : undefined}
        onOpenReimbursedBySelector={linkControls ? pickReimbursedBy : undefined}
        highlightUnlabelled={false}
        onImport={() => undefined}
        onAccountIdentifierChange={() => undefined}
        onAddCategoryClick={addCategoryFor}
        onUpdateTransaction={(index, field, value) => apply(index, field as EntryField, value)}
        onTransactionAccountIdentifierChange={(index, value) => apply(index, "accountIdentifier", value)}
        onToggleSelection={selection ? (index) => selection.onToggle(rows[index].id) : undefined}
        onSelectVisible={selection ? (indices) => selection.onSelectAll(idsAt(indices)) : undefined}
        onDeselectVisible={selection ? (indices) => selection.onDeselectAll(idsAt(indices)) : undefined}
        look="cards"
        renderRowLeading={(index) => (rows[index] ? <EntryAvatar entry={rows[index]} categories={categories} /> : null)}
        renderRowAccessory={(index) => {
          const entry = rows[index];
          if (!entry) return null;
          return (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <ForeignBadges entry={entry} />
              {renderBadges?.(entry)}
            </div>
          );
        }}
        renderExpandedActions={(index) => {
          const entry = rows[index];
          return entry && renderDetails ? renderDetails(entry) : null;
        }}
      />
      )}
      {linking ? (
        <ReimbursementLinkPicker
          isOpen
          subject={{ transactionId: linking.entry.id }}
          mode={linking.mode}
          subjectTitle={linking.entry.label || linking.entry.description}
          categories={linking.mode === "expenses" ? categories : undefined}
          onClose={() => {
            setLinking(null);
          }}
          onSaved={({ warnings }) => {
            setLinking(null);
            const saved = linking.mode === "expenses" ? "Expense links saved." : "Reimbursements linked.";
            void onLinkedRef.current?.(warnings.length ? `${saved} ${warnings.join(" ")}` : saved);
          }}
        />
      ) : null}
      {onCategoryCreated ? (
        <NewCategoryModal
          isOpen={newCategoryFor !== undefined}
          onClose={() => setNewCategoryFor(undefined)}
          onCreated={(category) => {
            onCategoryCreated(category);
            const index = rowsRef.current.findIndex((row) => row.id === newCategoryFor);
            if (index >= 0) apply(index, "categoryId", category.id);
          }}
          onError={(message) => onError(new Error(message))}
        />
      ) : null}
    </div>
  );
}
