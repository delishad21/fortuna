"use client";
import { EXPORT, TABS, waitingForReview } from "@/lib/glossary";

import { useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, X } from "lucide-react";
import { getAnalyticsInsights, getAnalyticsReport } from "@/app/actions/analytics";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DatePicker } from "@/components/ui/DatePicker";
import { PageTabs } from "@/components/ui/PageTabs";
import { Select } from "@/components/ui/Select";
import {
  BarList,
  ChartTooltip,
  barSizeFor,
  Delta,
  EmptyText,
  MonthSwitcher,
  SectionCard,
  Segmented,
  StatCard,
  TransactionRows,
  formatCurrency,
  formatDay,
  formatMonth,
  isoDay,
  type CardSource,
} from "@/components/analytics/parts";
import { localToday } from "@/lib/workflow";
import { cn } from "@/lib/utils";
import type { ReimbursableSummary } from "@/lib/reimbursables";

type Transaction = CardSource & {
  merchant: string;
  merchantKey: string;
};

/** Set while the period is still running (it contains today). */
type RunningPeriod = {
  asOf: string;
  elapsedDays: number;
  totalDays: number;
} | null;

/** Entries still waiting for review: left out of every figure on the page. */
type Waiting = { count: number; amountOut: number; amountIn: number };

type BreakdownBy = "category" | "merchant" | "account" | "card";

type Totals = { totalIn: number; totalOut: number; net: number; transactionCount: number };

type BreakdownRow = {
  key: string;
  name: string;
  color?: string;
  totalIn: number;
  totalOut: number;
  metricValue: number;
  transactionCount: number;
  percentOfTotal: number;
};

type SeriesPoint = { key: string; label: string; totalIn: number; totalOut: number; net: number; transactionCount: number };

type ReportData = {
  /** Spent for people who pay it back, per person. */
  reimbursable?: ReimbursableSummary;
  selectedMonth: string;
  importedMonths: string[];
  currentMonth?: string | null;
  controls: {
    range: string;
    metric: string;
    groupBy: string;
    categoryId?: string | null;
    merchantKey?: string | null;
    accountId?: string | null;
    cardId?: string | null;
  };
  /** `from` and `to` are the period's calendar days. */
  period: { start: string; end: string; from?: string; to?: string };
  partial?: RunningPeriod;
  summary: Totals;
  waiting?: Waiting;
  previousPeriod?: { start: string; end: string; sameDays?: boolean; summary: Totals };
  chartSeries: SeriesPoint[];
  timeSeries?: SeriesPoint[];
  breakdown: BreakdownRow[];
  categoryBreakdown?: BreakdownRow[];
  merchantBreakdown?: BreakdownRow[];
  accountBreakdown?: BreakdownRow[];
  cardBreakdown?: BreakdownRow[];
  transactions: Transaction[];
  categories: Array<{ id: string; name: string; color: string }>;
  merchants: Array<{ key: string; name: string }>;
  accounts?: Array<{ id: string; name: string; color: string }>;
  cards?: Array<{ id: string; name: string; color: string }>;
};

type RecurringPayment = {
  key: string;
  name: string;
  monthsSeen: number;
  totalOut: number;
  averageAmount: number;
  frequency: string;
  stability: string;
  lastDate?: string | null;
};

type InsightsData = {
  selectedMonth: string | null;
  importedMonths: string[];
  currentMonth?: string | null;
  partial?: RunningPeriod;
  waiting?: Waiting;
  monthlySummary: Totals & {
    previousMonth: string | null;
    previousTotalOut: number | null;
    spendingDelta: number | null;
    threeMonthAverage: number | null;
    threeMonthDelta: number | null;
  };
  recurringMerchants: RecurringPayment[];
  merchantInsights: {
    topMerchants: Array<{ key: string; name: string; totalOut: number; transactionCount: number }>;
    newMerchants: Array<{ key: string; name: string; totalOut: number; transactionCount: number }>;
  };
  categoryChanges: Array<{ key: string; name: string; color?: string; totalOut: number; previousTotalOut: number; delta: number; percentDelta: number | null }>;
  anomalies: Transaction[];
  hasTransactions: boolean;
};

type Metric = "spending" | "income" | "inOut" | "net";
type Interval = "month" | "day";
type Preset = "month" | "last3" | "last12" | "ytd" | "custom";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const metricOptions: Array<{ value: Metric; label: string }> = [
  { value: "spending", label: "Show spending" },
  { value: "income", label: "Show income" },
  { value: "inOut", label: "Show income and spending" },
  { value: "net", label: "Show net flow" },
];

const presetOptions: Array<{ value: Preset; label: string }> = [
  { value: "month", label: "One month" },
  { value: "last3", label: "3 months" },
  { value: "last12", label: "12 months" },
  { value: "ytd", label: "Year to date" },
  { value: "custom", label: "Custom" },
];

/** "+$X waiting for review", linking to To review; nothing when no entries wait. */
function WaitingLine({ amount, count }: { amount: number; count: number }) {
  if (count === 0) return null;
  return (
    <Link href="/review" className="mt-0.5 block text-primary hover:underline">
      {waitingForReview(formatCurrency(amount))}
    </Link>
  );
}

export function AnalyticsClient({
  initialReport,
  initialInsights,
}: {
  initialReport: ReportData;
  initialInsights: InsightsData;
}) {
  const [activeTab, setActiveTab] = useState<"reports" | "insights">("reports");
  const [insights, setInsights] = useState(initialInsights);
  const [insightsLoading, setInsightsLoading] = useState(false);

  const loadInsights = async (month: string) => {
    setInsightsLoading(true);
    try {
      setInsights(await getAnalyticsInsights(month, localToday()));
    } finally {
      setInsightsLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageTabs
        tabs={[
          { key: "reports", label: TABS.analytics.reports },
          { key: "insights", label: TABS.analytics.month },
        ]}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === "reports" ? (
        <ReportsTab initialReport={initialReport} />
      ) : (
        <InsightsTab insights={insights} loading={insightsLoading} loadInsights={loadInsights} />
      )}
    </div>
  );
}

function ReportsTab({ initialReport }: { initialReport: ReportData }) {
  const [report, setReport] = useState(initialReport);
  const [loading, setLoading] = useState(false);
  const [custom, setCustom] = useState(false);
  const [breakdownBy, setBreakdownBy] = useState<BreakdownBy>("category");

  const metric = (report.controls.metric as Metric) || "spending";
  const interval: Interval = report.controls.groupBy === "day" ? "day" : "month";
  const preset: Preset = custom ? "custom" : ((report.controls.range as Preset) || "month");
  // The server's calendar days; the raw dates can shift a day across timezones.
  const dateFrom = report.period.from ?? isoDay(report.period.start);
  const dateTo = report.period.to ?? isoDay(report.period.end);

  type Next = Partial<{
    month: string;
    range: Preset;
    dateFrom: string;
    dateTo: string;
    metric: Metric;
    interval: Interval;
    categoryId: string;
    merchantKey: string;
    accountId: string;
    cardId: string;
  }>;

  const load = async (next: Next, useCustomDates = custom) => {
    setLoading(true);
    try {
      const nextInterval = next.interval ?? interval;
      setReport(
        await getAnalyticsReport({
          month: next.month || report.selectedMonth,
          range: next.range && next.range !== "custom" ? next.range : report.controls.range,
          // Presets let the server work out the dates from the month.
          dateFrom: useCustomDates ? next.dateFrom ?? dateFrom : undefined,
          dateTo: useCustomDates ? next.dateTo ?? dateTo : undefined,
          metric: next.metric ?? metric,
          groupBy: nextInterval,
          interval: nextInterval,
          categoryId: next.categoryId === undefined ? report.controls.categoryId || undefined : next.categoryId || undefined,
          merchantKey: next.merchantKey === undefined ? report.controls.merchantKey || undefined : next.merchantKey || undefined,
          accountId: next.accountId === undefined ? report.controls.accountId || undefined : next.accountId || undefined,
          cardId: next.cardId === undefined ? report.controls.cardId || undefined : next.cardId || undefined,
          today: localToday(),
        }),
      );
    } finally {
      setLoading(false);
    }
  };

  /** A custom range of two months or less reads best day by day. */
  const intervalFor = (from: string, to: string): Interval =>
    (Date.parse(to) - Date.parse(from)) / 86400000 <= 62 ? "day" : "month";

  const choosePreset = (value: Preset) => {
    if (value === "custom") {
      setCustom(true);
      return;
    }
    setCustom(false);
    // One month reads best day by day; longer ranges month by month.
    void load({ range: value, interval: value === "month" ? "day" : "month" }, false);
  };

  /** Clicking a month bar opens that month by day; a day bar opens that day. */
  const zoomTo = (key: string) => {
    if (loading) return;
    if (interval === "month") {
      setCustom(false);
      void load({ month: key, range: "month", interval: "day" }, false);
      return;
    }
    setCustom(true);
    void load({ dateFrom: key, dateTo: key, interval: "day" }, true);
  };

  const exportCsv = () => {
    const rows = report.transactions.map((tx) => [
      isoDay(tx.date),
      tx.label || "",
      tx.description,
      tx.category?.name || "Uncategorized",
      tx.merchant,
      tx.amountIn || "",
      tx.amountOut || "",
    ]);
    const csv = [["Date", "Label", "Description", "Category", "Merchant", "Amount In", "Amount Out"], ...rows]
      .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `fortuna-report-${dateFrom}-to-${dateTo}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const categoryName = report.categories.find((item) => item.id === report.controls.categoryId)?.name;
  const merchantName = report.merchants.find((item) => item.key === report.controls.merchantKey)?.name;
  const accountOptions = report.accounts ?? [];
  const cardOptions = report.cards ?? [];
  const filtered = categoryName || merchantName || report.controls.accountId || report.controls.cardId;
  const previous = report.previousPeriod?.summary;
  const hasPrevious = !!previous && previous.transactionCount > 0;
  // A running period is compared with the same days of the one before.
  const previousSuffix = report.previousPeriod?.sameDays
    ? preset === "month"
      ? "vs same days last month"
      : "vs same days of the previous period"
    : "vs previous period";
  const partial = report.partial;
  const savingsRate = report.summary.totalIn > 0 ? Math.round((report.summary.net / report.summary.totalIn) * 100) : null;
  const breakdownSource: Record<BreakdownBy, BreakdownRow[] | undefined> = {
    category: report.categoryBreakdown ?? report.breakdown,
    merchant: report.merchantBreakdown,
    account: report.accountBreakdown,
    card: report.cardBreakdown,
  };
  const breakdownRows = (breakdownSource[breakdownBy] ?? []).filter((row) => Math.abs(row.metricValue) > 0.004);
  const selectedBreakdownKey = {
    category: report.controls.categoryId,
    merchant: report.controls.merchantKey,
    account: report.controls.accountId,
    card: report.controls.cardId,
  }[breakdownBy];
  const selectBreakdown = (key: string) => {
    const next = key === selectedBreakdownKey ? "" : key;
    if (breakdownBy === "category") return load({ categoryId: next });
    if (breakdownBy === "merchant") return load({ merchantKey: next });
    if (breakdownBy === "account") return load({ accountId: next });
    return load({ cardId: next });
  };
  const series = report.timeSeries ?? report.chartSeries;
  const valueTone = metric === "income" ? "good" : metric === "net" ? "default" : "bad";
  const metricWord = metric === "income" ? "Income" : metric === "net" ? "Net flow" : "Spending";

  return (
    <div className={cn("flex flex-col gap-6", loading && "[&>*:not(:first-child)]:opacity-60")}>
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-40">
            <Select
              value={preset}
              options={presetOptions}
              onChange={(value) => choosePreset(value as Preset)}
              disabled={loading}
              buttonClassName="w-full min-w-0"
            />
          </div>
          {preset === "custom" ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-44"><DatePicker variant="field" value={dateFrom} onChange={(value) => void load({ dateFrom: value, interval: intervalFor(value, dateTo) }, true)} /></div>
              <span className="text-sm text-dark-5 dark:text-dark-6">to</span>
              <div className="w-44"><DatePicker variant="field" value={dateTo} onChange={(value) => void load({ dateTo: value, interval: intervalFor(dateFrom, value) }, true)} /></div>
            </div>
          ) : (
            <MonthSwitcher
              months={report.importedMonths}
              value={report.selectedMonth}
              onChange={(month) => void load({ month })}
              loading={loading}
              currentMonth={report.currentMonth}
            />
          )}
          <div className="w-60">
            <Select
              value={metric}
              options={metricOptions}
              onChange={(value) => void load({ metric: value as Metric })}
              disabled={loading}
              buttonClassName="w-full min-w-0"
            />
          </div>
          <span className="text-sm text-dark-5 dark:text-dark-6">
            {formatDay(dateFrom, "d MMM yyyy")} – {formatDay(dateTo, "d MMM yyyy")}
            {partial ? ` · day ${partial.elapsedDays} of ${partial.totalDays}` : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-52">
            <Select
              value={report.controls.categoryId || ""}
              options={[
                { value: "", label: "All categories" },
                ...report.categories.map((item) => ({ value: item.id, label: item.name, color: item.color || "#9ca3af" })),
              ]}
              onChange={(categoryId) => void load({ categoryId })}
              buttonClassName="w-full min-w-0"
            />
          </div>
          {accountOptions.length > 0 || report.controls.accountId ? (
            <div className="w-52">
              <Select
                value={report.controls.accountId || ""}
                options={[
                  { value: "", label: "All accounts" },
                  ...accountOptions.map((item) => ({
                    value: item.id,
                    label: item.name,
                    color: item.color || "#9ca3af",
                  })),
                ]}
                onChange={(accountId) => void load({ accountId, cardId: "" })}
                buttonClassName="w-full min-w-0"
              />
            </div>
          ) : null}
          {cardOptions.length > 0 || report.controls.cardId ? (
            <div className="w-48">
              <Select
                value={report.controls.cardId || ""}
                options={[
                  { value: "", label: "All cards" },
                  ...cardOptions.map((item) => ({ value: item.id, label: item.name, color: item.color || "#9ca3af" })),
                  { value: "none", label: "No card" },
                ]}
                onChange={(cardId) => void load({ cardId })}
                buttonClassName="w-full min-w-0"
              />
            </div>
          ) : null}
          {merchantName ? (
            <span className="inline-flex h-11 items-center gap-2 rounded-lg border border-stroke bg-white px-3 text-sm text-dark dark:border-dark-3 dark:bg-dark-2 dark:text-white">
              {merchantName}
              <button type="button" aria-label="Remove merchant filter" onClick={() => void load({ merchantKey: "" })} className="text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white">
                <X className="size-4" />
              </button>
            </span>
          ) : null}
          {filtered ? (
            <button
              type="button"
              onClick={() => void load({ categoryId: "", merchantKey: "", accountId: "", cardId: "" })}
              className="inline-flex items-center gap-1 text-sm font-medium text-primary"
            >
              <X className="size-4" /> Clear filters
            </button>
          ) : null}
          <div className="ml-auto">
            <Button variant="secondary" size="sm" onClick={exportCsv} leftIcon={<Download className="size-4" />}>{EXPORT.csv}</Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Income"
          value={formatCurrency(report.summary.totalIn)}
          tone="good"
          sub={hasPrevious ? <Delta value={report.summary.totalIn - previous.totalIn} previous={previous.totalIn} suffix={previousSuffix} invert /> : "No previous period to compare"}
        />
        <StatCard
          label="Spending"
          value={formatCurrency(report.summary.totalOut)}
          tone="bad"
          sub={
            <>
              <div>{hasPrevious ? <Delta value={report.summary.totalOut - previous.totalOut} previous={previous.totalOut} suffix={previousSuffix} /> : "No previous period to compare"}</div>
              <WaitingLine amount={report.waiting?.amountOut ?? 0} count={report.waiting?.count ?? 0} />
            </>
          }
        />
        <StatCard
          label="Net flow"
          value={formatCurrency(report.summary.net, { signed: true })}
          tone={report.summary.net >= 0 ? "good" : "bad"}
          sub={savingsRate === null ? "No income in this period" : `${savingsRate}% of income kept`}
        />
        <StatCard
          label="Transactions"
          value={String(report.summary.transactionCount)}
          sub={hasPrevious ? `${previous.transactionCount} in the previous period${report.previousPeriod?.sameDays ? " (same days)" : ""}` : undefined}
        />
      </div>

      {report.reimbursable && report.reimbursable.spentFor > 0 ? (
        <SectionCard
          title="Spent for others"
          action={
            <span className="text-xs text-dark-5 dark:text-dark-6">
              {report.reimbursable.countsAsOwn ? "Counted in your spending until repaid" : "Not in your spending"}
            </span>
          }
        >
          {formatCurrency(report.reimbursable.spentFor)} · repaid {formatCurrency(report.reimbursable.repaid)} · outstanding {formatCurrency(report.reimbursable.outstanding)}
        </SectionCard>
      ) : null}

      <SectionCard
        title={`${metric === "inOut" ? "Income and spending" : metricWord} ${interval === "day" ? "by day" : "by month"}`}
        action={
          <span className="text-xs text-dark-5 dark:text-dark-6">
            {interval === "month" ? "Click a month to see it day by day" : dateFrom === dateTo ? "" : "Click a day to see just that day"}
          </span>
        }
      >
        <div className="h-[320px]">
          <SeriesChart data={series} metric={metric} interval={interval} onSelect={zoomTo} />
        </div>
      </SectionCard>

      <div>
        <SectionCard
          title={`${metric === "inOut" ? "Spending" : metricWord} by ${breakdownBy}`}
          action={
            <Segmented
              options={[
                { value: "category", label: "Category" },
                { value: "merchant", label: "Merchant" },
                { value: "account", label: "Account" },
                { value: "card", label: "Card" },
              ]}
              value={breakdownBy}
              onChange={setBreakdownBy}
            />
          }
        >
          {breakdownRows.length === 0 ? (
            <EmptyText>Nothing to break down in this period.</EmptyText>
          ) : (
            <>
              <p className="mb-2 text-xs text-dark-5 dark:text-dark-6">Click a row to filter the report to it.</p>
              <BarList
                limit={12}
                valueTone={valueTone}
                selectedKey={selectedBreakdownKey}
                onSelect={(key) => void selectBreakdown(key)}
                rows={breakdownRows.map((row) => ({
                  key: row.key,
                  name: row.name,
                  color: row.color || (breakdownBy === "merchant" ? "#5750F1" : undefined),
                  value: row.metricValue,
                  helper: plural(row.transactionCount, "transaction"),
                }))}
              />
            </>
          )}
        </SectionCard>

      </div>
    </div>
  );
}

function SeriesChart({
  data,
  metric,
  interval,
  onSelect,
}: {
  data: SeriesPoint[];
  metric: Metric;
  interval: Interval;
  onSelect?: (key: string) => void;
}) {
  if (data.length === 0 || data.every((item) => !item.totalIn && !item.totalOut)) {
    return <div className="flex h-full items-center justify-center text-sm text-dark-5 dark:text-dark-6">No transactions in this period.</div>;
  }
  const rows = data.map((item) => ({
    ...item,
    label: interval === "day" ? formatDay(item.key) : formatMonth(item.key, "MMM yy"),
  }));
  const barSize = barSizeFor(rows.length * (metric === "inOut" ? 2 : 1));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={rows}
        barGap={3}
        barCategoryGap={interval === "day" ? "12%" : "28%"}
        onClick={(state) => {
          const key = (state?.activePayload?.[0]?.payload as SeriesPoint | undefined)?.key;
          if (key && onSelect) onSelect(key);
        }}
        style={onSelect ? { cursor: "pointer" } : undefined}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 12, fill: "var(--chart-muted)" }} axisLine={false} tickLine={false} minTickGap={16} />
        <YAxis tick={{ fontSize: 12, fill: "var(--chart-muted)" }} axisLine={false} tickLine={false} width={56} tickFormatter={(value: number) => (Math.abs(value) >= 1000 ? `${Math.round(value / 100) / 10}k` : String(value))} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--chart-grid)", opacity: 0.4 }} />
        {(metric === "income" || metric === "inOut") && <Bar dataKey="totalIn" name="Income" fill="#22AD5C" radius={[4, 4, 0, 0]} maxBarSize={barSize} />}
        {(metric === "spending" || metric === "inOut") && <Bar dataKey="totalOut" name="Spending" fill="#F23030" radius={[4, 4, 0, 0]} maxBarSize={barSize} />}
        {metric === "net" && (
          <Bar dataKey="net" name="Net flow" radius={[4, 4, 0, 0]} maxBarSize={barSize}>
            {rows.map((item) => (
              <Cell key={item.key} fill={item.net >= 0 ? "#22AD5C" : "#F23030"} />
            ))}
          </Bar>
        )}
      </BarChart>
    </ResponsiveContainer>
  );
}

function RecurringList({ items }: { items: RecurringPayment[] }) {
  if (items.length === 0) return <EmptyText>Merchants charged in two or more months show up here.</EmptyText>;
  return (
    <div className="divide-y divide-stroke dark:divide-stroke-dark">
      {items.map((item) => (
        <div key={item.key} className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-dark dark:text-white">{item.name}</p>
            <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">
              {plural(item.monthsSeen, "month")} · {item.stability === "fixed" ? "fixed amount" : "varies"}
              {item.lastDate ? ` · last ${formatDay(item.lastDate)}` : ""}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-sm font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(item.averageAmount)}</p>
            <p className="text-xs text-dark-5 dark:text-dark-6">{formatCurrency(item.totalOut)} total</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function InsightsTab({
  insights,
  loading,
  loadInsights,
}: {
  insights: InsightsData;
  loading: boolean;
  loadInsights: (month: string) => void;
}) {
  if (!insights.hasTransactions) {
    return <Card><EmptyText>Import statements to see monthly insights.</EmptyText></Card>;
  }
  const summary = insights.monthlySummary;
  const previousLabel = summary.previousMonth ? formatMonth(summary.previousMonth, "MMM") : null;
  const changes = insights.categoryChanges.filter((item) => Math.abs(item.delta) > 0.004);

  return (
    <div className={cn("flex flex-col gap-6 transition-opacity", loading && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-dark dark:text-white">
          {formatMonth(insights.selectedMonth, "MMMM yyyy")}
          {insights.partial ? <span className="ml-2 text-base font-medium text-dark-5 dark:text-dark-6">so far</span> : null}
        </h2>
        <MonthSwitcher
          months={insights.importedMonths}
          value={insights.selectedMonth}
          onChange={loadInsights}
          loading={loading}
          currentMonth={insights.currentMonth}
        />
      </div>
      {insights.partial ? (
        <p className="-mt-3 text-sm text-dark-5 dark:text-dark-6">
          So far: day {insights.partial.elapsedDays} of {insights.partial.totalDays}
          {previousLabel ? ` · compared with the same days of ${previousLabel} and earlier months` : ""}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Spending"
          value={formatCurrency(summary.totalOut)}
          tone="bad"
          sub={
            <>
              <div>{summary.spendingDelta !== null && previousLabel ? <Delta value={summary.spendingDelta} previous={summary.previousTotalOut} suffix={`vs ${previousLabel}`} /> : "No earlier month to compare"}</div>
              <WaitingLine amount={insights.waiting?.amountOut ?? 0} count={insights.waiting?.count ?? 0} />
            </>
          }
        />
        <StatCard
          label="3-month average"
          value={summary.threeMonthAverage !== null ? formatCurrency(summary.threeMonthAverage) : "—"}
          sub={summary.threeMonthDelta !== null ? <Delta value={summary.threeMonthDelta} previous={summary.threeMonthAverage} suffix="this month vs average" /> : "Needs earlier months"}
        />
        <StatCard label="Income" value={formatCurrency(summary.totalIn)} tone="good" />
        <StatCard label="Transactions" value={String(summary.transactionCount)} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <SectionCard title={previousLabel ? `What changed since ${previousLabel}` : "What changed"}>
          {changes.length === 0 ? (
            <EmptyText>{previousLabel ? "Category spending is the same as last month." : "Needs an earlier month to compare."}</EmptyText>
          ) : (
            <div className="divide-y divide-stroke dark:divide-stroke-dark">
              {changes.map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color || "#9ca3af" }} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-dark dark:text-white">{item.name}</p>
                      <p className="text-xs tabular-nums text-dark-5 dark:text-dark-6">
                        {formatCurrency(item.previousTotalOut)} → {formatCurrency(item.totalOut)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-sm">
                    {item.previousTotalOut ? <Delta value={item.delta} previous={item.previousTotalOut} /> : <span className="font-medium text-red">New</span>}
                  </span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Top merchants">
          {insights.merchantInsights.topMerchants.length === 0 ? (
            <EmptyText>No spending this month.</EmptyText>
          ) : (
            <BarList
              valueTone="bad"
              rows={insights.merchantInsights.topMerchants
                .filter((item) => item.totalOut > 0)
                .map((item) => ({ key: item.key, name: item.name, color: "#5750F1", value: item.totalOut, helper: plural(item.transactionCount, "transaction") }))}
            />
          )}
        </SectionCard>

        <SectionCard title="First time this month">
          {insights.merchantInsights.newMerchants.length === 0 ? (
            <EmptyText>No new merchants compared with last month.</EmptyText>
          ) : (
            <div className="divide-y divide-stroke dark:divide-stroke-dark">
              {insights.merchantInsights.newMerchants.map((item) => (
                <div key={item.key} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-dark dark:text-white">{item.name}</p>
                    <p className="text-xs text-dark-5 dark:text-dark-6">{plural(item.transactionCount, "transaction")}</p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-red">{item.totalOut ? `-${formatCurrency(item.totalOut)}` : "—"}</span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Unusually large">
          {insights.anomalies.length === 0 ? (
            <EmptyText>Nothing over 3× the month&apos;s average transaction.</EmptyText>
          ) : (
            <TransactionRows transactions={insights.anomalies} />
          )}
        </SectionCard>
      </div>

      <SectionCard title="Recurring payments">
        <RecurringList items={insights.recurringMerchants} />
      </SectionCard>
    </div>
  );
}
