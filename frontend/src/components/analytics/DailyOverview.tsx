"use client";
import { entriesWaiting, waitingForReview } from "@/lib/glossary";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, ChevronRight, ListChecks, Plus } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  CompositionBar,
  DeltaBadge,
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
import { CategoryIcon, TransactionAvatar } from "@/components/ui/CategoryIcon";
import { onFill, tintInk } from "@/lib/tint";
import { cn } from "@/lib/utils";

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
    /** This month's spending per account, largest first. */
    accounts?: Array<{ key: string; name: string; color: string; spent: number; transactionCount: number }>;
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
      <div className="grid grid-cols-3 gap-3 sm:gap-4 xl:grid-cols-[2fr_1fr_1fr_1fr]">
        <Card className="col-span-3 flex flex-col gap-4 p-6 xl:col-span-1">
          <p className="label-caps text-dark-5 dark:text-dark-6">
            {monthName} so far · day {mtd.dayOfMonth} of {mtd.daysInMonth}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="figure text-figure-xl text-dark dark:text-white">{formatCurrency(mtd.spent)}</p>
            {previous.hasData ? (
              <DeltaBadge value={mtd.change} previous={previous.spentSameDay} suffix={`vs 1–${formatDay(previous.sameDay)}`} />
            ) : (
              <span className="text-sm text-dark-5 dark:text-dark-6">No earlier month to compare</span>
            )}
          </div>
          {waiting.count > 0 ? (
            <Link href="/review" className="-mt-2 text-xs hover:underline">
              <span className="text-primary">{waitingForReview(formatCurrency(waiting.amountOut), false)}</span>
            </Link>
          ) : null}
          <CompositionBar rows={mtd.categories.map((item) => ({ key: item.key, name: item.name, color: item.color, value: item.spent }))} />
        </Card>
        <StatCard
          label="Today"
          value={formatCurrency(mtd.todaySpent)}
          empty={mtd.todaySpent ? null : "Nothing yet today"}
          sub={<StatSub main={formatDay(mtd.today, "EEE d MMM")} waiting={waiting.today} />}
        />
        <StatCard
          label="This week"
          value={formatCurrency(mtd.weekSpent)}
          empty={mtd.weekSpent ? null : "Nothing yet this week"}
          sub={<StatSub main={`Since ${formatDay(mtd.weekStart, "EEE d MMM")}`} waiting={waiting.week} />}
        />
        <StatCard
          label="Income so far"
          value={formatCurrency(mtd.income)}
          tone="good"
          empty={mtd.income ? null : "No income yet"}
          sub={`In ${monthName}`}
        />
      </div>

      <AccountStrip accounts={mtd.accounts ?? []} month={formatMonth(mtd.month, "MMM")} monthName={monthName} />

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <SectionCard
          className="overflow-hidden"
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
            <div className="-mx-6 -mb-6 divide-y divide-stroke dark:divide-stroke-dark">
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
              <div className="space-y-4">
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
        <Link href="/review" className="mt-0.5 block hover:underline">
          <span className="text-primary">{waitingForReview(formatCurrency(waiting.amountOut), !long)}</span>
        </Link>
      ) : null}
    </>
  );
}

/**
 * One line per entry: the category tile (or merchant logo), label, category
 * and date, and the amount. The left stripe is the account's colour, so the
 * row has no account label; entries with no account keep it in the text.
 */
function LatestEntry({ tx }: { tx: CardSource }) {
  const amountIn = Number(tx.originalAmountIn ?? tx.amountIn) || 0;
  const amountOut = Number(tx.originalAmountOut ?? tx.amountOut) || 0;
  const category = tx.category?.name || "Uncategorized";
  const ink = tintInk(tx.category?.color || "#9ca3af");
  const stripe = tx.account?.color;
  return (
    <div className="relative flex items-center gap-3 px-6 py-3">
      {stripe ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: stripe }} /> : null}
      <TransactionAvatar transaction={tx} size={36} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-dark dark:text-white">{tx.label || tx.description}</p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-dark-5 dark:text-dark-6">
          <span className={cn("truncate font-medium", ink.className)} style={ink.style}>
            {category}
          </span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{formatDay(tx.date)}</span>
          {!stripe && tx.account?.name ? (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{tx.account.name}</span>
            </>
          ) : null}
        </p>
      </div>
      <span className={amountIn > 0 ? "figure shrink-0 text-sm font-semibold text-green" : "figure shrink-0 text-sm font-semibold text-dark dark:text-white"}>
        {amountIn > 0 ? `+${formatCurrency(amountIn)}` : `-${formatCurrency(amountOut)}`}
      </span>
    </div>
  );
}

/**
 * This month's spending per account: each card filled with the account's
 * colour, text in white or near-black by contrast, and a bar of that ink on a
 * translucent track for its share of the month.
 */
function AccountStrip({
  accounts,
  month,
  monthName,
}: {
  accounts: NonNullable<DailyOverviewData["monthToDate"]["accounts"]>;
  month: string;
  monthName: string;
}) {
  if (accounts.length === 0) return null;
  const total = accounts.reduce((sum, account) => sum + account.spent, 0);
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {accounts.map((account) => {
        const share = total ? Math.round((account.spent / total) * 100) : 0;
        const { ink, track, bar } = onFill(account.color);
        return (
          <div
            key={account.key}
            className="rounded-xl p-3 shadow-card sm:p-4"
            style={{ backgroundColor: account.color, color: ink }}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-sm font-semibold">{account.name}</p>
              <span className="shrink-0 text-xs font-medium">{month}</span>
            </div>
            <p className="figure mt-1.5 text-lg font-semibold sm:text-xl">{formatCurrency(account.spent)}</p>
            <div
              className="mt-3 h-1.5 rounded-full"
              style={{ backgroundColor: track }}
              title={`${share}% of ${monthName}'s spending · ${plural(account.transactionCount, "entry", "entries")}`}
            >
              <div className="h-1.5 rounded-full" style={{ width: `${Math.max(share, 2)}%`, backgroundColor: bar }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * One banner for everything waiting for review, under the dashboard's tabs.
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
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-yellow-dark/15 text-yellow-dark">
          <ListChecks className="size-5" />
        </span>
        <p className="min-w-0 flex-1 text-sm">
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
    <div className="flex items-center gap-3">
      <CategoryIcon category={item} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="truncate font-medium text-dark dark:text-white">{item.name}</span>
          <span className="figure shrink-0 font-semibold text-dark dark:text-white">{formatCurrency(item.spent)}</span>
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
