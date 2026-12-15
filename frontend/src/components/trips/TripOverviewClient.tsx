"use client";
import { PAGES } from "@/lib/glossary";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Landmark,
  PieChart as PieChartIcon,
  Plane,
  ReceiptText,
  TrendingDown,
  Wallet,
  WalletCards,
} from "lucide-react";
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  type Trip,
  type TripAnalytics,
  type WalletSummary,
} from "@/app/actions/trips";
import type { TripBalances } from "@/app/actions/tripSharing";
import { tripSharingOf } from "@/lib/tripSharingMutations";
import { TripPeoplePanel } from "@/components/trips/TripPeoplePanel";
import { formatTripDay } from "@/lib/tripDates";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { useHeaderConfig } from "@/components/Layouts/header-context";

interface TripOverviewClientProps {
  trip: Trip;
  initialAnalytics: TripAnalytics;
  initialWallets: WalletSummary[];
  /** What you owe the people on this trip. */
  initialBalances?: TripBalances | null;
}

const formatCurrency = (amount: number, currency: string) =>
  new Intl.NumberFormat("en-SG", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount);

const formatCompact = (amount: number) =>
  new Intl.NumberFormat("en-SG", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(amount);

const sectionTitleClass =
  "inline-flex items-center gap-2 text-sm font-semibold text-dark dark:text-white";
const sectionIconClass = "h-4 w-4 shrink-0 text-primary";

const formatNumber = (value: number) =>
  new Intl.NumberFormat("en-SG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

export function TripOverviewClient({
  trip,
  initialAnalytics,
  initialWallets = [],
  initialBalances = null,
}: TripOverviewClientProps) {
  const { setHeaderConfig } = useHeaderConfig();
  const sharing = tripSharingOf(trip);

  useEffect(() => {
    setHeaderConfig({
      title: PAGES.trips,
      showBack: true,
      backHref: "/trips",
    });
    return () => setHeaderConfig(null);
  }, [setHeaderConfig, trip.name]);

  const analytics = initialAnalytics;
  const wallets = initialWallets;

  const lineData = useMemo(
    () =>
      analytics.dailySeries.map((item) => ({
        ...item,
        label: formatTripDay(String(item.date), false),
      })),
    [analytics.dailySeries],
  );

  const pieData = useMemo(() => {
    const top = analytics.categoryBreakdown.slice(0, 7);
    const other = analytics.categoryBreakdown.slice(7);
    const otherTotal = other.reduce((sum, item) => sum + item.totalOut, 0);

    const result = top.map((item) => ({
      name: item.category?.name || "Uncategorized",
      value: item.totalOut,
      color: item.category?.color || "#94a3b8",
    }));

    if (otherTotal > 0) {
      result.push({
        name: "Others",
        value: otherTotal,
        color: "#64748b",
      });
    }

    return result;
  }, [analytics.categoryBreakdown]);

  const highlightSections = [
    {
      key: "flights",
      title: "Flights",
      icon: Plane,
      total: analytics.highlights.flights,
      transactions: analytics.highlightTransactions.flights,
    },
    {
      key: "accommodations",
      title: "Accommodation",
      icon: Landmark,
      total: analytics.highlights.accommodations,
      transactions: analytics.highlightTransactions.accommodations,
    },
    {
      key: "attractions",
      title: "Attractions",
      icon: ReceiptText,
      total: analytics.highlights.attractions,
      transactions: analytics.highlightTransactions.attractions,
    },
  ].filter((section) => section.transactions.length > 0);

  const t = analytics.totals;
  const money = (value: number) => formatCurrency(value, trip.baseCurrency);
  const stats = [
    {
      key: "net",
      title: "My share",
      value: t.netTripCost,
      detail: t.inWallets
        ? `Includes ${money(t.inWallets)} still in wallets`
        : null,
    },
    {
      key: "spent",
      title: "Gross spending",
      value: t.totalSpent,
      detail: null,
    },
    {
      key: "back",
      title: "Money back",
      value: t.moneyBack ?? t.totalReimbursed,
      detail: t.bankReturns
        ? `${money(t.bankReturns)} to the bank · ${money(t.totalReimbursed)} reimbursed`
        : null,
    },
  ];
  const fundingLine = [
    `${money(t.totalInputs ?? 0)} in from the bank${t.carryIn ? ` and ${money(t.carryIn)} carried in` : ""}`,
    t.carryOut ? `${money(t.carryOut)} carried to another trip` : "",
    t.owed ? `${money(t.owed)} still owed to you` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const categoryTotal = pieData.reduce((sum, item) => sum + item.value, 0);

  return (
    <div className="flex min-h-full flex-col gap-5">
      <section className="flex flex-col gap-2">
        <div className="grid gap-3 sm:grid-cols-3">
          {stats.map((item) => (
            <Card
              key={item.key}
              className="rounded-lg border border-stroke bg-white dark:border-dark-3 dark:bg-gray-dark"
            >
              <CardContent className="px-4 py-3.5">
                <p className="text-sm text-dark-5 dark:text-dark-6">
                  {item.title}
                </p>
                <p className="mt-1 text-[1.45rem] font-semibold leading-tight text-dark dark:text-white">
                  {money(item.value)}
                </p>
                {item.detail && (
                  <p className="mt-0.5 truncate text-xs text-dark-5 dark:text-dark-6">
                    {item.detail}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="px-1 text-xs text-dark-5 dark:text-dark-6">
          {fundingLine} ·{" "}
          <Link
            href={`/trips/${trip.id}/manage/funding`}
            className="font-medium text-primary hover:underline"
          >
            Funding
          </Link>
        </p>
      </section>

      <Card className="rounded-lg border border-stroke dark:border-dark-3">
        <CardHeader className="mb-3 flex items-center justify-between gap-3 pb-0">
          <CardTitle className={sectionTitleClass}>
            <WalletCards className={sectionIconClass} />
            Wallets
          </CardTitle>
          <Link
            href={`/trips/${trip.id}/manage/wallets`}
            className="text-xs font-medium text-primary hover:underline"
          >
            Manage
          </Link>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {wallets.length === 0 && (
              <div className="col-span-full rounded-lg border border-dashed border-stroke px-3 py-4 text-sm text-dark-5 dark:border-dark-3 dark:text-dark-6">
                No wallets yet. They're created when you add funding or import a
                statement.
              </div>
            )}
            {wallets.map((wallet) => (
              <div
                key={wallet.id}
                className="rounded-lg border border-stroke/90 bg-gray-1/40 px-3 py-2.5 dark:border-dark-3 dark:bg-dark-2/60"
                style={{
                  borderLeftWidth: 4,
                  borderLeftColor: wallet.color || "#ffffff",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    <Wallet className="h-4 w-4 shrink-0 text-dark-5 dark:text-dark-6" />
                    <div className="truncate text-sm font-semibold text-dark dark:text-white">
                      {wallet.name}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs text-dark-5 dark:text-dark-6">
                    {wallet.currency}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
                  {wallet.balances.length === 0 ? (
                    <span className="text-xs text-dark-5 dark:text-dark-6">
                      No balance yet
                    </span>
                  ) : (
                    wallet.balances.map((balance, index) => (
                      <span
                        key={`${wallet.id}:${balance.currency}:${index}`}
                        className={
                          balance.amount >= 0
                            ? "text-dark dark:text-white"
                            : "text-red dark:text-red-light"
                        }
                      >
                        {formatCompact(balance.amount)} {balance.currency}
                      </span>
                    ))
                  )}
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {initialBalances && (
        <TripPeoplePanel
          tripId={trip.id}
          baseCurrency={trip.baseCurrency}
          initialBalances={initialBalances}
          wallets={wallets}
          readOnly={sharing?.role === "viewer"}
        />
      )}

      {(highlightSections.length > 0 || pieData.length > 0) && (
        <section
          className={`grid items-start gap-5 ${
            highlightSections.length > 0 && pieData.length > 0
              ? "xl:grid-cols-[minmax(0,1.35fr)_minmax(340px,0.95fr)]"
              : ""
          }`}
        >
          {highlightSections.length > 0 && (
            <div className="flex flex-col gap-4">
              {highlightSections.map((section) => (
                <Card
                  key={section.key}
                  className="flex flex-col rounded-lg border border-stroke dark:border-dark-3"
                >
                  <CardHeader className="mb-3 flex items-center justify-between gap-3 pb-0">
                    <CardTitle className={sectionTitleClass}>
                      <section.icon className={sectionIconClass} />
                      {section.title}
                    </CardTitle>
                    <span className="text-sm font-semibold text-dark dark:text-white">
                      {formatCurrency(section.total, trip.baseCurrency)}
                    </span>
                  </CardHeader>
                  <CardContent>
                    <div className="max-h-[260px] space-y-2 overflow-y-auto pr-1">
                      {section.transactions.map((tx) => (
                        <div
                          key={tx.id}
                          className="rounded-lg border border-stroke/90 bg-gray-1/35 px-3 py-2.5 dark:border-dark-3 dark:bg-dark-2/65"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-dark dark:text-white">
                                {tx.label?.trim() || tx.description}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-dark-5 dark:text-dark-6">
                                {formatTripDay(String(tx.date))} •{" "}
                                {tx.walletName}
                              </div>
                            </div>
                            <div className="shrink-0 text-right text-[11px] font-medium text-dark dark:text-white">
                              {formatCompact(tx.localAmount)} {tx.localCurrency}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {pieData.length > 0 && (
            <Card className="flex flex-col rounded-lg border border-stroke dark:border-dark-3">
              <CardHeader className="mb-3 flex items-center justify-between gap-3 pb-0">
                <CardTitle className={sectionTitleClass}>
                  <PieChartIcon className={sectionIconClass} />
                  Spending by category
                </CardTitle>
                <span className="text-xs font-medium text-dark-5 dark:text-dark-6">
                  Total {formatCurrency(categoryTotal, trip.baseCurrency)}
                </span>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="h-[260px] min-h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={pieData}
                        dataKey="value"
                        nameKey="name"
                        innerRadius={56}
                        outerRadius={90}
                        paddingAngle={3}
                      >
                        {pieData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value: number) =>
                          formatCurrency(Number(value), trip.baseCurrency)
                        }
                        contentStyle={{
                          backgroundColor: "var(--color-white)",
                          border: "1px solid var(--color-stroke)",
                          borderRadius: 10,
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-2">
                  {pieData.map((item) => {
                    const ratio =
                      categoryTotal > 0
                        ? (item.value / categoryTotal) * 100
                        : 0;
                    return (
                      <div
                        key={item.name}
                        className="flex items-center justify-between rounded-md px-1.5 py-1"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="truncate text-sm text-dark dark:text-white">
                            {item.name}
                          </span>
                        </div>
                        <div className="text-right">
                          <div className="text-xs text-dark dark:text-white">
                            {formatCurrency(item.value, trip.baseCurrency)}
                          </div>
                          <div className="text-[11px] text-dark-5 dark:text-dark-6">
                            {ratio.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </section>
      )}

      {lineData.length > 1 && (
        <Card className="min-h-[360px] rounded-lg border border-stroke dark:border-dark-3">
          <CardHeader className="flex items-center justify-between">
            <CardTitle className={sectionTitleClass}>
              <TrendingDown className={sectionIconClass} />
              Day by day
            </CardTitle>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={lineData}>
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="var(--color-stroke)"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: "var(--color-dark-5)" }}
                />
                <YAxis tick={{ fontSize: 12, fill: "var(--color-dark-5)" }} />
                <Tooltip
                  formatter={(value: number) =>
                    formatCurrency(Number(value), trip.baseCurrency)
                  }
                  contentStyle={{
                    backgroundColor: "var(--color-white)",
                    border: "1px solid var(--color-stroke)",
                    borderRadius: 8,
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="spending"
                  stroke="#F23030"
                  strokeWidth={2}
                  dot={false}
                  name="Spendings"
                />
                <Line
                  type="monotone"
                  dataKey="reimbursement"
                  stroke="#22AD5C"
                  strokeWidth={2}
                  dot={false}
                  name="Reimbursements"
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
