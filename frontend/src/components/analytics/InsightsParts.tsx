"use client";

import { useState, type CSSProperties } from "react";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { formatCurrency } from "@/components/analytics/parts";
import { PRIMARY } from "@/components/analytics/ReportParts";
import { UNCATEGORIZED_COLOR } from "@/lib/tint";
import { cn } from "@/lib/utils";
import {
  INSIGHTS_LIMIT,
  percentText,
  type ChangeRow,
  type PaceBar,
} from "../../../shared/monthInsights";

/** The reference bars (last month, the average): the pace chart's muted grey. */
const REFERENCE = "#94A3B8";

/** A small neutral label: "New", "New merchant", "Unusually large". */
export function Tag({ children }: { children: string }) {
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md bg-gray-2 px-1.5 py-px text-[11px] font-medium text-dark-5 dark:bg-dark-3 dark:text-dark-6">
      {children}
    </span>
  );
}

export function ShowAll({ total, expanded, onToggle }: { total: number; expanded: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} className="mt-2 px-2 text-sm font-medium text-primary hover:underline">
      {expanded ? "Show fewer" : `Show all ${total}`}
    </button>
  );
}

/** This month, last month and the average as bars on one scale, the current month in the primary colour. */
export function PaceBars({ bars }: { bars: PaceBar[] }) {
  return (
    <ul className="space-y-3">
      {bars.map((bar) => (
        <li key={bar.key} className="grid grid-cols-[7.5rem_minmax(0,1fr)_6.5rem] items-center gap-3 text-sm">
          <span className={cn("truncate", bar.key === "current" ? "font-medium text-dark dark:text-white" : "text-dark-5 dark:text-dark-6")}>
            {bar.name}
          </span>
          <span className="h-2 rounded-full bg-gray-2 dark:bg-dark-3">
            <span
              className="block h-2 rounded-full"
              style={{ width: `${Math.max(bar.share * 100, bar.value > 0 ? 1 : 0)}%`, backgroundColor: bar.key === "current" ? PRIMARY : REFERENCE }}
            />
          </span>
          <span className={cn("text-right tabular-nums", bar.key === "current" ? "font-semibold text-dark dark:text-white" : "text-dark-5 dark:text-dark-6")}>
            {formatCurrency(bar.value)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** "+$491.85 −90%": the amount coloured by meaning, the percent muted. */
function ChangeLabel({ row, className }: { row: ChangeRow; className?: string }) {
  const percent = percentText(row);
  return (
    <span className={cn("whitespace-nowrap text-xs tabular-nums", className)}>
      <span className={cn("font-semibold", row.delta > 0 ? "text-red" : "text-green")}>{formatCurrency(row.delta, { signed: true })}</span>
      {percent ? <span className="ml-1 text-dark-5 dark:text-dark-6">{percent}</span> : null}
    </span>
  );
}

/**
 * Category changes as diverging bars from a centre line: less spending to
 * the left in green, more to the right in red, the change at the bar's tip.
 * On a phone-width screen the change sits beside the name instead.
 */
export function CategoryChanges({ rows, limit = INSIGHTS_LIMIT }: { rows: ChangeRow[]; limit?: number }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, limit);
  const grid = "sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]";
  return (
    <div>
      <div className={cn("mb-1 hidden gap-4 px-2 text-xs text-dark-5 sm:grid dark:text-dark-6", grid)}>
        <span />
        <span className="grid grid-cols-2">
          <span className="pr-3 text-right">Spent less</span>
          <span className="pl-3">Spent more</span>
        </span>
      </div>
      <ul>
        {shown.map((row) => {
          const less = row.delta < 0;
          const bar = { "--share": row.share } as CSSProperties;
          const barClass = "block h-2 min-w-[3px] w-[calc(var(--share)*100%)] sm:w-[calc(var(--share)*(100%_-_7rem))]";
          return (
            <li key={row.key} className={cn("grid items-center gap-x-4 gap-y-2 rounded-lg px-2 py-2", grid)}>
              <div className="flex min-w-0 items-center gap-3">
                <CategoryIcon category={{ name: row.name, color: row.color || UNCATEGORIZED_COLOR, icon: row.icon }} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium text-dark dark:text-white">{row.name}</span>
                    {row.isNew ? <Tag>New</Tag> : null}
                  </p>
                  <p className="text-xs tabular-nums text-dark-5 dark:text-dark-6">
                    {formatCurrency(row.previousTotalOut)} → {formatCurrency(row.totalOut)}
                  </p>
                </div>
                <ChangeLabel row={row} className="sm:hidden" />
              </div>
              <div className="grid h-6 grid-cols-2 items-center">
                <div className="flex h-full items-center justify-end gap-2 border-r border-stroke dark:border-dark-3">
                  {less ? (
                    <>
                      <ChangeLabel row={row} className="hidden sm:inline" />
                      <span className={cn(barClass, "rounded-l-full bg-green")} style={bar} />
                    </>
                  ) : null}
                </div>
                <div className="flex h-full items-center gap-2">
                  {less ? null : (
                    <>
                      <span className={cn(barClass, "rounded-r-full bg-red")} style={bar} />
                      <ChangeLabel row={row} className="hidden sm:inline" />
                    </>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > limit ? <ShowAll total={rows.length} expanded={expanded} onToggle={() => setExpanded(!expanded)} /> : null}
    </div>
  );
}
