"use client";
import { entriesWaiting, waitingForReview } from "@/lib/glossary";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  Delta,
  EmptyText,
  SectionCard,
  StatCard,
  formatCurrency,
  formatDay,
  formatMonth,
  type CardSource,
} from "@/components/analytics/parts";
import type { WorkflowMode } from "@/lib/workflow";
import { statementDay } from "@/lib/entrySource";

/** Entries still waiting for review: how many, and what they spend. */
type WaitingTotals = { count: number; amountOut: number };

export type DailyOverviewData = {
  workflow: { mode: WorkflowMode; chosen: boolean };
  today: string;
  monthToDate: {
    month: string;
    today: string;
    dayOfMonth: number;
    daysInMonth: number;
    spent: number;
    income: number;
    transactionCount: number;
    todaySpent: number;
    weekStart: string;
    weekSpent: number;
    previous: { month: string; sameDay: string; spentSameDay: number; spentTotal: number; hasData: boolean };
    change: number;
    /** Entries not reviewed yet, left out of every figure above: the month so far, today and this week. */
    waiting: WaitingTotals & { today: WaitingTotals; week: WaitingTotals };
    categories: Array<{
      key: string;
      name: string;
      color: string;
      icon: string | null;
      spent: number;
      transactionCount: number;
      previousSameDay: number;
      previousTotal: number;
    }>;
  };
  recent: CardSource[];
  attention: {
    toReview: number;
    autoCreatedAccounts: Array<{ id: string; name: string; transactionCount: number }>;
    uncategorizedCount: number;
    /** Past-month entries on accounts with no statement imported yet. */
    unreconciledPastMonths: { count: number; months: Array<{ month: string; count: number }> };
    /** Entries an imported statement should show but doesn't, by account and statement. */
    notOnStatement?: {
      count: number;
      groups: Array<{ accountId: string; accountName: string; statementStart: string; statementClosing: string; count: number }>;
    };
    /** Statements past their expected closing (plus a grace period) and not imported yet. */
    overdueStatements?: Array<{ accountId: string; accountName: string; expectedClosing: string; waiting: number; label: string }>;
    stagedImports: number;
    /** Foreign purchases with no SGD amount yet (left out of the totals) and with an estimated one. */
    sgdAmounts?: { missing: number; estimated: number };
  };
  hasTransactions: boolean;
};

const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

/**
 * The dashboard for daily tracking: today, this week and the month so far.
 * Every figure counts reviewed entries only; what's still to review is shown
 * next to it as "+$X waiting for review".
 */
export function DailyOverview({ data }: { data: DailyOverviewData }) {
  const mtd = data.monthToDate;
  const previous = mtd.previous;
  const waiting = mtd.waiting;
  const monthName = formatMonth(mtd.month, "MMMM");
  const previousName = formatMonth(previous.month, "MMM");

  if (!data.hasTransactions) {
    return (
      <Card className="flex flex-col items-center gap-3 py-12 text-center">
        <div>
          <h3 className="font-semibold text-dark dark:text-white">No entries yet</h3>
          <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
            Entries appear here as the assistant logs them, or add one in Transactions.
          </p>
        </div>
        <Link href="/transactions">
          <Button leftIcon={<Plus className="size-4" />}>Go to Transactions</Button>
        </Link>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Today"
          value={formatCurrency(mtd.todaySpent)}
          tone={mtd.todaySpent ? "bad" : "default"}
          sub={<StatSub main={formatDay(mtd.today, "EEE d MMM")} waiting={waiting.today} />}
        />
        <StatCard
          label="This week"
          value={formatCurrency(mtd.weekSpent)}
          sub={<StatSub main={`Since ${formatDay(mtd.weekStart, "EEE d MMM")}`} waiting={waiting.week} />}
        />
        <StatCard
          label={`${monthName} so far`}
          value={formatCurrency(mtd.spent)}
          tone="bad"
          sub={
            <StatSub
              main={
                previous.hasData ? (
                  <Delta value={mtd.change} previous={previous.spentSameDay} suffix={`vs 1–${formatDay(previous.sameDay)}`} />
                ) : (
                  `Day ${mtd.dayOfMonth} of ${mtd.daysInMonth}`
                )
              }
              waiting={waiting}
              long
            />
          }
        />
        <StatCard label="Income so far" value={formatCurrency(mtd.income)} tone={mtd.income ? "good" : "default"} sub={`In ${monthName}`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <SectionCard
          title="Latest entries"
          action={
            <Link href="/transactions" className="text-sm font-medium">
              <span className="text-primary">All transactions</span>
            </Link>
          }
        >
          {data.recent.length === 0 ? (
            <EmptyText>No reviewed entries yet.</EmptyText>
          ) : (
            <div className="divide-y divide-stroke dark:divide-stroke-dark">
              {data.recent.map((tx) => (
                <LatestEntry key={tx.id} tx={tx} />
              ))}
            </div>
          )}
        </SectionCard>

        <div className="flex flex-col gap-6">
          <NeedsAttention attention={data.attention} />
          <SectionCard title={`Categories in ${monthName}`}>
            {mtd.categories.length === 0 ? (
              <EmptyText>No reviewed spending this month yet.</EmptyText>
            ) : (
              <div className="space-y-3">
                {mtd.categories.map((item) => (
                  <CategoryProgress key={item.key} item={item} showPrevious={previous.hasData} previousName={previousName} />
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

/** A stat card's sub-line, with "+$X waiting for review" under it when anything is waiting. */
function StatSub({ main, waiting, long }: { main: ReactNode; waiting: WaitingTotals; long?: boolean }) {
  return (
    <>
      <div>{main}</div>
      {waiting.count > 0 ? (
        <Link href="/review" className="mt-0.5 block text-primary hover:underline">
          {waitingForReview(formatCurrency(waiting.amountOut), !long)}
        </Link>
      ) : null}
    </>
  );
}

/** One line per entry: label, then date · category · account, and the amount. */
function LatestEntry({ tx }: { tx: CardSource }) {
  const amountIn = Number(tx.originalAmountIn ?? tx.amountIn) || 0;
  const amountOut = Number(tx.originalAmountOut ?? tx.amountOut) || 0;
  const details = [formatDay(tx.date), tx.category?.name || "Uncategorized", tx.account?.name].filter(Boolean).join(" · ");
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-dark dark:text-white">{tx.label || tx.description}</p>
        <p className="mt-0.5 truncate text-xs text-dark-5 dark:text-dark-6">{details}</p>
      </div>
      <span className={amountIn > 0 ? "shrink-0 text-sm font-semibold tabular-nums text-green" : "shrink-0 text-sm font-semibold tabular-nums text-dark dark:text-white"}>
        {amountIn > 0 ? `+${formatCurrency(amountIn)}` : `-${formatCurrency(amountOut)}`}
      </span>
    </div>
  );
}

/**
 * One banner for everything waiting for review, at the top of the dashboard.
 * Hidden when nothing is.
 */
export function ReviewBanner({ attention }: { attention: DailyOverviewData["attention"] }) {
  if (attention.toReview === 0) return null;
  const accounts = attention.autoCreatedAccounts.length;
  const sgd = attention.sgdAmounts ?? { missing: 0, estimated: 0 };
  const details = [
    accounts > 0 && plural(accounts, "new account"),
    sgd.missing > 0 && `${plural(sgd.missing, "foreign purchase")} without an SGD amount`,
    sgd.missing === 0 && sgd.estimated > 0 && plural(sgd.estimated, "estimated SGD amount"),
  ].filter(Boolean);
  return (
    <Link href="/review">
      <Card className="flex items-center justify-between gap-3 p-4 transition hover:border-primary">
        <p className="min-w-0 text-sm">
          <span className="font-semibold text-dark dark:text-white">{entriesWaiting(attention.toReview)}</span>
          {details.length ? <span className="text-dark-5 dark:text-dark-6"> · {details.join(" · ")}</span> : null}
        </p>
        <span className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
          Review <ArrowRight className="size-4" />
        </span>
      </Card>
    </Link>
  );
}

function CategoryProgress({
  item,
  showPrevious,
  previousName,
}: {
  item: DailyOverviewData["monthToDate"]["categories"][number];
  showPrevious: boolean;
  previousName: string;
}) {
  // The bar is last month's total; the marker is where last month was by today.
  const scale = Math.max(item.previousTotal, item.spent, 0.01);
  const width = Math.min((item.spent / scale) * 100, 100);
  const marker = showPrevious && item.previousTotal > 0 ? Math.min((item.previousSameDay / scale) * 100, 100) : null;
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex min-w-0 items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
          <span className="truncate font-medium text-dark dark:text-white">{item.name}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(item.spent)}</span>
      </div>
      <div className="relative mt-1.5 h-1.5 rounded-full bg-gray-2 dark:bg-dark-3">
        <div className="h-1.5 rounded-full" style={{ width: `${Math.max(width, 2)}%`, backgroundColor: item.color }} />
        {marker !== null ? (
          <span
            className="absolute -top-1 h-3.5 w-0.5 rounded bg-dark dark:bg-white"
            style={{ left: `calc(${marker}% - 1px)` }}
            title={`${previousName} by this day: ${formatCurrency(item.previousSameDay)}`}
          />
        ) : null}
      </div>
      <p className="mt-1 text-xs text-dark-5 dark:text-dark-6">
        {showPrevious
          ? `${formatCurrency(item.previousSameDay)} by this day in ${previousName}`
          : plural(item.transactionCount, "transaction")}
      </p>
    </div>
  );
}

/** Statement problems only; everything to review is in the banner at the top. */
function NeedsAttention({ attention }: { attention: DailyOverviewData["attention"] }) {
  const unreconciled = attention.unreconciledPastMonths;
  const notOnStatement = attention.notOnStatement ?? { count: 0, groups: [] };
  const overdue = attention.overdueStatements ?? [];
  const rows = [
    notOnStatement.count > 0 && {
      key: "not-on-statement",
      title: `${plural(notOnStatement.count, "entry", "entries")} missing from their statement`,
      helper: notOnStatement.groups
        .slice(0, 3)
        .map((group) => `${group.accountName}, closing ${statementDay(group.statementClosing)} (${group.count})`)
        .join(", "),
      href: "/transactions",
    },
    ...overdue.map((item) => ({
      key: `overdue-${item.accountId}`,
      title: item.label,
      helper: `${plural(item.waiting, "entry", "entries")} waiting for it`,
      href: "/imports",
    })),
    unreconciled.count > 0 && {
      key: "unreconciled",
      title: `${plural(unreconciled.count, "entry", "entries")} from past months not on a statement`,
      helper: unreconciled.months
        .slice(0, 4)
        .map((item) => `${formatMonth(item.month, "MMM yyyy")} (${item.count})`)
        .join(", "),
      href: "/transactions",
    },
    attention.stagedImports > 0 && {
      key: "staged",
      title: `${plural(attention.stagedImports, "staged import")} to commit`,
      helper: "Waiting in Imports",
      href: "/imports",
    },
  ].filter(Boolean) as Array<{ key: string; title: string; helper: string; href: string }>;

  return (
    <SectionCard title="Statements">
      {rows.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg bg-green/5 p-4">
          <CheckCircle2 className="size-6 shrink-0 text-green" />
          <p className="text-sm text-dark dark:text-white">Statements are up to date.</p>
        </div>
      ) : (
        <div className="divide-y divide-stroke dark:divide-stroke-dark">
          {rows.map((row) => (
            <Link key={row.key} href={row.href} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-dark dark:text-white">{row.title}</p>
                {row.helper ? <p className="mt-0.5 truncate text-xs text-dark-5 dark:text-dark-6">{row.helper}</p> : null}
              </div>
              <ChevronRight className="size-4 shrink-0 text-primary" />
            </Link>
          ))}
        </div>
      )}
    </SectionCard>
  );
}
