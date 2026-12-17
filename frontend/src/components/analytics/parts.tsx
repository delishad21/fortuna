"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Card } from "@/components/ui/Card";
import { CategoryIcon, TransactionAvatar } from "@/components/ui/CategoryIcon";
import type { TransactionCardTransaction } from "@/components/transactions/TransactionCard";
import { accountDisplayMap } from "@/lib/accounts";
import type { CardNetwork } from "@/lib/accountTypes";
import { Select } from "@/components/ui/Select";
import { segmentedItem, segmentedTrack } from "@/components/ui/PageTabs";
import { cn } from "@/lib/utils";

export const formatCurrency = (value: number, options: { signed?: boolean } = {}) => {
  const formatted = new Intl.NumberFormat("en-SG", {
    style: "currency",
    currency: "SGD",
    maximumFractionDigits: 2,
  }).format(Math.abs(value || 0));
  if (!options.signed) return value < 0 ? `-${formatted}` : formatted;
  return `${value < 0 ? "-" : "+"}${formatted}`;
};

export const formatMonth = (month: string | null, pattern = "MMM yyyy") =>
  month ? format(parseISO(`${month}-01`), pattern) : "No month";

/** Calendar date of an ISO timestamp, ignoring the viewer's timezone. */
export const isoDay = (value: string | Date) =>
  (typeof value === "string" ? value : value.toISOString()).slice(0, 10);

export const formatDay = (value: string | Date, pattern = "d MMM") =>
  format(parseISO(isoDay(value)), pattern);

export function SectionCard({
  title,
  action,
  children,
  className,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <div className="mb-4 flex min-h-8 items-center justify-between gap-3">
        <h3 className="text-lg font-semibold text-dark dark:text-white">{title}</h3>
        {action}
      </div>
      <div className="flex-1">{children}</div>
    </Card>
  );
}

export function EmptyText({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-dark-5 dark:text-dark-6">{children}</p>;
}

export function StatCard({
  label,
  value,
  tone = "default",
  sub,
  empty,
  href,
}: {
  label: string;
  value: string;
  tone?: "default" | "good" | "bad" | "primary";
  sub?: ReactNode;
  /** Shown instead of the figure when there's nothing yet ("Nothing yet today"). */
  empty?: string | null;
  /** The figure's entries (Transactions, filtered): the whole card links there. */
  href?: string | null;
}) {
  const toneClass = {
    default: "text-dark dark:text-white",
    good: "text-green",
    bad: "text-red",
    primary: "text-primary",
  }[tone];
  const card = (
    <Card className={cn("p-3 sm:p-5", href && "h-full transition-colors group-hover:border-primary")}>
      <p className="label-caps text-dark-5 dark:text-dark-6">{label}</p>
      {empty ? (
        <p className="mt-2 flex min-h-[30px] items-end text-sm font-medium text-dark-5 sm:text-base dark:text-dark-6">{empty}</p>
      ) : (
        <p className={cn("figure mt-2 text-lg sm:text-figure", toneClass)}>{value}</p>
      )}
      {sub ? <div className="mt-2 text-xs text-dark-5 dark:text-dark-6">{sub}</div> : null}
    </Card>
  );
  return href ? (
    <Link
      href={href}
      aria-label={`${label}: ${empty || value}. Show its transactions`}
      className="group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-gray-2 dark:focus-visible:ring-offset-dark"
    >
      {card}
    </Link>
  ) : (
    card
  );
}

/**
 * A change as a small tinted badge (more spending red, less green; `invert`
 * for income), with an optional muted suffix after it.
 */
export function DeltaBadge({
  value,
  previous,
  suffix,
  invert = false,
}: {
  value: number;
  previous?: number | null;
  suffix?: string;
  invert?: boolean;
}) {
  if (Math.abs(value) < 0.005) {
    return <span className="text-sm text-dark-5 dark:text-dark-6">No change{suffix ? ` ${suffix}` : ""}</span>;
  }
  const up = value > 0;
  const good = invert ? up : !up;
  const percent = previous ? Math.round((value / previous) * 100) : null;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums",
          good ? "bg-green/15 text-green" : "bg-red/15 text-red",
        )}
      >
        <Icon className="size-3.5" />
        {formatCurrency(Math.abs(value))}
        {percent !== null && Number.isFinite(percent) ? ` (${up ? "+" : ""}${percent}%)` : ""}
      </span>
      {suffix ? <span className="text-xs text-dark-5 dark:text-dark-6">{suffix}</span> : null}
    </span>
  );
}

/**
 * One bar split by share (categories of a month, in their colours), with a
 * legend of the largest few; "N more" opens the rest. With `hrefFor`, each
 * segment and legend item links there (the category's transactions).
 */
export function CompositionBar({
  rows,
  legend = 5,
  hrefFor,
}: {
  rows: Array<{ key: string; name: string; color?: string | null; value: number }>;
  legend?: number;
  hrefFor?: (row: { key: string; name: string }) => string | null;
}) {
  const [showAll, setShowAll] = useState(false);
  const shown = rows.filter((row) => row.value > 0);
  const total = shown.reduce((sum, row) => sum + row.value, 0);
  if (!total) return null;
  const share = (value: number) => Math.round((value / total) * 100);
  const listed = showAll ? shown : shown.slice(0, legend);
  return (
    <div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-gray-2 dark:bg-dark-3">
        {shown.map((row) => {
          const href = hrefFor?.(row);
          const style = { width: `${(row.value / total) * 100}%`, minWidth: 3, backgroundColor: row.color || "#9ca3af" };
          const title = `${row.name}: ${formatCurrency(row.value)} (${share(row.value)}%)`;
          return href ? (
            <Link
              key={row.key}
              href={href}
              title={title}
              aria-label={`${row.name} transactions`}
              tabIndex={-1}
              className="h-full transition-opacity first:rounded-l-full last:rounded-r-full hover:opacity-80"
              style={style}
            />
          ) : (
            <span key={row.key} className="h-full first:rounded-l-full last:rounded-r-full" style={style} title={title} />
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-dark-5 dark:text-dark-6">
        {listed.map((row) => {
          const href = hrefFor?.(row);
          const content = (
            <>
              <span className="size-2 rounded-full" style={{ backgroundColor: row.color || "#9ca3af" }} />
              {row.name} <span className="tabular-nums">{share(row.value)}%</span>
            </>
          );
          return href ? (
            <Link
              key={row.key}
              href={href}
              className="inline-flex items-center gap-1.5 rounded transition-colors hover:text-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:hover:text-white"
            >
              {content}
            </Link>
          ) : (
            <span key={row.key} className="inline-flex items-center gap-1.5">
              {content}
            </span>
          );
        })}
        {shown.length > legend ? (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((open) => !open)}
            className="rounded font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {showAll ? "Show less" : `${shown.length - legend} more`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Change in spending: more spending is red, less is green. Pass `invert` for
 * income-like values where an increase is good.
 */
export function Delta({
  value,
  previous,
  suffix,
  invert = false,
}: {
  value: number;
  previous?: number | null;
  suffix?: string;
  invert?: boolean;
}) {
  if (Math.abs(value) < 0.005) {
    return <span className="text-dark-5 dark:text-dark-6">No change{suffix ? ` ${suffix}` : ""}</span>;
  }
  const up = value > 0;
  const good = invert ? up : !up;
  const percent = previous ? Math.round((value / previous) * 100) : null;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span>
      <span className={cn("inline-flex items-center gap-0.5 whitespace-nowrap font-medium", good ? "text-green" : "text-red")}>
        <Icon className="size-3.5" />
        {formatCurrency(Math.abs(value))}
        {percent !== null && Number.isFinite(percent) ? ` (${up ? "+" : ""}${percent}%)` : ""}
      </span>
      {suffix ? <span className="text-dark-5 dark:text-dark-6"> {suffix}</span> : null}
    </span>
  );
}

export function MonthSwitcher({
  months,
  value,
  onChange,
  loading,
  currentMonth,
  compact = false,
}: {
  /** Month keys, newest first. */
  months: string[];
  value: string | null;
  onChange: (month: string) => void;
  loading?: boolean;
  /** The running month, labelled "(so far)". */
  currentMonth?: string | null;
  /** Narrower arrows and short month names ("Dec 2026"), for a crowded filter row. */
  compact?: boolean;
}) {
  const index = value ? months.indexOf(value) : -1;
  const older = index >= 0 ? months[index + 1] : undefined;
  const newer = index > 0 ? months[index - 1] : undefined;
  const buttonClass =
    "flex h-11 shrink-0 items-center justify-center rounded-lg border border-stroke bg-white text-dark transition hover:border-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-stroke dark:border-dark-3 dark:bg-dark-2 dark:text-white dark:hover:border-primary";
  const arrowClass = cn(buttonClass, compact ? "w-8" : "w-11");
  const name = compact ? "MMM" : "MMMM";
  return (
    <div className={cn("flex items-center", compact ? "gap-1" : "gap-2")}>
      <button type="button" className={arrowClass} disabled={!older || loading} onClick={() => older && onChange(older)} aria-label="Previous month">
        <ChevronLeft className="size-4" />
      </button>
      <div className={compact ? "w-36" : "w-44"}>
        <Select
          value={value || ""}
          options={months.map((month) => ({
            value: month,
            label: `${formatMonth(month, month === currentMonth ? name : `${name} yyyy`)}${month === currentMonth ? " (so far)" : ""}`,
          }))}
          onChange={onChange}
          disabled={loading || months.length === 0}
          placeholder="Month"
          buttonClassName="w-full min-w-0"
        />
      </div>
      <button type="button" className={arrowClass} disabled={!newer || loading} onClick={() => newer && onChange(newer)} aria-label="Next month">
        <ChevronRight className="size-4" />
      </button>
    </div>
  );
}

export type BarRow = {
  key: string;
  name: string;
  color?: string;
  value: number;
  /** A category: its tile instead of the colour dot. */
  tile?: boolean;
  helper?: ReactNode;
  trailing?: ReactNode;
};

/** Ranked horizontal bars: name, share of the largest row, amount. */
export function BarList({
  rows,
  valueTone = "default",
  onSelect,
  hrefFor,
  selectedKey,
  limit,
}: {
  rows: BarRow[];
  valueTone?: "default" | "good" | "bad";
  onSelect?: (key: string) => void;
  /** Each row as a link (its transactions); null for rows with none. */
  hrefFor?: (row: BarRow) => string | null;
  selectedKey?: string | null;
  limit?: number;
}) {
  const shown = limit ? rows.slice(0, limit) : rows;
  const max = Math.max(...shown.map((row) => Math.abs(row.value)), 0);
  const total = rows.reduce((sum, row) => sum + Math.abs(row.value), 0);
  const toneClass = valueTone === "good" ? "text-green" : valueTone === "bad" ? "text-red" : "text-dark dark:text-white";
  return (
    <div className="space-y-1">
      {shown.map((row) => {
        const width = max ? Math.max((Math.abs(row.value) / max) * 100, 2) : 0;
        const share = total ? Math.round((Math.abs(row.value) / total) * 100) : 0;
        const content = (
          <>
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                {row.tile ? (
                  <CategoryIcon category={{ name: row.name, color: row.color }} size={24} />
                ) : (
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color || "#9ca3af" }} />
                )}
                <span className="truncate font-medium text-dark dark:text-white">{row.name}</span>
                <span className="shrink-0 text-xs text-dark-5 dark:text-dark-6">{share}%</span>
              </span>
              <span className={cn("shrink-0 font-semibold tabular-nums", toneClass)}>{formatCurrency(row.value)}</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-gray-2 dark:bg-dark-3">
              <div className="h-1.5 rounded-full" style={{ width: `${width}%`, backgroundColor: row.color || "#9ca3af" }} />
            </div>
            {row.helper || row.trailing ? (
              <div className="mt-1 flex items-center justify-between gap-3 text-xs text-dark-5 dark:text-dark-6">
                <span>{row.helper}</span>
                <span>{row.trailing}</span>
              </div>
            ) : null}
          </>
        );
        const href = hrefFor?.(row);
        if (href)
          return (
            <Link
              key={row.key}
              href={href}
              className="block rounded-lg px-2 py-2 transition-colors hover:bg-gray-1 focus-visible:bg-gray-1 focus-visible:outline-none dark:hover:bg-dark-3/50 dark:focus-visible:bg-dark-3/50"
            >
              {content}
            </Link>
          );
        return onSelect ? (
          <button
            key={row.key}
            type="button"
            onClick={() => onSelect(row.key)}
            className={cn(
              "block w-full rounded-lg px-2 py-2 text-left transition hover:bg-gray-2 dark:hover:bg-dark-3",
              selectedKey === row.key && "bg-primary/5 ring-1 ring-primary/30",
            )}
          >
            {content}
          </button>
        ) : (
          <div key={row.key} className="px-2 py-2">
            {content}
          </div>
        );
      })}
    </div>
  );
}

export type CompactTransaction = {
  id: string;
  date: string;
  description: string;
  label?: string | null;
  amountIn: number;
  amountOut: number;
  category?: { id: string; name: string; color: string; icon?: string | null } | null;
  imageId?: string | null;
};

export function TransactionRows({
  transactions,
  renderAside,
}: {
  transactions: CompactTransaction[];
  renderAside?: (tx: CompactTransaction) => ReactNode;
}) {
  return (
    <div className="divide-y divide-stroke dark:divide-stroke-dark">
      {transactions.map((tx) => {
        const income = tx.amountIn > 0;
        return (
          <div key={tx.id} className="flex items-center justify-between gap-3 py-2.5">
            <TransactionAvatar transaction={tx} size={32} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-dark dark:text-white">{tx.label || tx.description}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-dark-5 dark:text-dark-6">
                <span>{formatDay(tx.date)}</span>
                <span aria-hidden="true">·</span>
                <span className="size-2 rounded-full" style={{ backgroundColor: tx.category?.color || "#9ca3af" }} />
                <span className="truncate">{tx.category?.name || "Uncategorized"}</span>
              </p>
            </div>
            {renderAside ? (
              renderAside(tx)
            ) : (
              <span className={cn("shrink-0 text-sm font-semibold tabular-nums", income ? "text-green" : "text-red")}>
                {income ? `+${formatCurrency(tx.amountIn)}` : `-${formatCurrency(tx.amountOut)}`}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className={cn(segmentedTrack, "h-11")}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={segmentedItem(value === option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Recharts tooltip in the app's card style; follows light and dark mode. */
export function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string; payload?: { fill?: string } }>;
  label?: string | number;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-40 rounded-lg border border-stroke bg-white px-3 py-2 text-sm shadow-card dark:border-dark-3 dark:bg-dark-2">
      {label !== undefined ? <p className="mb-1 font-semibold text-dark dark:text-white">{label}</p> : null}
      {payload.map((item) => (
        <p key={item.name} className="flex items-center justify-between gap-4 text-dark-5 dark:text-dark-6">
          <span className="flex items-center gap-2">
            <span className="size-2.5 rounded-full" style={{ backgroundColor: item.color || item.payload?.fill }} />
            {item.name}
          </span>
          <span className="font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(Number(item.value || 0))}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * The one chart style (Recharts): thin solid horizontal grid lines, muted
 * axis text with no axis lines, and ChartTooltip. Spread these on the
 * Recharts parts: <CartesianGrid {...chartGrid} />.
 */
export const chartGrid = { stroke: "var(--chart-grid)", strokeWidth: 1, vertical: false } as const;
export const chartAxisTick = { fontSize: 12, fill: "var(--chart-muted)" };
export const chartXAxis = { tick: chartAxisTick, axisLine: false, tickLine: false } as const;
export const chartYAxis = {
  tick: chartAxisTick,
  axisLine: false,
  tickLine: false,
  width: 56,
  tickFormatter: (value: number) => (Math.abs(value) >= 1000 ? `${Math.round(value / 100) / 10}k` : String(value)),
} as const;
export const chartCursor = { fill: "var(--chart-grid)", opacity: 0.5 };

/** Wider bars when there are only a few of them. */
export const barSizeFor = (count: number) =>
  count <= 2 ? 120 : count <= 4 ? 88 : count <= 8 ? 56 : count <= 16 ? 36 : 24;

/** A transaction from the analytics API with what the transaction cards need. */
export type CardSource = CompactTransaction & {
  accountIdentifier?: string | null;
  accountId?: string | null;
  account?: { id: string; name: string; color: string; imageId?: string | null } | null;
  card?: { id: string; last4: string; nickname?: string | null; network?: string | null } | null;
  entrySource?: string | null;
  reviewStatus?: string | null;
  reviewReasons?: string[] | null;
  reconciled?: boolean | null;
  linkage?: TransactionCardTransaction["linkage"];
  originalAmountIn?: number | null;
  originalAmountOut?: number | null;
  /** A foreign purchase (not the stored amounts above): what was charged there. */
  originalCurrency?: string | null;
  originalAmount?: number | null;
  sgdAmountStatus?: string | null;
};

export type AccountInfo = { accountIdentifier: string; label?: string | null; color: string };

/** Card data with the stored amounts, as on the Transactions page. */
export const toCardTransaction = (tx: CardSource): TransactionCardTransaction => ({
  id: tx.id,
  date: isoDay(tx.date),
  description: tx.description,
  label: tx.label || undefined,
  amountIn: tx.originalAmountIn !== undefined ? tx.originalAmountIn : tx.amountIn || null,
  amountOut: tx.originalAmountOut !== undefined ? tx.originalAmountOut : tx.amountOut || null,
  balance: null,
  accountIdentifier: tx.accountIdentifier ?? null,
  accountId: tx.accountId ?? null,
  account: tx.account ? { id: tx.account.id, name: tx.account.name, color: tx.account.color } : null,
  card: tx.card
    ? {
        id: tx.card.id,
        last4: tx.card.last4,
        nickname: tx.card.nickname ?? null,
        network: (tx.card.network ?? null) as CardNetwork | null,
      }
    : null,
  entrySource: tx.entrySource ?? null,
  reviewStatus: tx.reviewStatus ?? null,
  reviewReasons: tx.reviewReasons ?? null,
  reconciled: tx.reconciled ?? null,
  imageId: tx.imageId ?? null,
  category: tx.category || undefined,
  linkage: tx.linkage ?? null,
  originalCurrency: tx.originalCurrency ?? null,
  originalAmount: tx.originalAmount ?? null,
  sgdAmountStatus: tx.sgdAmountStatus ?? null,
});

export const accountMaps = (accounts: AccountInfo[]) => ({
  colors: Object.fromEntries(accounts.map((account) => [account.accountIdentifier, account.color])) as Record<string, string>,
  names: accountDisplayMap(accounts) as Record<string, string>,
});

/** Donut of spending per category with the total in the middle. */
export function SpendingPie({
  rows,
  total,
}: {
  rows: Array<{ key: string; name: string; color?: string; value: number }>;
  total: number;
}) {
  const data = rows
    .filter((row) => row.value > 0)
    .map((row) => ({ name: row.name, value: row.value, fill: row.color || "#9ca3af" }));
  return (
    <div className="relative h-60 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="95%" paddingAngle={1} stroke="none" isAnimationActive={false}>
            {data.map((row) => (
              <Cell key={row.name} fill={row.fill} />
            ))}
          </Pie>
          <Tooltip content={<ChartTooltip />} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xs text-dark-5 dark:text-dark-6">Total</span>
        <span className="text-lg font-bold tabular-nums text-dark dark:text-white">{formatCurrency(total)}</span>
      </div>
    </div>
  );
}
