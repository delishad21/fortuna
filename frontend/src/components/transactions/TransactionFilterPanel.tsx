"use client";
import { useToday } from "@/components/providers/TimeZoneProvider";

/**
 * The Transactions list's filters, in a side panel on the right. Every change
 * applies at once, so the list and its chips follow while the panel is open.
 */

import { useEffect, useRef, type ReactNode } from "react";
import { Check, X } from "lucide-react";
import type { Account } from "@/lib/accountTypes";
import { cardDisplay } from "@/lib/accountTypes";
import { groupAccounts } from "@/lib/accountPage";
import { monthOptions } from "@/lib/months";
import {
  activePreset,
  periodPresets,
  REVIEW_FILTERS,
  REVIEW_FILTER_LABELS,
  SOURCE_FILTERS,
  SOURCE_FILTER_LABELS,
  STATEMENT_FILTERS,
  STATEMENT_FILTER_LABELS,
  TYPE_FILTERS,
  TYPE_FILTER_LABELS,
  txFilterCount,
  UNCATEGORIZED_FILTER,
  type TxFilters,
} from "@/lib/transactionFilters";
import { AccountAvatar } from "@/components/settings/accounts/AccountAvatar";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { Button } from "@/components/ui/Button";
import { DatePicker } from "@/components/ui/DatePicker";
import { NumberInput } from "@/components/ui/NumberInput";
import { Select } from "@/components/ui/Select";
import { segmentedItem, segmentedTrack } from "@/components/ui/PageTabs";
import { cn } from "@/lib/utils";
import { UNCATEGORIZED_COLOR } from "@/lib/tint";

type PanelCategory = { id: string; name: string; color: string; icon?: string | null };

const muted = "text-dark-5 dark:text-dark-6";

export function TransactionFilterPanel({
  open,
  onClose,
  filters,
  onChange,
  onClear,
  accounts,
  categories,
  availableYears,
  total,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  filters: TxFilters;
  onChange: (patch: Partial<TxFilters>) => void;
  onClear: () => void;
  accounts: Account[];
  categories: PanelCategory[];
  availableYears: number[];
  /** How many transactions the filters match now. */
  total: number;
  loading: boolean;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const today = useToday();
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;

  const preset = activePreset(filters, today);
  const count = txFilterCount(filters);
  const months = monthOptions(availableYears, today);
  if (filters.month && !months.some((option) => option.value === filters.month)) {
    months.push(...monthOptions([Number(filters.month.slice(0, 4))], today).filter((option) => option.value === filters.month));
  }
  const { toConfirm, groups } = groupAccounts(accounts);
  const accountGroups = [...(toConfirm.length ? [{ key: "new", title: "New accounts", accounts: toConfirm }] : []), ...groups];
  const allCategories: PanelCategory[] = categories.some((category) => category.name === "Uncategorized")
    ? categories
    : [...categories, { id: UNCATEGORIZED_FILTER, name: "Uncategorized", color: UNCATEGORIZED_COLOR, icon: null }];
  const toggleCategory = (id: string) =>
    onChange({
      categories: filters.categories.includes(id)
        ? filters.categories.filter((item) => item !== id)
        : [...filters.categories, id],
    });

  return (
    <>
      <div aria-hidden className="fixed inset-0 z-40 bg-dark/20 dark:bg-black/40" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="transaction-filters-title"
        className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-stroke bg-white shadow-[var(--shadow-dropdown)] dark:border-dark-3 dark:bg-dark-2 sm:w-[26rem]"
      >
        <div className="flex items-center justify-between border-b border-stroke px-5 py-3 dark:border-dark-3">
          <h2 id="transaction-filters-title" className="flex items-center gap-2 font-semibold text-dark dark:text-white">
            Filters
            {count ? <CountBadge count={count} /> : null}
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-md p-1.5 text-dark-5 hover:bg-gray-1 dark:text-dark-6 dark:hover:bg-dark-3"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
          <Section
            title="Account or card"
            action={filters.account || filters.card ? <ClearLink onClick={() => onChange({ account: "", card: "" })} /> : null}
          >
            {accountGroups.length === 0 ? (
              <p className={cn("text-sm", muted)}>No accounts yet.</p>
            ) : (
              <div className="space-y-3">
                {accountGroups.map((group) => (
                  <div key={group.key}>
                    <p className={cn("mb-1.5 text-xs font-medium", muted)}>{group.title}</p>
                    <div className="divide-y divide-stroke overflow-hidden rounded-lg border border-stroke dark:divide-dark-3 dark:border-dark-3">
                      {group.accounts.map((account) => {
                        const accountOn = filters.account === account.id && !filters.card;
                        return (
                          <div key={account.id}>
                            <OptionRow
                              selected={accountOn}
                              onClick={() => onChange(accountOn ? { account: "", card: "" } : { account: account.id, card: "" })}
                              leading={<AccountAvatar account={account} size={28} />}
                              label={account.name}
                              hint={account.cards.length ? (account.cards.length === 1 ? "1 card" : `${account.cards.length} cards`) : undefined}
                            />
                            {account.cards.map((card) => {
                              const cardOn = filters.card === card.id;
                              return (
                                <OptionRow
                                  key={card.id}
                                  nested
                                  selected={cardOn}
                                  onClick={() => onChange(cardOn ? { account: "", card: "" } : { account: account.id, card: card.id })}
                                  leading={
                                    <span
                                      aria-hidden
                                      className="size-2 shrink-0 rounded-full"
                                      style={{ backgroundColor: account.color }}
                                    />
                                  }
                                  label={cardDisplay(card)}
                                />
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section
            title="Category"
            action={filters.categories.length ? <ClearLink onClick={() => onChange({ categories: [] })} /> : null}
          >
            <div className="grid grid-cols-2 gap-1.5">
              {allCategories.map((category) => {
                const on = filters.categories.includes(category.id);
                return (
                  <button
                    key={category.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleCategory(category.id)}
                    className={cn(
                      "flex min-w-0 items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-sm transition-colors",
                      on
                        ? "border-primary bg-primary/5 text-dark dark:bg-primary/10 dark:text-white"
                        : "border-stroke text-dark hover:border-primary/60 dark:border-dark-3 dark:text-white",
                    )}
                  >
                    <CategoryIcon category={category} size={22} />
                    <span className="min-w-0 flex-1 truncate">{category.name}</span>
                    {on ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                  </button>
                );
              })}
            </div>
          </Section>

          <Section title="Period">
            <div className="flex flex-wrap gap-2">
              {periodPresets(today).map((item) => (
                <Pill key={item.key} on={preset === item.key} onClick={() => onChange(item.patch)}>
                  {item.label}
                </Pill>
              ))}
            </div>
            <div className="mt-3">
              <Select
                value={filters.month}
                options={[{ value: "", label: filters.from || filters.to ? "Custom range" : "Any month" }, ...months]}
                onChange={(month) => onChange({ month, from: "", to: "" })}
                buttonClassName="w-full"
              />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Field label="From">
                <DatePicker
                  variant="field"
                  value={filters.month ? "" : filters.from}
                  onChange={(from) => onChange({ month: "", from, to: filters.month ? "" : filters.to })}
                />
              </Field>
              <Field label="To">
                <DatePicker
                  variant="field"
                  value={filters.month ? "" : filters.to}
                  onChange={(to) => onChange({ month: "", to, from: filters.month ? "" : filters.from })}
                />
              </Field>
            </div>
          </Section>

          <Section title="Amount" action={filters.min || filters.max ? <ClearLink onClick={() => onChange({ min: "", max: "" })} /> : null}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Min">
                <AmountInput value={filters.min} onChange={(min) => onChange({ min })} />
              </Field>
              <Field label="Max">
                <AmountInput value={filters.max} onChange={(max) => onChange({ max })} />
              </Field>
            </div>
          </Section>

          <Section title="Type">
            <div className="flex flex-wrap gap-2">
              <Pill on={!filters.type} onClick={() => onChange({ type: "" })}>
                All
              </Pill>
              {TYPE_FILTERS.map((type) => (
                <Pill key={type} on={filters.type === type} onClick={() => onChange({ type })}>
                  {TYPE_FILTER_LABELS[type]}
                </Pill>
              ))}
            </div>
          </Section>

          <Section title="Source">
            <div className="flex flex-wrap gap-2">
              <Pill on={!filters.source} onClick={() => onChange({ source: "" })}>
                All
              </Pill>
              {SOURCE_FILTERS.map((source) => (
                <Pill key={source} on={filters.source === source} onClick={() => onChange({ source })}>
                  {SOURCE_FILTER_LABELS[source]}
                </Pill>
              ))}
            </div>
          </Section>

          <Section title="Review">
            <div className={cn(segmentedTrack, "h-10")}>
              {REVIEW_FILTERS.map((review) => (
                <button
                  key={review}
                  type="button"
                  aria-pressed={filters.review === review}
                  onClick={() => onChange({ review })}
                  className={segmentedItem(filters.review === review)}
                >
                  {REVIEW_FILTER_LABELS[review]}
                </button>
              ))}
            </div>
          </Section>

          <Section title="Statement">
            <div className="flex flex-wrap gap-2">
              <Pill on={!filters.statement} onClick={() => onChange({ statement: "" })}>
                All
              </Pill>
              {STATEMENT_FILTERS.map((statement) => (
                <Pill key={statement} on={filters.statement === statement} onClick={() => onChange({ statement })}>
                  {STATEMENT_FILTER_LABELS[statement]}
                </Pill>
              ))}
            </div>
          </Section>

          <Section title="Order">
            <div className={cn(segmentedTrack, "h-10")}>
              {(["desc", "asc"] as const).map((order) => (
                <button
                  key={order}
                  type="button"
                  aria-pressed={filters.order === order}
                  onClick={() => onChange({ order })}
                  className={segmentedItem(filters.order === order)}
                >
                  {order === "desc" ? "Newest first" : "Oldest first"}
                </button>
              ))}
            </div>
          </Section>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-stroke px-5 py-3 dark:border-dark-3">
          <button
            type="button"
            onClick={onClear}
            disabled={!count && !filters.q}
            className="text-sm font-medium text-primary disabled:text-dark-5 dark:disabled:text-dark-6"
          >
            Clear all
          </button>
          <Button size="md" onClick={onClose} isLoading={loading}>
            {`Show ${total.toLocaleString("en-SG")} ${total === 1 ? "transaction" : "transactions"}`}
          </Button>
        </div>
      </aside>
    </>
  );
}

export function CountBadge({ count, inverted = false }: { count: number; inverted?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex size-5 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums",
        inverted ? "bg-white text-primary" : "bg-primary text-white",
      )}
    >
      {count}
    </span>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="label-caps text-dark-5 dark:text-dark-6">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function ClearLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="text-xs font-medium text-primary hover:underline">
      Clear
    </button>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className={cn("mb-1 block text-xs font-medium", muted)}>{label}</span>
      {children}
    </label>
  );
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 items-center rounded-full border px-3 text-sm font-medium transition-colors",
        on
          ? "border-primary bg-primary/10 text-primary"
          : "border-stroke text-dark hover:border-primary/60 dark:border-dark-3 dark:text-white",
      )}
    >
      {children}
    </button>
  );
}

function OptionRow({
  selected,
  onClick,
  leading,
  label,
  hint,
  nested = false,
}: {
  selected: boolean;
  onClick: () => void;
  leading: ReactNode;
  label: string;
  hint?: string;
  nested?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-3 text-left text-sm transition-colors",
        nested ? "py-2 pl-[3.25rem] pr-3" : "px-3 py-2",
        selected ? "bg-primary/10 text-primary" : "text-dark hover:bg-gray-1 dark:text-white dark:hover:bg-dark-3/60",
      )}
    >
      {nested ? <span className="flex w-0 justify-center">{leading}</span> : leading}
      <span className={cn("min-w-0 flex-1 truncate", !nested && "font-medium")}>{label}</span>
      {hint && !selected ? <span className={cn("shrink-0 text-xs", muted)}>{hint}</span> : null}
      {selected ? <Check className="size-4 shrink-0 text-primary" /> : null}
    </button>
  );
}

function AmountInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <NumberInput
      step="0.01"
      min="0"
      placeholder="0.00"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      leftIcon={<span className="text-sm">$</span>}
      className="w-full"
      inputClassName="w-full bg-white dark:bg-dark-2 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
    />
  );
}
