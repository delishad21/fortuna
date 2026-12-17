"use client";
import { useToday } from "@/components/providers/TimeZoneProvider";

import { useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { CategorySelect } from "@/components/ui/CategorySelect";
import { Checkbox } from "@/components/ui/Checkbox";
import { DatePicker } from "@/components/ui/DatePicker";
import { TransactionRowDetails } from "@/components/transaction-table/TransactionRowExpanded";
import type { EntryDetailSlots } from "./EntryDetails";
import type { Transaction, TransactionLinkage } from "@/components/transaction-table/types";
import { useCellDraft } from "@/components/transaction-table/hooks/useCellDraft";
import { formatAmountCell, parseAmountCell } from "@/components/transaction-table/amountCell";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import { entryShownCategoryId, withReservedCategories, type EntryField } from "@/lib/entryEdit";
import { isAmountMissing } from "@/lib/foreignAmounts";
import { resolveTransactionAccountColor } from "@/components/import/importAccountMapping";
import { cn } from "@/lib/utils";
import { entryTitle, titleForOwedBy } from "@/lib/reimbursables";
import { EntryAvatar, type EditableEntry } from "./EntryTable";

type Category = { id: string; name: string; color: string; icon?: string | null };

const fieldLabel = "text-xs font-medium text-dark-5 dark:text-dark-6";
const inputClass =
  "w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm text-dark outline-none focus:border-primary dark:border-dark-3 dark:text-white";

/** A text field that saves when it is left, like the table's cells. */
function DraftInput({
  value,
  display,
  onCommit,
  placeholder,
  inputMode,
  ariaLabel,
}: {
  value: string;
  /** Shown instead of the value while it isn't being edited (display only, never saved). */
  display?: string;
  onCommit: (value: string) => void;
  placeholder?: string;
  inputMode?: "decimal";
  ariaLabel: string;
}) {
  const { draft, setDraft, commit } = useCellDraft(value, onCommit);
  // An amount shows two decimals unless it is being edited.
  const [focused, setFocused] = useState(false);
  return (
    <input
      type="text"
      value={
        inputMode === "decimal" && !focused
          ? formatAmountCell(draft)
          : !focused && display !== undefined && draft === value
            ? display
            : draft
      }
      inputMode={inputMode}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") (event.target as HTMLInputElement).blur();
      }}
      className={inputClass}
    />
  );
}

/**
 * The saved entries of EntryTable as cards, for phone widths where the table
 * doesn't fit: label and category up front, and everything else the table's
 * row offers (date, description, amount, Internal, Reimbursement,
 * Reimbursed by…, the screen's details) when the card is opened.
 */
export function EntryCards({
  rows,
  transactions,
  categories,
  linkControls,
  selection,
  initiallyOpen,
  renderBadges,
  renderDetails,
  renderSlots,
  renderActions,
  onChange,
  onLinkageChange,
  onReimbursement,
  onReimbursedBy,
  onAddCategory,
  accountIdentifiers,
  onAccountChange,
  search,
}: {
  rows: EditableEntry[];
  /** The same rows as the table sees them (linkage, account). */
  transactions: Transaction[];
  categories: Category[];
  linkControls: boolean;
  selection?: { selected: Set<string>; onToggle: (id: string) => void };
  initiallyOpen: Set<string>;
  renderBadges?: (entry: EditableEntry) => ReactNode;
  renderDetails?: (entry: EditableEntry) => ReactNode;
  renderSlots?: (entry: EditableEntry) => EntryDetailSlots | null | undefined;
  renderActions?: (entry: EditableEntry) => ReactNode;
  onChange: (index: number, field: EntryField, value: unknown) => void;
  onLinkageChange: (index: number, linkage: TransactionLinkage | null) => void;
  onReimbursement: (index: number) => void;
  onReimbursedBy: (index: number) => void;
  onAddCategory: (index: number) => void;
  /** The accounts the open card's Account picker lists, as the table's row has it. */
  accountIdentifiers: Array<{ id: string; accountIdentifier: string; color: string }>;
  onAccountChange: (index: number, accountIdentifier: string) => void;
  /** Only cards whose description or label has it show. */
  search?: string;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const needle = search?.trim().toLowerCase() ?? "";
  const thisYear = useToday().slice(0, 4);
  const pickerCategories = linkControls ? withReservedCategories(categories) : categories;
  const toggle = (id: string) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-3">
      {rows.map((entry, index) => {
        // Skipped rather than filtered out, so each card keeps its index.
        if (needle && !`${entry.description} ${entry.label ?? ""}`.toLowerCase().includes(needle)) return null;
        const transaction = transactions[index];
        const income = Number(entry.amountIn ?? 0) > 0;
        const amount = income ? entry.amountIn : entry.amountOut;
        const internal = entry.linkage?.type === "internal";
        const isOpen = open.has(entry.id);
        const selected = selection?.selected.has(entry.id) ?? false;
        const actions = renderActions?.(entry);
        return (
          <div
            key={entry.id}
            className={cn(
              "relative flex flex-col gap-3 overflow-hidden rounded-xl bg-white p-4 pl-5 shadow-card dark:bg-dark-2",
              selected && "ring-2 ring-inset ring-primary",
            )}
          >
            {/* The account's colour, as on the table's rows. */}
            <span
              aria-hidden
              className="absolute left-0 top-0 h-full w-1"
              style={{ backgroundColor: resolveTransactionAccountColor(entry.accountIdentifier ?? undefined, accountIdentifiers) }}
            />
            <div className="flex items-start gap-3">
              {selection ? (
                <div className="pt-0.5">
                  <Checkbox
                    checked={selected}
                    onChange={() => selection.onToggle(entry.id)}
                    aria-label={`Select ${entryTitle(entry)}`}
                  />
                </div>
              ) : null}
              <EntryAvatar entry={entry} categories={categories} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-semibold text-dark dark:text-white">{titleForOwedBy(entry.description, entry.owedBy)}</p>
                <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">{formatDay(entry.date, entry.date.startsWith(thisYear) ? "d MMM" : "d MMM yyyy")}</p>
              </div>
              <p
                className={cn(
                  "figure shrink-0 whitespace-nowrap text-base font-semibold",
                  internal ? "text-dark-5 line-through dark:text-dark-6" : income ? "text-green dark:text-green-light" : "text-dark dark:text-white",
                )}
              >
                {isAmountMissing(entry) ? "SGD ?" : `${income ? "+" : "\u2212"}${formatCurrency(Number(amount ?? 0))}`}
              </p>
            </div>
            {renderBadges ? <div className="empty:hidden">{renderBadges(entry)}</div> : null}
            <div className="grid grid-cols-1 gap-2">
              <DraftInput
                value={entry.label ?? ""}
                display={titleForOwedBy(entry.label ?? "", entry.owedBy)}
                placeholder="Add label…"
                ariaLabel="Label"
                onCommit={(value) => onChange(index, "label", value)}
              />
              <CategorySelect
                value={linkControls ? entryShownCategoryId(entry, categories) ?? undefined : entry.categoryId ?? undefined}
                categories={pickerCategories}
                onChange={(categoryId) => onChange(index, "categoryId", categoryId)}
                onAddClick={() => onAddCategory(index)}
                excludeReserved={!linkControls}
                dropdownPlacement="fixed"
                tinted
                triggerProps={{ className: "py-2", "aria-label": "Category" }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => toggle(entry.id)}
                aria-expanded={isOpen}
                className="inline-flex items-center gap-1 text-sm font-medium text-primary"
              >
                {isOpen ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                {isOpen ? "Less" : "More"}
              </button>
              {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
            </div>
            {isOpen ? (
              <div className="flex flex-col gap-4 border-t border-stroke pt-3 text-sm dark:border-dark-3">
                {transaction ? (
                  <TransactionRowDetails
                    transaction={transaction}
                    linkage={transaction.linkage || null}
                    showOptions={linkControls}
                    linkedCount={transaction.linkage?.reimbursesAllocations?.length || 0}
                    reimbursedByCount={transaction.linkage?.reimbursedByAllocations?.length || 0}
                    renderExpandedActions={renderDetails ? () => renderDetails(entry) : undefined}
                    slots={renderSlots?.(entry)}
                    leadingDetails={
                      <div className="grid grid-cols-2 gap-3">
                        <label className="col-span-2 flex flex-col gap-1">
                          <span className={fieldLabel}>Description</span>
                          <DraftInput
                            value={entry.description}
                            ariaLabel="Description"
                            onCommit={(value) => onChange(index, "description", value)}
                          />
                        </label>
                        <div className="flex flex-col gap-1">
                          <span className={fieldLabel}>Date</span>
                          <DatePicker variant="field" value={entry.date} onChange={(value) => onChange(index, "date", value)} />
                        </div>
                        <label className="flex flex-col gap-1">
                          <span className={fieldLabel}>{income ? "Money in" : "Money out"}</span>
                          <DraftInput
                            value={amount == null ? "" : String(amount)}
                            inputMode="decimal"
                            ariaLabel={income ? "Money in" : "Money out"}
                            onCommit={(value) =>
                              onChange(index, income ? "amountIn" : "amountOut", parseAmountCell(value))
                            }
                          />
                        </label>
                      </div>
                    }
                    accountIdentifiers={accountIdentifiers}
                    onAccountIdentifierChange={(value) => onAccountChange(index, value)}
                    onLinkageChange={linkControls ? (linkage) => onLinkageChange(index, linkage) : undefined}
                    onSelectReimbursement={linkControls ? () => onReimbursement(index) : undefined}
                    onSelectReimbursedBy={linkControls ? () => onReimbursedBy(index) : undefined}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
