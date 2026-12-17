"use client";
import { entriesWaiting, waitingForReview } from "@/lib/glossary";

import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bus,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Landmark,
  ListChecks,
  Plus,
  Wallet,
  type LucideIcon,
} from "lucide-react";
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
import { deepFill } from "@/lib/tint";
import { DotLabel } from "@/components/ui/DotLabel";
import { transactionsHref, UNCATEGORIZED_FILTER } from "@/lib/transactionFilters";
import {
  ACCOUNT_KIND_LABEL,
  accountChange,
  accountChangeText,
  accountHasList,
  accountKind,
  type AccountChange,
  type AccountKind,
  type MonthAccount,
} from "@/lib/accountCards";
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
    /** This month's spending per account, largest first (with last month, waiting, card and statement from newer servers). */
    accounts?: MonthAccount[];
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
          <CompositionBar
            rows={mtd.categories.map((item) => ({ key: item.key, name: item.name, color: item.color, value: item.spent }))}
            hrefFor={(row) => categoryHref(row.key, mtd.month)}
          />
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

      <AccountCards accounts={mtd.accounts ?? []} monthKey={mtd.month} sameDays={`1–${formatDay(previous.sameDay)}`} />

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
              <div className="space-y-2">
                {mtd.categories.map((item) => (
                  <CategoryProgress
                    key={item.key}
                    item={item}
                    showPrevious={previous.hasData}
                    previousName={previousName}
                    href={categoryHref(item.key, mtd.month)}
                  />
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

/** A category's transactions in a month; null for keys that aren't a category. */
export function categoryHref(key: string, month: string) {
  if (key === "uncategorized") return transactionsHref({ categories: [UNCATEGORIZED_FILTER], month });
  if (!key || key.startsWith("__")) return null;
  return transactionsHref({ categories: [key], month });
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
export function LatestEntry({ tx }: { tx: CardSource }) {
  const amountIn = Number(tx.originalAmountIn ?? tx.amountIn) || 0;
  const amountOut = Number(tx.originalAmountOut ?? tx.amountOut) || 0;
  const category = tx.category?.name || "Uncategorized";
  const stripe = tx.account?.color;
  return (
    <Link
      href={transactionsHref({}, { entry: tx.id })}
      className="relative flex items-center gap-3 px-6 py-3 transition-colors hover:bg-gray-1 focus-visible:bg-gray-1 focus-visible:outline-none dark:hover:bg-dark-3/50 dark:focus-visible:bg-dark-3/50"
    >
      {stripe ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: stripe }} /> : null}
      <TransactionAvatar transaction={tx} size={36} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-dark dark:text-white">{tx.label || tx.description}</p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-dark-5 dark:text-dark-6">
          <DotLabel color={tx.category?.color} className="font-medium">
            {category}
          </DotLabel>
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
    </Link>
  );
}

const KIND_ICON: Record<AccountKind, LucideIcon> = { card: CreditCard, bank: Landmark, wallet: Wallet, transit: Bus };

/**
 * This month's spending per account, one row of cards: the normal card with
 * a 3px edge and a round icon in the account's colour, the name and card
 * digits, the month's figure, what waits for review, the change against the
 * same days of last month and when the statement closes. As many equal
 * columns as accounts, never under 196px, scrolling sideways when they don't
 * fit; on a phone, fixed-width cards that snap. Each opens the account's
 * transactions this month, whose "your spending" is the card's figure.
 */
function AccountCards({
  accounts,
  monthKey,
  sameDays,
}: {
  accounts: MonthAccount[];
  /** YYYY-MM: each card opens the account's transactions in this month. */
  monthKey: string;
  /** "1–17 Nov": last month's same days. */
  sameDays: string;
}) {
  if (accounts.length === 0) return null;
  return (
    <div className="no-scrollbar -mx-4 grid snap-x snap-mandatory scroll-px-4 auto-cols-[164px] grid-flow-col gap-3 overflow-x-auto px-4 py-1 sm:-m-1 sm:snap-none sm:auto-cols-[minmax(196px,1fr)] sm:gap-4 sm:p-1">
      {accounts.map((account) => (
        <AccountCard key={account.key} account={account} monthKey={monthKey} sameDays={sameDays} />
      ))}
    </div>
  );
}

function AccountCard({ account, monthKey, sameDays }: { account: MonthAccount; monthKey: string; sameDays: string }) {
  const kind = accountKind(account.name, account.type);
  const Icon = KIND_ICON[kind];
  const waiting = account.waiting?.amountOut ?? 0;
  const change = accountChange(account.spent, account.previousSameDay);
  const closes = account.statementCloses ? `Statement closes ~${formatDay(account.statementCloses)}` : "No statement yet";
  const body = (
    <>
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: account.color }} />
      <div className="flex items-center gap-2 sm:gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-white sm:size-8"
          style={{ backgroundColor: deepFill(account.color) }}
        >
          <Icon className="size-3.5 sm:size-4" strokeWidth={2} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-xs font-medium text-dark-5 dark:text-dark-6" title={account.name}>
            {account.name}
          </p>
          <p className={cn("mt-0.5 truncate text-xs text-gray-6 dark:text-gray-5", account.last4 && "figure tracking-wide")}>
            {account.last4 ? `·· ${account.last4}` : ACCOUNT_KIND_LABEL[kind]}
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="figure text-xl font-semibold leading-none text-dark sm:text-[22px] dark:text-white">{formatCurrency(account.spent)}</p>
        <ChevronRight className="size-4 shrink-0 text-gray-5 transition-transform group-hover:translate-x-0.5 group-hover:text-dark dark:text-gray-6 dark:group-hover:text-white" />
      </div>
      <p className="mt-1.5 h-4 truncate text-xs text-primary">
        {waiting > 0 ? (
          <>
            <span className="sm:hidden">{waitingForReview(formatCurrency(waiting), true)}</span>
            <span className="hidden sm:inline">{waitingForReview(formatCurrency(waiting))}</span>
          </>
        ) : null}
      </p>
      <p className="mt-2.5 flex h-4 min-w-0 items-center gap-1 text-xs text-dark-5 dark:text-dark-6">
        {change ? <AccountChangeText change={change} /> : null}
        {change && change.kind !== "new" ? <span className="truncate">vs {sameDays}</span> : null}
      </p>
      <p className="mt-auto truncate pt-2.5 text-xs text-dark-5 dark:text-dark-6">
        <span className="sm:hidden">{closes.replace("Statement closes", "Closes")}</span>
        <span className="hidden sm:inline">{closes}</span>
      </p>
    </>
  );
  const className =
    "group relative flex min-w-0 snap-start flex-col overflow-hidden rounded-xl border border-stroke bg-white p-3 shadow-card transition sm:p-4 dark:border-stroke-dark dark:bg-gray-dark";
  const label = [
    `${account.name}: ${formatCurrency(account.spent)} this month`,
    waiting > 0 && waitingForReview(formatCurrency(waiting)),
    change && `${accountChangeText(change)}${change.kind === "new" ? "" : ` vs ${sameDays}`}`,
    closes,
  ]
    .filter(Boolean)
    .join(". ");
  return accountHasList(account) ? (
    <Link
      href={transactionsHref({ account: account.key, month: monthKey })}
      aria-label={`${label}. Show its transactions`}
      className={cn(
        className,
        "hover:-translate-y-0.5 hover:border-[var(--account)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-gray-2 dark:hover:border-[var(--account)] dark:focus-visible:ring-offset-dark",
      )}
      style={{ "--account": account.color } as CSSProperties}
    >
      {body}
    </Link>
  ) : (
    <div className={className} aria-label={label}>
      {body}
    </div>
  );
}

/** "↘ 30%" in green (less spent) or "↗ 20%" in red; "New" and "No change" muted. */
function AccountChangeText({ change }: { change: AccountChange }) {
  if (change.kind === "new" || change.kind === "same") return <span className="shrink-0">{accountChangeText(change)}</span>;
  const Arrow = change.kind === "up" ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-0.5 font-semibold tabular-nums", change.good ? "text-green" : "text-red")}>
      <Arrow className="size-3.5" />
      {change.percent}
    </span>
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
  href,
}: {
  item: DailyOverviewData["monthToDate"]["categories"][number];
  showPrevious: boolean;
  previousName: string;
  /** The category's transactions this month. */
  href: string | null;
}) {
  // The bar is last month's total; the marker is where last month was by today.
  const scale = Math.max(item.previousTotal, item.spent, 0.01);
  const width = Math.min((item.spent / scale) * 100, 100);
  const marker = showPrevious && item.previousTotal > 0 ? Math.min((item.previousSameDay / scale) * 100, 100) : null;
  const body = (
    <>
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
    </>
  );
  return href ? (
    <Link
      href={href}
      className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-1 transition-colors hover:bg-gray-1 focus-visible:bg-gray-1 focus-visible:outline-none dark:hover:bg-dark-3/50 dark:focus-visible:bg-dark-3/50"
    >
      {body}
    </Link>
  ) : (
    <div className="flex items-center gap-3">{body}</div>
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
