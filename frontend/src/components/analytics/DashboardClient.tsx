"use client";
import { TABS } from "@/lib/glossary";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { FileText, Upload, X } from "lucide-react";
import { getDashboardOverview } from "@/app/actions/analytics";
import { setWorkflowMode } from "@/app/actions/user";
import { DailyOverview, LatestEntry, ReviewBanner, categoryHref, type DailyOverviewData } from "@/components/analytics/DailyOverview";
import { transactionsHref } from "@/lib/transactionFilters";
import { WORKFLOW_OPTIONS, type WorkflowMode } from "@/lib/workflow";
import { todayIn } from "@/lib/timezone";
import { useTimeZone, useToday } from "@/components/providers/TimeZoneProvider";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { PageTabs } from "@/components/ui/PageTabs";
import { CheckForNew } from "@/components/analytics/CheckForNew";
import { useHeaderConfig } from "@/components/Layouts/header-context";
import {
  BarList,
  ChartTooltip,
  chartCursor,
  chartGrid,
  chartXAxis,
  chartYAxis,
  SpendingPie,
  type AccountInfo,
  type CardSource,
  barSizeFor,
  Delta,
  EmptyText,
  MonthSwitcher,
  SectionCard,
  StatCard,
  formatCurrency,
  formatMonth,
} from "@/components/analytics/parts";
import { cn } from "@/lib/utils";
import { BAR_RADIUS } from "@/lib/radius";

type OverviewData = {
  selectedMonth: string | null;
  importedMonths: Array<{ month: string; transactionCount: number }>;
  summary: {
    totalIn: number;
    totalOut: number;
    net: number;
    transactionCount: number;
    previousMonth: { month: string; totalOut: number; spendingDelta: number } | null;
  };
  trend: Array<{ month: string; totalIn: number; totalOut: number; net: number }>;
  spendingByCategory?: Array<{ key: string; name: string; color: string; totalOut: number; transactionCount: number; previousTotalOut: number }>;
  largestExpenses?: CardSource[];
  attention?: { stagedImports: number; stagedRows: number; uncategorizedCount: number };
  hasTransactions: boolean;
  today?: string;
  /** The newest month with statement rows. */
  latestStatementMonth?: string | null;
};

type CoverageAccount = {
  accountIdentifier: string | null;
  label: string;
  color: string;
  months: Array<{ month: string; transactionCount: number; tracked: boolean }>;
  missingMonths: string[];
};

/** GET /api/analytics/statement-coverage. */
type StatementCoverage = { months: string[]; accounts: CoverageAccount[] };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

type DashboardTab = "month" | "overview";

export function DashboardClient({
  initialDaily,
  overviewPanel,
}: {
  initialDaily: DailyOverviewData;
  /** The statements/overview tab (OverviewPanel), streamed in by the page behind a skeleton. */
  overviewPanel: ReactNode;
}) {
  const router = useRouter();
  const mode: WorkflowMode = initialDaily.workflow.mode;
  // The preference only decides which tab leads; both views are always there.
  const [activeTab, setActiveTab] = useState<DashboardTab>(mode === "daily" ? "month" : "overview");
  const [promptDismissed, setPromptDismissed] = useState(false);
  const [savingMode, setSavingMode] = useState(false);

  const chooseMode = async (value: WorkflowMode) => {
    setSavingMode(true);
    try {
      await setWorkflowMode(value);
      try {
        window.localStorage.setItem("fortuna:workflowMode", value);
      } catch {}
      setActiveTab(value === "daily" ? "month" : "overview");
      setPromptDismissed(true);
      router.refresh();
    } finally {
      setSavingMode(false);
    }
  };

  // Check for new sits in the page header; after it, the page reloads (OverviewPanel keeps the chosen month).
  const { setHeaderConfig } = useHeaderConfig();
  useEffect(() => {
    setHeaderConfig({ actions: <CheckForNew onChecked={() => router.refresh()} /> });
    return () => setHeaderConfig(null);
  }, [setHeaderConfig, router]);

  const monthTab = { key: "month" as const, label: TABS.dashboard.month };
  const overviewTab = { key: "overview" as const, label: mode === "daily" ? TABS.dashboard.statements : TABS.dashboard.overview };

  return (
    <div className="flex flex-col gap-6">
      <PageTabs
        tabs={mode === "daily" ? [monthTab, overviewTab] : [overviewTab, monthTab]}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      {!initialDaily.workflow.chosen && !promptDismissed ? (
        <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold text-dark dark:text-white">How do you mainly use Fortuna?</p>
            <p className="mt-0.5 text-sm text-dark-5 dark:text-dark-6">It decides what the dashboard shows first. You can change it in Settings.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {WORKFLOW_OPTIONS.map((option) => (
              <Button
                key={option.value}
                size="sm"
                variant={option.value === mode ? "primary" : "secondary"}
                disabled={savingMode}
                onClick={() => void chooseMode(option.value)}
              >
                {option.label}
              </Button>
            ))}
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setPromptDismissed(true)}
              className="flex size-9 items-center justify-center rounded-lg text-dark-5 hover:bg-gray-2 dark:text-dark-6 dark:hover:bg-dark-3"
            >
              <X className="size-4" />
            </button>
          </div>
        </Card>
      ) : null}

      <ReviewBanner attention={initialDaily.attention} />

      {activeTab === "month" ? <DailyOverview data={initialDaily} /> : null}
      {/* Kept mounted while hidden: it loads in the background and keeps the chosen month. */}
      <div hidden={activeTab !== "overview"}>{overviewPanel}</div>
    </div>
  );
}

/** The statements/overview tab with its month switcher. */
export function OverviewPanel({
  initialOverview,
  coverage,
  accounts = [],
}: {
  initialOverview: OverviewData;
  coverage?: StatementCoverage;
  accounts?: AccountInfo[];
}) {
  const zone = useTimeZone();
  const [overview, setOverview] = useState(initialOverview);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const chosenMonth = useRef<string | null>(null);

  const changeMonth = async (month: string) => {
    chosenMonth.current = month;
    setLoadingMonth(true);
    try {
      setOverview(await getDashboardOverview(month, todayIn(zone)));
    } finally {
      setLoadingMonth(false);
    }
  };

  // A page refresh (Check for new) brings the default month again: reload the chosen one instead.
  useEffect(() => {
    if (chosenMonth.current && chosenMonth.current !== initialOverview.selectedMonth) void changeMonth(chosenMonth.current);
    else setOverview(initialOverview);
  }, [initialOverview]);

  return (
    <OverviewTab overview={overview} loading={loadingMonth} onMonthChange={changeMonth} accounts={accounts} coverage={coverage} />
  );
}

/**
 * The statement to upload next: the month after the latest statement, once
 * that month is over. Null when the statements are up to date.
 */
function nextStatementMonth(latest: string | null, today: string) {
  const current = today.slice(0, 7);
  const [year, month] = current.split("-").map(Number);
  const lastMonth = `${month === 1 ? year - 1 : year}-${String(month === 1 ? 12 : month - 1).padStart(2, "0")}`;
  if (!latest) return lastMonth;
  if (latest >= lastMonth) return null;
  const [latestYear, latestMonth] = latest.split("-").map(Number);
  return `${latestMonth === 12 ? latestYear + 1 : latestYear}-${String(latestMonth === 12 ? 1 : latestMonth + 1).padStart(2, "0")}`;
}

function UploadPrompt({ month, latest }: { month: string; latest: string | null }) {
  return (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-semibold text-dark dark:text-white">Upload your {formatMonth(month, "MMMM yyyy")} statement</p>
        {latest ? (
          <p className="mt-0.5 text-sm text-dark-5 dark:text-dark-6">Your latest statement is for {formatMonth(latest, "MMMM yyyy")}.</p>
        ) : null}
      </div>
      <Link href="/imports">
        <Button leftIcon={<Upload className="size-4" />}>Upload statement</Button>
      </Link>
    </Card>
  );
}

function NoData({ title, description }: { title: string; description: string }) {
  return (
    <Card className="flex flex-col items-center gap-3 py-12 text-center">
      <FileText className="size-10 text-dark-4" />
      <div>
        <h3 className="font-semibold text-dark dark:text-white">{title}</h3>
        <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">{description}</p>
      </div>
      <Link href="/imports">
        <Button leftIcon={<Upload className="size-4" />}>Import Statement</Button>
      </Link>
    </Card>
  );
}

function OverviewTab({
  overview,
  loading,
  onMonthChange,
  accounts,
  coverage,
}: {
  overview: OverviewData;
  loading: boolean;
  onMonthChange: (month: string) => void;
  accounts: AccountInfo[];
  coverage?: StatementCoverage;
}) {
  const trend = useMemo(
    () => overview.trend.map((item) => ({ ...item, label: formatMonth(item.month, "MMM") })),
    [overview.trend],
  );
  const today = useToday();

  if (!overview.hasTransactions) {
    return <NoData title="No transactions imported yet" description="Import a statement to see your monthly overview." />;
  }
  if (!overview.selectedMonth) {
    return <NoData title="No complete statement month yet" description="A month appears once it has transactions after the 15th." />;
  }

  const { summary } = overview;
  const previous = summary.previousMonth;
  const savingsRate = summary.totalIn > 0 ? Math.round((summary.net / summary.totalIn) * 100) : null;
  const categories = overview.spendingByCategory || [];
  const largest = overview.largestExpenses || [];
  const month = overview.selectedMonth;

  const uploadMonth = nextStatementMonth(overview.latestStatementMonth ?? null, overview.today || today);

  return (
    <div className={cn("flex flex-col gap-6 transition-opacity", loading && "opacity-60")}>
      {uploadMonth ? <UploadPrompt month={uploadMonth} latest={overview.latestStatementMonth ?? null} /> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold text-dark dark:text-white">{formatMonth(overview.selectedMonth, "MMMM yyyy")}</h2>
        <MonthSwitcher
          months={overview.importedMonths.map((item) => item.month)}
          value={overview.selectedMonth}
          onChange={onMonthChange}
          loading={loading}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Income" value={formatCurrency(summary.totalIn)} tone="good" href={transactionsHref({ month, type: "income" })} />
        <StatCard
          label="Spending"
          value={formatCurrency(summary.totalOut)}
          tone="bad"
          href={transactionsHref({ month, type: "expense" })}
          sub={previous ? <Delta value={previous.spendingDelta} previous={previous.totalOut} suffix={`vs ${formatMonth(previous.month, "MMM")}`} /> : "No earlier month to compare"}
        />
        <StatCard
          label="Net flow"
          value={formatCurrency(summary.net, { signed: true })}
          tone={summary.net >= 0 ? "good" : "bad"}
          sub={savingsRate === null ? "No income this month" : `${savingsRate}% of income kept`}
          href={transactionsHref({ month })}
        />
        <StatCard
          label="Transactions"
          value={String(summary.transactionCount)}
          sub={largest[0] ? `Largest: ${largest[0].label || largest[0].description}` : undefined}
          href={transactionsHref({ month })}
        />
      </div>

      <SectionCard title="Income and spending" action={<span className="text-xs text-dark-5 dark:text-dark-6">Click a month to open it</span>}>
        <div className="h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={trend}
              barGap={4}
              barCategoryGap="28%"
              style={{ cursor: "pointer" }}
              onClick={(state) => {
                const month = (state?.activePayload?.[0]?.payload as { month?: string } | undefined)?.month;
                if (month && month !== overview.selectedMonth) onMonthChange(month);
              }}
            >
              <CartesianGrid {...chartGrid} />
              <XAxis dataKey="label" {...chartXAxis} />
              <YAxis {...chartYAxis} />
              <Tooltip content={<ChartTooltip />} cursor={chartCursor} />
              <Bar dataKey="totalIn" name="Income" fill="#22AD5C" radius={BAR_RADIUS} maxBarSize={barSizeFor(trend.length * 2)}>
                {trend.map((item) => (
                  <Cell key={item.month} fill="#22AD5C" fillOpacity={item.month === overview.selectedMonth ? 1 : 0.35} />
                ))}
              </Bar>
              <Bar dataKey="totalOut" name="Spending" fill="#F23030" radius={BAR_RADIUS} maxBarSize={barSizeFor(trend.length * 2)}>
                {trend.map((item) => (
                  <Cell key={item.month} fill="#F23030" fillOpacity={item.month === overview.selectedMonth ? 1 : 0.35} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </SectionCard>

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <SectionCard title="Spending by category">
          {categories.length === 0 ? (
            <EmptyText>No spending this month.</EmptyText>
          ) : (
            <div className="grid items-center gap-6 md:grid-cols-[minmax(200px,260px)_1fr]">
              <SpendingPie
                total={summary.totalOut}
                rows={categories.map((item) => ({ key: item.key, name: item.name, color: item.color, value: item.totalOut }))}
              />
              <BarList
                limit={8}
                valueTone="bad"
                hrefFor={(row) => categoryHref(row.key, month)}
                rows={categories.map((item) => ({
                  key: item.key,
                  name: item.name,
                  color: item.color,
                  value: item.totalOut,
                  helper: plural(item.transactionCount, "transaction"),
                  trailing: previous ? (
                    item.previousTotalOut ? (
                      <Delta value={item.totalOut - item.previousTotalOut} previous={item.previousTotalOut} />
                    ) : (
                      "New this month"
                    )
                  ) : null,
                }))}
              />
            </div>
          )}
        </SectionCard>

        <SectionCard
          className="overflow-hidden"
          title="Largest expenses"
          action={
            <Link href={transactionsHref({ month, type: "expense" })} className="text-sm font-medium">
              <span className="text-primary">View transactions</span>
            </Link>
          }
        >
          {largest.length === 0 ? (
            <EmptyText>No expenses this month.</EmptyText>
          ) : (
            <div className="-mx-6 -mb-6 divide-y divide-stroke dark:divide-stroke-dark">
              {largest.map((tx) => (
                <LatestEntry key={tx.id} tx={tx} />
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {coverage && coverage.accounts.length > 0 ? <CoverageCard coverage={coverage} /> : null}
    </div>
  );
}

function CoverageCard({ coverage }: { coverage: StatementCoverage }) {
  return (
    <SectionCard
      title="Statement coverage"
      action={
        <div className="hidden items-center gap-4 text-xs text-dark-5 sm:flex dark:text-dark-6">
          <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm bg-primary/70" />Has transactions</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm border border-dashed border-red bg-red/10" />Missing</span>
        </div>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th className="w-48 text-left font-medium text-dark-5 dark:text-dark-6" />
              {coverage.months.map((month) => (
                <th key={month} className="font-medium text-dark-5 dark:text-dark-6">
                  {formatMonth(month, "MMM")}
                  <span className="block text-[10px] font-normal opacity-70">{formatMonth(month, "yy")}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coverage.accounts.map((account) => (
              <tr key={account.label}>
                <td className="pr-2">
                  <span className="flex items-center gap-2 text-sm font-medium text-dark dark:text-white">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: account.color }} />
                    <span className="truncate">{account.label}</span>
                  </span>
                </td>
                {account.months.map((cell) => (
                  <td key={cell.month} className="p-0">
                    <div
                      title={`${formatMonth(cell.month)}: ${cell.transactionCount ? plural(cell.transactionCount, "transaction") : cell.tracked ? "missing" : "before this account's first statement"}`}
                      className={cn(
                        "flex h-8 items-center justify-center rounded-md tabular-nums",
                        cell.transactionCount
                          ? "bg-primary/70 font-semibold text-white"
                          : cell.tracked
                            ? "border border-dashed border-red bg-red/10 text-red"
                            : "bg-gray-2 dark:bg-dark-3",
                      )}
                    >
                      {cell.transactionCount || (cell.tracked ? "–" : "")}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
