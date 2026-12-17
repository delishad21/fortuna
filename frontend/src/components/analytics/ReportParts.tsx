"use client";

import { useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { segmentedItem, segmentedTrack } from "@/components/ui/PageTabs";
import {
  ChartTooltip,
  chartAxisTick,
  chartCursor,
  chartGrid,
  chartXAxis,
  chartYAxis,
  formatCurrency,
  formatDay,
  formatMonth,
} from "@/components/analytics/parts";
import { BAR_RADIUS } from "@/lib/radius";
import { niceTicks, paceRows, type FlowPoint } from "../../../shared/analyticsReport";
import { cn } from "@/lib/utils";

export const PRIMARY = "#5750F1";
/** The previous period's line: a muted grey that reads in both modes. */
const PREVIOUS = "#94A3B8";
/** The grouped tail of the category donut. */
export const OTHER_COLOR = "#64748B";
const GREEN = "#22AD5C";
const RED = "#F23030";

export type { FlowPoint };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** YAxis props for round ticks over the values. */
const roundAxis = (values: number[]) => {
  const ticks = niceTicks(Math.min(...values, 0), Math.max(...values, 0));
  return ticks ? { ticks, domain: [ticks[0], ticks[ticks.length - 1]] as [number, number] } : {};
};

/** "12 Dec" for a day key, "Dec 26" for a month key. */
const pointLabel = (key: string) => (key.length > 7 ? formatDay(key) : formatMonth(key, "MMM yy"));

/** A small Segmented switch for a card header. */
export function SmallSegmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className={cn(segmentedTrack, "h-9")}>
      {options.map((option) => (
        <button key={option.value} type="button" onClick={() => onChange(option.value)} className={cn(segmentedItem(value === option.value), "text-xs")}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** A change in percent as plain muted text, for the secondary figures. */
export function QuietChange({ value, previous, suffix }: { value: number; previous: number; suffix: string }) {
  if (!(previous > 0)) return null;
  const percent = Math.round((value / previous) * 100);
  if (percent === 0) return <span>Same as {suffix}</span>;
  const Icon = percent > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-0.5">
      <Icon className="size-3.5" />
      {Math.abs(percent)}% vs {suffix}
    </span>
  );
}

/** One figure in the hero card's side column. */
export function SideStat({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="label-caps text-dark-5 dark:text-dark-6">{label}</p>
      <p className="figure mt-1 truncate text-lg text-dark dark:text-white">{value}</p>
      {sub ? <div className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">{sub}</div> : null}
    </div>
  );
}

/**
 * Running total of this period day by day (or month by month) against the
 * previous period's, aligned by position. The current line stops at today.
 */
export function PaceChart({
  current,
  previous,
  value,
  upTo,
  currentName,
  previousName,
}: {
  current: FlowPoint[];
  previous: FlowPoint[];
  value: (point: FlowPoint) => number;
  /** Keys after this one are still to come. */
  upTo: string;
  currentName: string;
  previousName: string;
}) {
  const rows = paceRows(current, previous, value, upTo);
  const length = rows.length;
  const lastCurrent = rows.reduce((last, row, index) => (row.current !== null ? index : last), -1);
  const step = Math.max(1, Math.ceil(length / 6));
  const ticks = rows.filter((_, index) => index % step === 0).map((row) => row.index);
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-dark-5 dark:text-dark-6">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: PRIMARY }} />
          {currentName}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ backgroundColor: PREVIOUS }} />
          {previousName}
        </span>
      </div>
      <div className="h-[200px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid {...chartGrid} />
            <XAxis
              dataKey="index"
              type="number"
              domain={[0, Math.max(length - 1, 1)]}
              ticks={ticks}
              interval="preserveStart"
              minTickGap={8}
              tickFormatter={(index: number) => (rows[index] ? pointLabel(rows[index].key) : "")}
              {...chartXAxis}
            />
            <YAxis {...chartYAxis} {...roundAxis(rows.flatMap((row) => [row.current ?? 0, row.previous ?? 0]))} />
            <Tooltip
              cursor={{ stroke: "var(--chart-grid)", strokeWidth: 1 }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                if (!active || !row) return null;
                return (
                  <div className="min-w-44 rounded-lg border border-stroke bg-white px-3 py-2 text-sm shadow-card dark:border-dark-3 dark:bg-dark-2">
                    {row.current !== null ? (
                      <TooltipRow color={PRIMARY} name={`To ${pointLabel(row.key)}`} value={row.current} />
                    ) : null}
                    {row.previous !== null && row.previousKey ? (
                      <TooltipRow color={PREVIOUS} name={`To ${pointLabel(row.previousKey)}`} value={row.previous} />
                    ) : null}
                  </div>
                );
              }}
            />
            <Line
              dataKey="previous"
              name={previousName}
              stroke={PREVIOUS}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, fill: PREVIOUS, strokeWidth: 2, className: "stroke-white dark:stroke-gray-dark" }}
              isAnimationActive={false}
              connectNulls={false}
            />
            <Line
              dataKey="current"
              name={currentName}
              stroke={PRIMARY}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              isAnimationActive={false}
              connectNulls={false}
              dot={(props: { cx?: number; cy?: number; index?: number }) =>
                props.index === lastCurrent && props.cx !== undefined && props.cy !== undefined ? (
                  <circle key="end" cx={props.cx} cy={props.cy} r={4} fill={PRIMARY} strokeWidth={2} className="stroke-white dark:stroke-gray-dark" />
                ) : (
                  <g key={props.index} />
                )
              }
              activeDot={{ r: 4, fill: PRIMARY, strokeWidth: 2, className: "stroke-white dark:stroke-gray-dark" }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function TooltipRow({ color, name, value }: { color: string; name: string; value: number }) {
  return (
    <p className="flex items-center justify-between gap-4 text-dark-5 dark:text-dark-6">
      <span className="flex items-center gap-2">
        <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} />
        {name}
      </span>
      <span className="font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(value)}</span>
    </p>
  );
}

export type DonutRow = {
  key: string;
  name: string;
  color: string;
  icon?: string | null;
  value: number;
  transactionCount: number;
  /** The grouped tail: not a filter. */
  other?: boolean;
};

/**
 * Donut of a period's categories with the total in the middle, and the
 * legend beside it. With a category selected the others are dimmed.
 */
export function CategoryDonut({
  rows,
  selectedKey,
  onSelect,
}: {
  rows: DonutRow[];
  selectedKey?: string | null;
  onSelect: (key: string) => void;
}) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const selected = rows.find((row) => row.key === selectedKey);
  const dimmed = (row: DonutRow) => !!selected && row.key !== selected.key;
  const share = (value: number) => (total ? Math.round((value / total) * 100) : 0);
  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center">
      <div className="relative size-52 shrink-0 2xl:size-60">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={rows}
              dataKey="value"
              nameKey="name"
              innerRadius="64%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              strokeWidth={2}
              isAnimationActive={false}
              onClick={(_, index) => {
                const row = rows[index];
                if (row && !row.other) onSelect(row.key);
              }}
            >
              {rows.map((row) => (
                <Cell
                  key={row.key}
                  fill={row.color}
                  fillOpacity={dimmed(row) ? 0.25 : 1}
                  className={cn("stroke-white outline-none dark:stroke-gray-dark", !row.other && "cursor-pointer")}
                />
              ))}
            </Pie>
            <Tooltip content={<ChartTooltip />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
          <span className="max-w-full truncate text-xs text-dark-5 dark:text-dark-6">{selected ? selected.name : "Total"}</span>
          <span className="figure text-lg text-dark dark:text-white">{formatCurrency(selected ? selected.value : total)}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 max-w-md flex-1 space-y-0.5">
        {rows.map((row) => {
          const content = (
            <>
              {row.other ? (
                <span className="flex size-7 shrink-0 items-center justify-center">
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: row.color }} />
                </span>
              ) : (
                <CategoryIcon category={{ name: row.name, color: row.color, icon: row.icon }} size={28} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-dark dark:text-white">{row.name}</span>
                <span className="block text-xs text-dark-5 dark:text-dark-6">{plural(row.transactionCount, "transaction")}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(row.value)}</span>
                <span className="block text-xs tabular-nums text-dark-5 dark:text-dark-6">{share(row.value)}%</span>
              </span>
            </>
          );
          const rowClass = cn("flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left", dimmed(row) && "opacity-50");
          return (
            <li key={row.key}>
              {row.other ? (
                <div className={rowClass}>{content}</div>
              ) : (
                <button
                  type="button"
                  data-category-row
                  onClick={() => onSelect(row.key)}
                  className={cn(rowClass, "transition hover:bg-gray-2 dark:hover:bg-dark-3", row.key === selectedKey && "bg-primary/5 ring-1 ring-primary/30")}
                >
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export type RankedRow = { key: string; name: string; value: number; transactionCount: number; avatar: ReactNode };

/** A ranked list with a thin bar per row; the first `limit` rows until "Show all". */
export function RankedList({
  rows,
  limit = 8,
  selectedKey,
  onSelect,
}: {
  rows: RankedRow[];
  limit?: number;
  selectedKey?: string | null;
  onSelect: (key: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? rows : rows.slice(0, limit);
  const max = Math.max(...rows.map((row) => row.value), 0);
  return (
    <div>
      <ul className="space-y-0.5">
        {shown.map((row) => (
          <li key={row.key}>
            <button
              type="button"
              onClick={() => onSelect(row.key)}
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition hover:bg-gray-2 dark:hover:bg-dark-3",
                row.key === selectedKey && "bg-primary/5 ring-1 ring-primary/30",
              )}
            >
              {row.avatar}
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-sm font-medium text-dark dark:text-white">{row.name}</span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(row.value)}</span>
                </span>
                <span className="mt-1 flex items-center gap-3">
                  <span className="h-1 flex-1 rounded-full bg-gray-2 dark:bg-dark-3">
                    <span
                      className="block h-1 rounded-full"
                      style={{ width: `${max ? Math.max((row.value / max) * 100, 1) : 0}%`, backgroundColor: PRIMARY }}
                    />
                  </span>
                  <span className="w-24 shrink-0 text-right text-xs text-dark-5 dark:text-dark-6">{plural(row.transactionCount, "transaction")}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {rows.length > limit ? (
        <button type="button" onClick={() => setExpanded(!expanded)} className="mt-2 px-2 text-sm font-medium text-primary hover:underline">
          {expanded ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      ) : null}
    </div>
  );
}

/**
 * Bars per day (or month) in the primary colour, with a dashed line at the
 * average. Net flow is green above zero and red below.
 */
export function FlowBars({
  data,
  mode,
  onSelect,
}: {
  data: FlowPoint[];
  mode: "spending" | "income" | "inOut" | "net";
  onSelect?: (key: string) => void;
}) {
  const shown = (item: FlowPoint) =>
    mode === "income" ? item.totalIn : mode === "spending" ? item.totalOut : item.totalIn || item.totalOut;
  if (data.length === 0 || data.every((item) => !shown(item))) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-dark-5 dark:text-dark-6">
        {mode === "income" ? "No income in this period." : mode === "spending" ? "No spending in this period." : "Nothing in this period."}
      </div>
    );
  }
  const rows = data.map((item) => ({ ...item, label: pointLabel(item.key) }));
  const single = mode === "spending" || mode === "income";
  const average = single
    ? rows.reduce((sum, row) => sum + (mode === "income" ? row.totalIn : row.totalOut), 0) / rows.length
    : 0;
  const step = Math.max(1, Math.ceil(rows.length / 10));
  const ticks = rows.filter((_, index) => index % step === 0).map((row) => row.label);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={rows}
        barGap={2}
        barCategoryGap="20%"
        margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
        onClick={(state) => {
          const key = (state?.activePayload?.[0]?.payload as FlowPoint | undefined)?.key;
          if (key && onSelect) onSelect(key);
        }}
        style={onSelect ? { cursor: "pointer" } : undefined}
      >
        <CartesianGrid {...chartGrid} />
        <XAxis dataKey="label" {...chartXAxis} ticks={ticks} interval="preserveStart" minTickGap={8} />
        <YAxis
          {...chartYAxis}
          {...roundAxis(
            rows.flatMap((row) => (mode === "net" ? [row.net] : mode === "inOut" ? [row.totalIn, row.totalOut] : [mode === "income" ? row.totalIn : row.totalOut])),
          )}
        />
        <Tooltip content={<ChartTooltip />} cursor={chartCursor} />
        {(mode === "income" || mode === "inOut") && (
          <Bar dataKey="totalIn" name="Income" fill={mode === "income" ? PRIMARY : GREEN} radius={BAR_RADIUS} maxBarSize={24} />
        )}
        {(mode === "spending" || mode === "inOut") && <Bar dataKey="totalOut" name="Spending" fill={PRIMARY} radius={BAR_RADIUS} maxBarSize={24} />}
        {mode === "net" && (
          <Bar dataKey="net" name="Net flow" radius={BAR_RADIUS} maxBarSize={24}>
            {rows.map((item) => (
              <Cell key={item.key} fill={item.net >= 0 ? GREEN : RED} />
            ))}
          </Bar>
        )}
        {single && average > 0 ? (
          <ReferenceLine
            y={average}
            stroke="var(--chart-muted)"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            strokeOpacity={0.7}
            ifOverflow="extendDomain"
            label={{ value: "avg", position: "insideTopRight", ...chartAxisTick }}
          />
        ) : null}
      </BarChart>
    </ResponsiveContainer>
  );
}
