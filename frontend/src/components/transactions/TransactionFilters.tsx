"use client";
import { useToday } from "@/components/providers/TimeZoneProvider";

/**
 * The top of the Transactions page: search, a quick month, the Filters
 * button (with how many are on), a removable chip for every active filter,
 * and a line that sums up the filtered list. The full set of filters is in
 * the side panel (TransactionFilterPanel).
 */

import Link from "next/link";
import { ArrowRight, Search, SlidersHorizontal, X } from "lucide-react";
import { REVIEW } from "@/lib/glossary";
import { monthOptions } from "@/lib/months";
import { Card } from "@/components/ui/Card";
import { Select } from "@/components/ui/Select";
import { CountBadge } from "@/components/transactions/TransactionFilterPanel";
import {
  summaryParts,
  txFilterChips,
  txFilterCount,
  type TxFilterLookups,
  type TxFilters,
  type TxSummary,
} from "@/lib/transactionFilters";
import { cn } from "@/lib/utils";

const muted = "text-dark-5 dark:text-dark-6";

export function TransactionFilters({
  filters,
  onChange,
  onClear,
  onOpenPanel,
  panelOpen,
  lookups,
  availableYears,
  summary,
  waitingForReview,
}: {
  filters: TxFilters;
  onChange: (patch: Partial<TxFilters>) => void;
  onClear: () => void;
  onOpenPanel: () => void;
  panelOpen: boolean;
  lookups: TxFilterLookups;
  availableYears: number[];
  summary: TxSummary | null;
  /** Entries in To review, outside the default list. */
  waitingForReview: number;
}) {
  const today = useToday();
  const chips = txFilterChips(filters, lookups);
  const count = txFilterCount(filters);
  const custom = !filters.month && Boolean(filters.from || filters.to);
  const months = monthOptions(availableYears, today);
  if (filters.month && !months.some((option) => option.value === filters.month)) {
    months.push(...monthOptions([Number(filters.month.slice(0, 4))], today).filter((option) => option.value === filters.month));
  }
  const showWaiting = filters.review === "reviewed" && waitingForReview > 0;

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 basis-full sm:basis-auto sm:flex-1">
          <Search className={cn("pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2", muted)} aria-hidden />
          <input
            type="search"
            value={filters.q}
            onChange={(event) => onChange({ q: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape" && filters.q) {
                event.preventDefault();
                onChange({ q: "" });
              }
            }}
            placeholder="Search merchant, label or amount"
            aria-label="Search transactions"
            className="h-11 w-full rounded-lg border border-stroke bg-white pl-10 pr-9 text-sm text-dark outline-none transition-colors placeholder:text-dark-5 focus:border-primary focus:ring-1 focus:ring-primary dark:border-dark-3 dark:bg-dark-2 dark:text-white dark:placeholder:text-dark-6 [&::-webkit-search-cancel-button]:hidden"
          />
          {filters.q ? (
            <button
              type="button"
              onClick={() => onChange({ q: "" })}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-dark-5 hover:bg-gray-2 dark:text-dark-6 dark:hover:bg-dark-3"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <div className="min-w-0 flex-1 sm:w-48 sm:flex-none">
          <Select
            value={custom ? "custom" : filters.month}
            options={[
              { value: "", label: "All time" },
              ...(custom ? [{ value: "custom", label: "Custom range" }] : []),
              ...months,
            ]}
            onChange={(month) => {
              if (month !== "custom") onChange({ month, from: "", to: "" });
            }}
            buttonClassName="w-full min-w-0"
          />
        </div>
        <button
          type="button"
          onClick={onOpenPanel}
          aria-expanded={panelOpen}
          aria-haspopup="dialog"
          className={cn(
            "inline-flex h-11 shrink-0 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors",
            count
              ? "border-primary bg-primary/10 text-primary dark:bg-primary/15"
              : "border-stroke text-dark hover:border-primary hover:text-primary dark:border-dark-3 dark:text-white",
          )}
        >
          <SlidersHorizontal className="size-4" />
          Filters
          {count ? <CountBadge count={count} /> : null}
        </button>
      </div>

      {chips.length ? (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border border-stroke bg-gray-1 pl-3 pr-1 text-sm text-dark dark:border-dark-3 dark:bg-dark-2 dark:text-white"
            >
              {chip.color ? (
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: chip.color }} />
              ) : null}
              <span className="truncate">{chip.label}</span>
              <button
                type="button"
                aria-label={`Remove ${chip.label}`}
                onClick={() => onChange(chip.without)}
                className="flex size-6 shrink-0 items-center justify-center rounded-full text-dark-5 transition-colors hover:bg-gray-3 hover:text-dark dark:text-dark-6 dark:hover:bg-dark-3 dark:hover:text-white"
              >
                <X className="size-3.5" />
              </button>
            </span>
          ))}
          <button type="button" onClick={onClear} className="ml-1 text-sm font-medium text-primary hover:underline">
            Clear all
          </button>
        </div>
      ) : null}

      {summary || showWaiting ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-stroke pt-3 text-sm dark:border-dark-3">
          {summary ? (
            <p className={cn("flex flex-wrap items-center gap-x-2", muted)} title="Internal transfers are left out of the money in and out. Your spending also leaves out what others owe you back, as on the dashboard.">
              {summaryParts(summary).map((part, index) => (
                <span key={part} className="inline-flex items-center gap-2">
                  {index ? <span aria-hidden>·</span> : null}
                  <span className={index === 0 ? "font-medium text-dark dark:text-white" : undefined}>
                    <SummaryPart text={part} />
                  </span>
                </span>
              ))}
            </p>
          ) : (
            <span />
          )}
          {showWaiting ? (
            <Link href="/review" className="group inline-flex items-center gap-2">
              <span className="size-1.5 shrink-0 rounded-full bg-yellow-dark" aria-hidden />
              <span className={muted}>
                <span className="figure font-semibold text-dark dark:text-white">{waitingForReview}</span> {REVIEW.waiting}
              </span>
              <span className={muted} aria-hidden>
                ·
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-primary group-hover:underline">
                Review <ArrowRight className="size-3.5" />
              </span>
            </Link>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

/** "$594.29 out": the figure in the figure font. */
function SummaryPart({ text }: { text: string }) {
  const space = text.indexOf(" ");
  const figure = text.slice(0, space);
  const rest = text.slice(space);
  return (
    <>
      <span className="figure font-semibold text-dark dark:text-white">{figure}</span>
      {rest}
    </>
  );
}
