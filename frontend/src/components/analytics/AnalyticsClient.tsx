"use client";
import { EXPORT, TABS, waitingForReview } from "@/lib/glossary";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Download, X } from "lucide-react";
import { transactionsHref, type TxFilters } from "@/lib/transactionFilters";
import { getAnalyticsInsights, getAnalyticsReport } from "@/app/actions/analytics";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TransactionAvatar } from "@/components/ui/CategoryIcon";
import { DatePicker } from "@/components/ui/DatePicker";
import { PageTabs } from "@/components/ui/PageTabs";
import { Select } from "@/components/ui/Select";
import { AccountAvatar } from "@/components/settings/accounts/AccountAvatar";
import {
  DeltaBadge,
  EmptyText,
  MonthSwitcher,
  SectionCard,
  formatCurrency,
  formatDay,
  formatMonth,
  isoDay,
  type CardSource,
} from "@/components/analytics/parts";
import {
  CategoryDonut,
  FlowBars,
  OTHER_COLOR,
  PaceChart,
  QuietChange,
  RankedList,
  SideStat,
  SmallSegmented,
  type DonutRow,
  type RankedRow,
} from "@/components/analytics/ReportParts";
import { CategoryChanges, PaceBars } from "@/components/analytics/InsightsParts";
import { BigSpendingsList, type BigSpending } from "@/components/analytics/BigSpendings";
import { todayIn } from "@/lib/timezone";
import { useTimeZone, useToday } from "@/components/providers/TimeZoneProvider";
import {
  OTHER_KEY,
  REIMBURSEMENT_LEFTOVER_KEY,
  comparisonWords,
  otherName,
  splitTop,
} from "../../../shared/analyticsReport";
import {
  averageName,
  changeRows,
  insightsTitle,
  paceBars,
  shortMonth,
  versus,
  bigSpendings,
  type CategoryChange,
  type PaceSummary,
} from "../../../shared/monthInsights";
import { UNCATEGORIZED_COLOR } from "@/lib/tint";
import { cn } from "@/lib/utils";
import type { ReimbursableSummary } from "@/lib/reimbursables";

type Transaction = CardSource & {
  merchant: string;
  merchantKey: string;
  card?: (NonNullable<CardSource["card"]> & { imageId?: string | null }) | null;
};

/** Set while the period is still running (it contains today). */
type RunningPeriod = {
  asOf: string;
  elapsedDays: number;
  totalDays: number;
} | null;

/** Entries still waiting for review: left out of every figure on the page. */
type Waiting = { count: number; amountOut: number; amountIn: number };

/** What the ranked list beside the categories is by. */
type RankBy = "merchant" | "account" | "card";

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
  /** The day the report was made for (the user's today). */
  today?: string;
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
  /** `series` runs the whole previous period, by the same step as timeSeries. */
  previousPeriod?: { start: string; end: string; sameDays?: boolean; summary: Totals; series?: SeriesPoint[] };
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

type InsightsData = {
  selectedMonth: string | null;
  importedMonths: string[];
  currentMonth?: string | null;
  partial?: RunningPeriod;
  waiting?: Waiting;
  monthlySummary: Totals & PaceSummary;
  categoryChanges: CategoryChange[];
  /** The month's largest entries, as the Transactions list has them (older servers: missing). */
  bigSpendings?: BigSpending[];
  hasTransactions: boolean;
};

type Metric = "spending" | "income" | "inOut" | "net";
type Interval = "month" | "day";
type Preset = "month" | "last3" | "last12" | "ytd" | "custom";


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
  const zone = useTimeZone();
  const [activeTab, setActiveTab] = useState<"reports" | "insights">("reports");
  const [insights, setInsights] = useState(initialInsights);
  const [insightsLoading, setInsightsLoading] = useState(false);

  const loadInsights = async (month: string) => {
    setInsightsLoading(true);
    try {
      setInsights(await getAnalyticsInsights(month, todayIn(zone)));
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
  const zone = useTimeZone();
  const [report, setReport] = useState(initialReport);
  /** With a category filter: the same report without it, so the donut keeps every category. */
  const [context, setContext] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [custom, setCustom] = useState(false);
  const [rankBy, setRankBy] = useState<RankBy>("merchant");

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
      const params = {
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
        today: todayIn(zone),
      };
      const [nextReport, nextContext] = await Promise.all([
        getAnalyticsReport(params),
        params.categoryId ? getAnalyticsReport({ ...params, categoryId: undefined }) : Promise.resolve(null),
      ]);
      setReport(nextReport);
      setContext(nextContext);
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

  const merchantName = report.merchants.find((item) => item.key === report.controls.merchantKey)?.name;
  const accountOptions = report.accounts ?? [];
  const cardOptions = report.cards ?? [];
  const filtered =
    report.controls.categoryId || report.controls.merchantKey || report.controls.accountId || report.controls.cardId;
  // The report's own today, so the server and browser renders agree.
  const today = report.today ?? todayIn(zone);
  const partial = report.partial;
  const previous = report.previousPeriod?.summary;
  const hasPrevious = !!previous && previous.transactionCount > 0;
  const oneMonth = preset === "month";
  const {
    suffix: previousSuffix,
    none: noneBefore,
    short: shortSuffix,
  } = comparisonWords({ sameDays: report.previousPeriod?.sameDays, oneMonth });

  /** Income for "Show income", net flow for "Show net flow", else spending. */
  const focus: "spending" | "income" | "net" = metric === "income" ? "income" : metric === "net" ? "net" : "spending";
  const flowOf = (point: { totalIn: number; totalOut: number }) => (focus === "income" ? point.totalIn : point.totalOut);
  const heroValue = (totals: Totals) =>
    focus === "income" ? totals.totalIn : focus === "net" ? totals.net : totals.totalOut;
  const heroLabel = focus === "income" ? "Income" : focus === "net" ? "Net flow" : "Spending";
  const current = heroValue(report.summary);
  const before = previous ? heroValue(previous) : 0;
  // Nothing in yet is not a fall: no income by mid-month says nothing.
  const showHeroDelta = hasPrevious && !(partial && current === 0 && focus !== "spending") && (focus === "net" || before > 0);
  const waitingAmount = focus === "income" ? report.waiting?.amountIn ?? 0 : report.waiting?.amountOut ?? 0;

  // Days (or months) after today are still to come: left off the bars.
  const upTo = interval === "day" ? today : today.slice(0, 7);
  const series = report.timeSeries ?? report.chartSeries;
  const pastSeries = series.filter((point) => point.key <= upTo);
  const previousSeries = report.previousPeriod?.series ?? [];
  const showPace = series.length > 1 && previousSeries.length > 1;
  const currentName = oneMonth ? formatMonth(report.selectedMonth, "MMMM") : "This period";
  const previousName = oneMonth && previousSeries[0] ? formatMonth(previousSeries[0].key.slice(0, 7), "MMMM") : "Previous period";

  // Category icons from the entries, as the breakdown has none.
  const icons = new Map<string, string | null | undefined>();
  for (const tx of [...report.transactions, ...(context?.transactions ?? [])]) {
    if (tx.category && !icons.has(tx.category.id)) icons.set(tx.category.id, tx.category.icon);
  }
  const selectedCategory = report.controls.categoryId;
  const categoryRows = ((context ?? report).categoryBreakdown ?? (context ?? report).breakdown)
    // A reimbursement's unlinked rest is not in the income total: kept off the donut so it adds up.
    .filter((row) => row.key !== REIMBURSEMENT_LEFTOVER_KEY)
    .map((row) => ({ ...row, value: flowOf(row) }))
    .filter((row) => row.value > 0.004)
    .sort((a, b) => b.value - a.value);
  // Up to seven slices: the top six and "Other" when there are more.
  const { shown: donutHead, rest } = splitTop(categoryRows, selectedCategory);
  const donutRows: DonutRow[] = [
    ...donutHead.map((row) => ({
      key: row.key,
      name: row.name,
      color: row.color || UNCATEGORIZED_COLOR,
      icon: icons.get(row.key),
      value: row.value,
      transactionCount: row.transactionCount,
    })),
    ...(rest.length
      ? [{
          key: OTHER_KEY,
          name: otherName(rest),
          color: OTHER_COLOR,
          value: rest.reduce((sum, row) => sum + row.value, 0),
          transactionCount: rest.reduce((sum, row) => sum + row.transactionCount, 0),
          other: true,
        }]
      : []),
  ];

  // Logos and account images from the entries.
  const merchantLook = new Map<string, { imageId?: string | null; category?: Transaction["category"] }>();
  const accountLook = new Map<string, { color: string; imageId?: string | null }>();
  const cardLook = new Map<string, { color: string; imageId?: string | null }>();
  for (const tx of report.transactions) {
    const seen = merchantLook.get(tx.merchantKey);
    if (!seen || (!seen.imageId && tx.imageId)) merchantLook.set(tx.merchantKey, { imageId: tx.imageId, category: seen?.category ?? tx.category });
    if (tx.account && !accountLook.has(tx.account.id)) accountLook.set(tx.account.id, tx.account);
    if (tx.card && !cardLook.has(tx.card.id)) {
      cardLook.set(tx.card.id, { color: tx.account?.color ?? UNCATEGORIZED_COLOR, imageId: tx.card.imageId ?? tx.account?.imageId });
    }
  }
  const imageUrl = (imageId?: string | null) => (imageId ? `/api/images/${imageId}` : null);
  const rankSource = { merchant: report.merchantBreakdown, account: report.accountBreakdown, card: report.cardBreakdown }[rankBy] ?? [];
  const rankedRows: RankedRow[] = rankSource
    .map((row) => ({ ...row, value: flowOf(row) }))
    .filter((row) => row.value > 0.004)
    .sort((a, b) => b.value - a.value)
    .map((row) => {
      const avatar =
        rankBy === "merchant" ? (
          <TransactionAvatar transaction={merchantLook.get(row.key) ?? {}} size={32} />
        ) : (
          <AccountAvatar
            account={{
              color: (rankBy === "account" ? accountLook : cardLook).get(row.key)?.color ?? row.color ?? UNCATEGORIZED_COLOR,
              imageUrl: imageUrl((rankBy === "account" ? accountLook : cardLook).get(row.key)?.imageId),
            }}
            size={32}
          />
        );
      return { key: row.key, name: row.name, value: row.value, transactionCount: row.transactionCount, avatar };
    });
  const selectedRanked = { merchant: report.controls.merchantKey, account: report.controls.accountId, card: report.controls.cardId }[rankBy];
  const selectRanked = (key: string) => {
    const next = key === selectedRanked ? "" : key;
    if (rankBy === "merchant") return load({ merchantKey: next });
    if (rankBy === "account") return load({ accountId: next, cardId: "" });
    return load({ cardId: next });
  };

  // The report's entries on the Transactions page: the same period and
  // filters, and the type the report counts (spending or income).
  const reportFilters: Partial<TxFilters> = {
    ...(oneMonth ? { month: report.selectedMonth } : { from: dateFrom, to: dateTo }),
    type: focus === "income" ? "income" : focus === "spending" ? "expense" : "",
    account: report.controls.accountId || "",
    card: report.controls.cardId || "",
    q: merchantName || "",
  };
  const categoryKey = selectedCategory && !selectedCategory.startsWith("__") ? selectedCategory : "";
  const viewHref = (patch: Partial<TxFilters> = {}) =>
    transactionsHref({ ...reportFilters, categories: categoryKey ? [categoryKey] : [], ...patch });
  const rankedHref = (key: string) =>
    rankBy === "merchant"
      ? viewHref({ q: rankSource.find((row) => row.key === key)?.name ?? "" })
      : rankBy === "account"
        ? viewHref({ account: key, card: "" })
        : viewHref({ card: key });

  const flowWord = focus === "income" ? "Income" : "Spending";
  const barsMode = metric === "inOut" ? "inOut" : focus;
  const barsTitle = `${metric === "inOut" ? "Income and spending" : heroLabel} by ${interval}`;
  const average = pastSeries.length ? pastSeries.reduce((sum, point) => sum + flowOf(point), 0) / pastSeries.length : 0;

  const reimbursable = report.reimbursable;
  const summary = report.summary;
  const savingsRate = summary.totalIn > 0 ? Math.round((summary.net / summary.totalIn) * 100) : null;
  const sideStats = [
    focus !== "income" ? (
      <SideStat
        key="income"
        label="Income"
        value={formatCurrency(summary.totalIn)}
        sub={
          summary.totalIn === 0
            ? partial ? "None yet" : "None in this period"
            : hasPrevious && <QuietChange value={summary.totalIn - previous.totalIn} previous={previous.totalIn} suffix={shortSuffix} />
        }
      />
    ) : null,
    focus !== "spending" ? (
      <SideStat
        key="spending"
        label="Spending"
        value={formatCurrency(summary.totalOut)}
        sub={hasPrevious && <QuietChange value={summary.totalOut - previous.totalOut} previous={previous.totalOut} suffix={shortSuffix} />}
      />
    ) : null,
    focus !== "net" ? (
      <SideStat
        key="net"
        label="Net flow"
        value={savingsRate === null ? "—" : formatCurrency(summary.net, { signed: true })}
        sub={
          savingsRate === null
            ? partial ? "No income yet" : "No income in this period"
            : savingsRate >= 0 ? `${savingsRate}% of income kept` : "More out than in"
        }
      />
    ) : null,
    reimbursable && reimbursable.spentFor > 0 ? (
      <SideStat
        key="others"
        label="Spent for others"
        value={formatCurrency(reimbursable.spentFor)}
        sub={
          <>
            <div>{reimbursable.outstanding > 0 ? `${formatCurrency(reimbursable.outstanding)} outstanding` : "All repaid"}</div>
            <div>{reimbursable.countsAsOwn ? "Counted in your spending" : "Not in your spending"}</div>
          </>
        }
      />
    ) : null,
  ].filter(Boolean);

  return (
    <div className={cn("flex flex-col gap-6", loading && "[&>*:not(:first-child)]:opacity-60")}>
      <Card className="flex flex-wrap items-center gap-3 p-3 sm:gap-x-1.5 sm:gap-y-2">
        <div className="w-full sm:w-[8.5rem]">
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
            <div className="w-40"><DatePicker variant="field" value={dateFrom} onChange={(value) => void load({ dateFrom: value, interval: intervalFor(value, dateTo) }, true)} /></div>
            <span className="text-sm text-dark-5 dark:text-dark-6">to</span>
            <div className="w-40"><DatePicker variant="field" value={dateTo} onChange={(value) => void load({ dateTo: value, interval: intervalFor(dateFrom, value) }, true)} /></div>
          </div>
        ) : (
          <MonthSwitcher
            months={report.importedMonths}
            value={report.selectedMonth}
            onChange={(month) => void load({ month })}
            loading={loading}
            currentMonth={report.currentMonth}
            compact
          />
        )}
        <div className="w-[calc(50%-6px)] sm:w-40">
          <Select
            value={metric}
            options={metricOptions}
            onChange={(value) => void load({ metric: value as Metric })}
            disabled={loading}
            buttonClassName="w-full min-w-0"
          />
        </div>
        <div className="w-[calc(50%-6px)] sm:w-[9.25rem]">
          <Select
            value={report.controls.categoryId || ""}
            options={[
              { value: "", label: "All categories" },
              ...report.categories.map((item) => ({ value: item.id, label: item.name, color: item.color || UNCATEGORIZED_COLOR })),
            ]}
            onChange={(categoryId) => void load({ categoryId })}
            buttonClassName="w-full min-w-0"
          />
        </div>
        {accountOptions.length > 0 || report.controls.accountId ? (
          <div className="w-[calc(50%-6px)] sm:w-36">
            <Select
              value={report.controls.accountId || ""}
              options={[
                { value: "", label: "All accounts" },
                ...accountOptions.map((item) => ({ value: item.id, label: item.name, color: item.color || UNCATEGORIZED_COLOR })),
              ]}
              onChange={(accountId) => void load({ accountId, cardId: "" })}
              buttonClassName="w-full min-w-0"
            />
          </div>
        ) : null}
        {cardOptions.length > 0 || report.controls.cardId ? (
          <div className="w-[calc(50%-6px)] sm:w-[7.5rem]">
            <Select
              value={report.controls.cardId || ""}
              options={[
                { value: "", label: "All cards" },
                ...cardOptions.map((item) => ({ value: item.id, label: item.name, color: item.color || UNCATEGORIZED_COLOR })),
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
      </Card>

      <Card className="grid p-0 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-w-0 p-4 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="label-caps text-dark-5 dark:text-dark-6">{heroLabel}</p>
            <p className="text-xs text-dark-5 dark:text-dark-6">
              {formatDay(dateFrom, "d MMM yyyy")} – {formatDay(dateTo, "d MMM yyyy")}
              {partial ? ` · day ${partial.elapsedDays} of ${partial.totalDays}` : ""}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="figure text-figure-xl text-dark dark:text-white">
              {formatCurrency(current, { signed: focus === "net" })}
            </p>
            {showHeroDelta ? (
              <DeltaBadge
                value={current - before}
                previous={focus === "net" ? null : before}
                suffix={previousSuffix}
                invert={focus !== "spending"}
              />
            ) : !hasPrevious ? (
              <span className="text-sm text-dark-5 dark:text-dark-6">No previous period to compare</span>
            ) : before === 0 && current > 0 ? (
              <span className="text-sm text-dark-5 dark:text-dark-6">{noneBefore}</span>
            ) : null}
          </div>
          <WaitingLine amount={waitingAmount} count={report.waiting?.count ?? 0} />
          {showPace ? (
            <div className="mt-5">
              <PaceChart
                current={series}
                previous={previousSeries}
                value={focus === "net" ? (point) => point.net : flowOf}
                upTo={upTo}
                currentName={currentName}
                previousName={previousName}
              />
            </div>
          ) : null}
        </div>
        {sideStats.length ? (
          <div className="grid grid-cols-2 gap-4 border-t border-stroke p-4 sm:grid-cols-3 sm:p-6 xl:grid-cols-1 xl:content-start xl:gap-6 xl:border-l xl:border-t-0 dark:border-stroke-dark">
            {sideStats}
          </div>
        ) : null}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <SectionCard
          title={`${flowWord} by category`}
          action={<ViewTransactionsLink href={viewHref()} label={categoryKey ? `View ${donutRows.find((row) => row.key === categoryKey)?.name ?? "category"} transactions` : "View transactions"} />}
        >
          {donutRows.length === 0 ? (
            <EmptyText>No {flowWord.toLowerCase()} in this period.</EmptyText>
          ) : (
            <CategoryDonut
              rows={donutRows}
              selectedKey={selectedCategory}
              onSelect={(key) => void load({ categoryId: key === selectedCategory ? "" : key })}
            />
          )}
        </SectionCard>
        <Card className="flex flex-col">
          <div className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col">
              <h3 className="text-lg font-semibold text-dark dark:text-white">
                {rankBy === "merchant" ? "Top merchants" : rankBy === "account" ? "Top accounts" : "Top cards"}
              </h3>
              {selectedRanked ? (
                <ViewTransactionsLink href={rankedHref(selectedRanked)} label="View transactions" className="mt-0.5" />
              ) : null}
            </div>
            <SmallSegmented
              options={[
                { value: "merchant", label: "Merchant" },
                { value: "account", label: "Account" },
                { value: "card", label: "Card" },
              ]}
              value={rankBy}
              onChange={setRankBy}
            />
          </div>
          {rankedRows.length === 0 ? (
            <EmptyText>No {flowWord.toLowerCase()} in this period.</EmptyText>
          ) : (
            <RankedList key={rankBy} rows={rankedRows} selectedKey={selectedRanked} onSelect={(key) => void selectRanked(key)} />
          )}
        </Card>
      </div>

      <SectionCard
        title={barsTitle}
        action={
          (barsMode === "spending" || barsMode === "income") && average > 0 && pastSeries.length > 1 ? (
            <span className="text-xs text-dark-5 dark:text-dark-6">
              Average {formatCurrency(average)} a {interval}
            </span>
          ) : null
        }
      >
        {pastSeries.some((point) => (barsMode === "income" ? point.totalIn : barsMode === "spending" ? point.totalOut : point.totalIn || point.totalOut)) ? (
          <div className="h-[260px]">
            <FlowBars data={pastSeries} mode={barsMode} onSelect={dateFrom === dateTo ? undefined : zoomTo} />
          </div>
        ) : (
          <EmptyText>No {metric === "inOut" ? "income or spending" : heroLabel.toLowerCase()} in this period.</EmptyText>
        )}
      </SectionCard>
    </div>
  );
}

/** "View transactions →": the report's entries on the Transactions page. */
function ViewTransactionsLink({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn("inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-primary hover:underline", className)}
    >
      {label} <ArrowRight className="size-3.5" />
    </Link>
  );
}

function InsightsTab({
  insights,
  loading,
  loadInsights,
}: {
  insights: InsightsData;
  loading: boolean;
  loadInsights: (month: string) => Promise<void> | void;
}) {
  if (!insights.hasTransactions || !insights.selectedMonth) {
    return <Card><EmptyText>Import statements to see monthly insights.</EmptyText></Card>;
  }
  const month = insights.selectedMonth;
  const partial = insights.partial;
  const summary = insights.monthlySummary;
  const { title, detail } = insightsTitle(month, partial);
  const previousName = summary.previousMonth ? shortMonth(summary.previousMonth) : null;
  const averageMonths = summary.threeMonthMonths ?? [];
  // One earlier month makes the average last month again: shown once.
  const showAverage = summary.threeMonthAverage !== null && summary.threeMonthDelta !== null && averageMonths.length > 1;
  const averageWords = averageName(averageMonths);
  const bars = paceBars(month, summary);
  const changes = changeRows(insights.categoryChanges);
  const big = bigSpendings(insights.bigSpendings);
  const savingsRate = summary.totalIn > 0 ? Math.round((summary.net / summary.totalIn) * 100) : null;
  const sameDays = partial ? `1–${partial.elapsedDays}` : null;

  return (
    <div className={cn("flex flex-col gap-6 transition-opacity", loading && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-dark dark:text-white">
          {title}
          {detail ? <span className="font-medium text-dark-5 dark:text-dark-6"> · {detail}</span> : null}
        </h2>
        <MonthSwitcher
          months={insights.importedMonths}
          value={month}
          onChange={loadInsights}
          loading={loading}
          currentMonth={insights.currentMonth}
          compact
        />
      </div>

      <Card className="grid p-0 xl:grid-cols-[minmax(0,1fr)_280px]">
        <div className="grid min-w-0 gap-6 p-4 sm:p-6 lg:grid-cols-2 lg:gap-10 2xl:grid-cols-[minmax(0,1fr)_minmax(0,40rem)]">
          <div className="min-w-0">
            <p className="label-caps text-dark-5 dark:text-dark-6">{partial ? "Spent so far" : "Spending"}</p>
            <p className="figure mt-2 text-figure-xl text-dark dark:text-white">{formatCurrency(summary.totalOut)}</p>
            <div className="mt-3 flex flex-col items-start gap-2">
              {summary.spendingDelta !== null && previousName ? (
                summary.previousTotalOut ? (
                  <DeltaBadge value={summary.spendingDelta} previous={summary.previousTotalOut} suffix={versus(previousName, partial)} />
                ) : (
                  <span className="text-sm text-dark-5 dark:text-dark-6">None in {partial ? `the same days of ${previousName}` : previousName}</span>
                )
              ) : (
                <span className="text-sm text-dark-5 dark:text-dark-6">No earlier month to compare</span>
              )}
              {showAverage ? (
                <DeltaBadge
                  value={summary.threeMonthDelta!}
                  previous={summary.threeMonthAverage}
                  suffix={partial ? `vs ${averageWords}, same days` : `vs ${averageWords}`}
                />
              ) : null}
            </div>
            <WaitingLine amount={insights.waiting?.amountOut ?? 0} count={insights.waiting?.count ?? 0} />
          </div>
          {bars.length > 1 ? (
            <div className="min-w-0 lg:pt-1">
              <p className="mb-3 text-xs text-dark-5 dark:text-dark-6">
                {partial ? `Days ${sameDays} of each month` : "Whole months"}
              </p>
              <PaceBars bars={bars} />
            </div>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-4 border-t border-stroke p-4 sm:p-6 xl:grid-cols-1 xl:content-start xl:gap-6 xl:border-l xl:border-t-0 dark:border-stroke-dark">
          <SideStat label="Income" value={formatCurrency(summary.totalIn)} sub={summary.totalIn === 0 ? (partial ? "None yet" : "None this month") : null} />
          <SideStat
            label="Net flow"
            value={savingsRate === null ? "—" : formatCurrency(summary.net, { signed: true })}
            sub={
              savingsRate === null
                ? partial ? "No income yet" : "No income this month"
                : savingsRate >= 0 ? `${savingsRate}% of income kept` : "More out than in"
            }
          />
        </div>
      </Card>

      {/* The changes full width up to 1536px with Big Spendings under them; side by side on wider screens. */}
      <div className="grid grid-cols-1 items-start gap-6 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SectionCard
          title={previousName ? `What changed since ${previousName}` : "What changed"}
          action={
            previousName && changes.length > 0 ? (
              <span className="hidden text-right text-xs text-dark-5 sm:inline dark:text-dark-6">
                {partial && summary.previousMonth
                  ? `${sameDays} ${shortMonth(month)} vs ${sameDays} ${previousName}`
                  : `${shortMonth(month)} vs ${previousName}`}
              </span>
            ) : null
          }
        >
          {changes.length === 0 ? (
            <EmptyText>{previousName ? "Category spending is the same as last month." : "Needs an earlier month to compare."}</EmptyText>
          ) : (
            <CategoryChanges key={month} rows={changes} />
          )}
        </SectionCard>

        <SectionCard title="Big Spendings">
          {big.length === 0 ? (
            <EmptyText>No spending this month.</EmptyText>
          ) : (
            <BigSpendingsList key={month} entries={big} onChanged={() => loadInsights(month)} />
          )}
        </SectionCard>
      </div>
    </div>
  );
}
