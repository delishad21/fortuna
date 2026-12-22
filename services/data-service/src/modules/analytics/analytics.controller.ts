import { Router, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { statementAttention } from "../statements/statement-attention";
import prisma from "../../lib/prisma";
import {
  AnalyticsTransaction,
  buildAccountBreakdown,
  buildCategoryBreakdown as buildAnalyticsCategoryBreakdown,
  buildDailySeries as buildAnalyticsDailySeries,
  buildFlowSeries,
  buildMonthSeries,
  buildStatementCoverage,
  centeredWindow,
  formatDayKey as formatAnalyticsDayKey,
  formatMonthKey,
  getEffectiveIn as getAnalyticsEffectiveIn,
  getEffectiveOut as getAnalyticsEffectiveOut,
  reimbursementRestBucket,
  getMonthRange,
  isImportedMonth,
  normalizeMerchant,
  asOwnSpending,
  buildReimbursableSummary,
  serializeTransaction,
  summarizeTransactions,
} from "./analytics.utils";
import { categoriesLeftOutOfSpending } from "./spending-categories";
import { inferImportSourceFilename } from "../imports/import-source";
import { dayDate, partialPeriod, sameDayIn, shiftDayKey } from "./month-to-date";
import { userToday } from "../../lib/user-timezone";
import { loadMonthToDate, resolveWorkflowMode } from "./month-to-date.service";
import { buildBigSpendings, buildCategoryChanges, entriesBefore } from "./month-insights";
import { TransactionRepository } from "../transactions/transactions.repository";
import { ANY_REVIEW, LEDGER_COUNT_WHERE } from "../../lib/ledger-scope";

export const analyticsRouter = Router();

const toNumber = (value: any) => {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "object" && "toNumber" in value) {
    return (value as { toNumber: () => number }).toNumber();
  }
  return Number(value);
};

const getEffectiveOut = (tx: { amountOut?: any; linkage?: any; category?: any }) =>
  getAnalyticsEffectiveOut(tx);

const getEffectiveIn = (tx: { amountIn?: any; linkage?: any; category?: any }) =>
  getAnalyticsEffectiveIn(tx);

const formatDayKey = (date: Date) => date.toISOString().slice(0, 10);

const buildDailySeries = (start: Date, end: Date) => {
  const days: string[] = [];
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const endDate = new Date(end);
  endDate.setHours(0, 0, 0, 0);
  while (cursor <= endDate) {
    days.push(formatDayKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
};

const getImportedMonthGroups = <T extends AnalyticsTransaction>(transactions: T[]) => {
  const groups = new Map<string, T[]>();
  for (const tx of transactions) {
    const month = formatMonthKey(tx.date);
    const current = groups.get(month) || [];
    current.push(tx);
    groups.set(month, current);
  }

  return Array.from(groups.entries())
    .filter(([, monthTransactions]) => isImportedMonth(monthTransactions))
    .sort(([a], [b]) => b.localeCompare(a));
};

const buildMerchantBreakdown = (transactions: AnalyticsTransaction[]) => {
  const map = new Map<
    string,
    { key: string; name: string; totalIn: number; totalOut: number; transactionCount: number }
  >();

  for (const tx of transactions) {
    const merchant = normalizeMerchant(tx);
    const current = map.get(merchant.key) || {
      key: merchant.key,
      name: merchant.name,
      totalIn: 0,
      totalOut: 0,
      transactionCount: 0,
    };
    current.totalIn += getAnalyticsEffectiveIn(tx);
    current.totalOut += getAnalyticsEffectiveOut(tx);
    current.transactionCount += 1;
    map.set(merchant.key, current);
  }

  return Array.from(map.values()).sort((a, b) => b.totalOut - a.totalOut);
};

/** What the apps need to show a transaction's account and card. */
const LEDGER_INCLUDE = {
  category: true,
  account: { select: { id: true, name: true, color: true, imageId: true } },
  card: { select: { id: true, last4: true, nickname: true, network: true, imageId: true } },
} as const;

/** Calendar date of a Date built from local parts (getMonthRange, the report's range). */
const localDayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

type CategoryExcludableTransaction = {
  categoryId?: string | null;
};

type AnalyticsPreferences = {
  excludedCategoryIds: string[];
  /** Reimbursable spending counts as the user's own (else it is shown apart). */
  countReimbursableAsOwn: boolean;
};

const getAnalyticsPreferences = async (userId: string): Promise<AnalyticsPreferences> => {
  const [settings, excludedCategoryIds] = await Promise.all([
    prisma.userSettings.findUnique({ where: { userId }, select: { analyticsCountReimbursable: true } }),
    categoriesLeftOutOfSpending(userId),
  ]);
  return {
    excludedCategoryIds,
    countReimbursableAsOwn: settings?.analyticsCountReimbursable ?? false,
  };
};

/** Leaves out excluded categories and applies the reimbursable setting (see asOwnSpending). */
const filterAnalyticsExcludedCategories = <
  T extends CategoryExcludableTransaction,
>(
  transactions: T[],
  preferences: AnalyticsPreferences,
) => {
  const excluded = new Set(preferences.excludedCategoryIds);
  const kept =
    excluded.size === 0
      ? transactions
      : transactions.filter(
          (transaction) =>
            !transaction.categoryId || !excluded.has(transaction.categoryId),
        );
  return asOwnSpending(kept, preferences.countReimbursableAsOwn);
};

const buildCategoryExclusionWhere = (excludedCategoryIds: string[]) =>
  excludedCategoryIds.length
    ? {
        OR: [
          { categoryId: null },
          { categoryId: { notIn: excludedCategoryIds } },
        ],
      }
    : {};

type ImportSummaryTransaction = AnalyticsTransaction & {
  metadata?: unknown;
  importBatch?: {
    id: string;
    filename: string;
    parserId: string;
    committedAt: Date | null;
    uploadedAt: Date;
  } | null;
};

const parseImportKey = (importKey: string) => {
  const separatorIndex = importKey.indexOf(":");
  if (separatorIndex === -1) {
    return { batchId: importKey, filename: null };
  }
  return {
    batchId: importKey.slice(0, separatorIndex),
    filename: importKey.slice(separatorIndex + 1),
  };
};

const getImportSourceFilename = (tx: ImportSummaryTransaction) =>
  inferImportSourceFilename({
    batchFilename: tx.importBatch?.filename,
    transactionDate: tx.date,
    metadata: tx.metadata,
  })?.filename ||
  tx.importBatch?.filename ||
  "Unknown import";

const getImportFileGroups = (transactions: ImportSummaryTransaction[]) => {
  const groups = new Map<
    string,
    {
      key: string;
      batchId: string;
      filename: string;
      batchFilename: string;
      parserId: string | null;
      importedAt: Date | null;
      transactions: ImportSummaryTransaction[];
    }
  >();

  for (const tx of transactions) {
    if (!tx.importBatchId || !tx.importBatch) continue;
    const filename = getImportSourceFilename(tx);
    const key = `${tx.importBatchId}:${filename}`;
    const importedAt = tx.importBatch.committedAt || tx.importBatch.uploadedAt || null;
    const current = groups.get(key) || {
      key,
      batchId: tx.importBatchId,
      filename,
      batchFilename: tx.importBatch.filename,
      parserId: tx.importBatch.parserId || null,
      importedAt,
      transactions: [],
    };
    current.transactions.push(tx);
    if (
      importedAt &&
      (!current.importedAt || importedAt > current.importedAt)
    ) {
      current.importedAt = importedAt;
    }
    groups.set(key, current);
  }

  return Array.from(groups.values()).sort((a, b) => {
    const importedDelta =
      (b.importedAt?.getTime() || 0) - (a.importedAt?.getTime() || 0);
    if (importedDelta !== 0) return importedDelta;
    return a.filename.localeCompare(b.filename);
  });
};

const getDateRange = (transactions: ImportSummaryTransaction[]) => {
  if (transactions.length === 0) {
    return { startDate: null, endDate: null };
  }
  const timestamps = transactions.map((tx) => tx.date.getTime());
  return {
    startDate: new Date(Math.min(...timestamps)),
    endDate: new Date(Math.max(...timestamps)),
  };
};

const buildImportAccountBreakdown = (transactions: ImportSummaryTransaction[]) => {
  const map = new Map<
    string,
    {
      key: string;
      name: string;
      totalIn: number;
      totalOut: number;
      net: number;
      transactionCount: number;
    }
  >();

  for (const tx of transactions) {
    const name = tx.accountIdentifier || tx.source || "Unassigned account";
    const key = name.toLowerCase();
    const current = map.get(key) || {
      key,
      name,
      totalIn: 0,
      totalOut: 0,
      net: 0,
      transactionCount: 0,
    };
    const totalIn = getAnalyticsEffectiveIn(tx);
    const totalOut = getAnalyticsEffectiveOut(tx);
    current.totalIn += totalIn;
    current.totalOut += totalOut;
    current.net += totalIn - totalOut;
    current.transactionCount += 1;
    map.set(key, current);
  }

  return Array.from(map.values()).sort((a, b) => b.totalOut - a.totalOut);
};

const buildImportDailySeries = (transactions: ImportSummaryTransaction[]) => {
  const map = new Map<
    string,
    { date: string; totalIn: number; totalOut: number; net: number; transactionCount: number }
  >();

  for (const tx of transactions) {
    const key = formatAnalyticsDayKey(tx.date);
    const current = map.get(key) || {
      date: key,
      totalIn: 0,
      totalOut: 0,
      net: 0,
      transactionCount: 0,
    };
    const totalIn = getAnalyticsEffectiveIn(tx);
    const totalOut = getAnalyticsEffectiveOut(tx);
    current.totalIn += totalIn;
    current.totalOut += totalOut;
    current.net += totalIn - totalOut;
    current.transactionCount += 1;
    map.set(key, current);
  }

  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
};

type CardTransaction = AnalyticsTransaction & {
  accountIdentifier?: string | null;
  linkage?: unknown;
  entrySource?: string;
  reviewStatus?: string;
  reviewReasons?: string[];
  reconciled?: boolean;
  createdAt?: Date;
  originalCurrency?: string | null;
  originalAmount?: unknown;
  sgdAmountStatus?: string;
};

/** A serialized transaction plus what the apps' transaction cards need. */
const serializeForCard = (tx: CardTransaction) => ({
  ...serializeTransaction(tx),
  accountIdentifier: tx.accountIdentifier ?? null,
  accountId: tx.accountId ?? null,
  account: tx.account
    ? { id: tx.account.id, name: tx.account.name, color: tx.account.color, imageId: tx.account.imageId ?? null }
    : null,
  card: tx.card
    ? { id: tx.card.id, last4: tx.card.last4, nickname: tx.card.nickname ?? null, network: tx.card.network ?? null, imageId: tx.card.imageId ?? null }
    : null,
  entrySource: tx.entrySource ?? null,
  reviewStatus: tx.reviewStatus ?? null,
  reviewReasons: tx.reviewReasons ?? [],
  reconciled: tx.reconciled ?? null,
  linkage: tx.linkage ?? null,
  originalAmountIn: tx.amountIn === null || tx.amountIn === undefined ? null : Number(tx.amountIn),
  originalAmountOut: tx.amountOut === null || tx.amountOut === undefined ? null : Number(tx.amountOut),
  /** A foreign purchase: its own currency and amount (not the reimbursement-adjusted originalAmountIn/Out above). */
  originalCurrency: tx.originalCurrency ?? null,
  originalAmount: tx.originalAmount === null || tx.originalAmount === undefined ? null : Number(tx.originalAmount),
  sgdAmountStatus: tx.sgdAmountStatus ?? "known",
});

/** Entries waiting for review: how many, and what they spend and bring in. */
const summarizeWaitingRows = (transactions: AnalyticsTransaction[]) => ({
  count: transactions.length,
  amountOut: Number(transactions.reduce((sum, tx) => sum + getAnalyticsEffectiveOut(tx), 0).toFixed(2)),
  amountIn: Number(transactions.reduce((sum, tx) => sum + getAnalyticsEffectiveIn(tx), 0).toFixed(2)),
});

/** No category, or the placeholder category literally named "Uncategorized". */
const isUncategorized = (tx: { categoryId?: string | null; category?: { name: string } | null }) =>
  !tx.categoryId || tx.category?.name.trim().toLowerCase() === "uncategorized";

const OPEN_DRAFT_EXCLUDED_STATUSES = ["committed", "discarded", "failed", "cancelled"];

/** Bank-statement drafts that are staged and still waiting to be committed. */
const listOpenStatementDrafts = (userId: string) =>
  prisma.importDraft.findMany({
    where: {
      userId,
      mode: "main",
      status: { notIn: OPEN_DRAFT_EXCLUDED_STATUSES },
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      sourceFilename: true,
      updatedAt: true,
      _count: { select: { rows: true } },
    },
    orderBy: { updatedAt: "desc" },
  });


const summarizeImportGroup = (
  importGroup: ReturnType<typeof getImportFileGroups>[number],
) => {
  const categoryBreakdown = buildAnalyticsCategoryBreakdown(importGroup.transactions);
  const { startDate, endDate } = getDateRange(importGroup.transactions);
  return {
    key: importGroup.key,
    batchId: importGroup.batchId,
    filename: importGroup.filename,
    batchFilename: importGroup.batchFilename,
    parserId: importGroup.parserId,
    importedAt: importGroup.importedAt,
    startDate,
    endDate,
    latestTransactionDate: endDate || new Date(),
    ...summarizeTransactions(importGroup.transactions),
    topCategory: categoryBreakdown[0] || null,
    categoryBreakdown,
  };
};

const getRangeForQuery = (range: string, month: string) => {
  const selected = getMonthRange(month);
  if (range === "last3") {
    const start = new Date(selected.start);
    start.setMonth(start.getMonth() - 2);
    return { start, end: selected.end };
  }
  if (range === "ytd") {
    return { start: new Date(selected.start.getFullYear(), 0, 1), end: selected.end };
  }
  if (range === "last12") {
    const start = new Date(selected.start);
    start.setMonth(start.getMonth() - 11);
    return { start, end: selected.end };
  }
  return selected;
};

/** Every column but the parser's metadata and the review questions: analytics read neither, and they are most of a row. */
const ANALYTICS_COLUMNS = Object.fromEntries(
  Object.values(Prisma.TransactionScalarFieldEnum)
    .filter((field) => field !== "metadata" && field !== "questions")
    .map((field) => [field, true]),
) as { [Field in Exclude<Prisma.TransactionScalarFieldEnum, "metadata" | "questions">]: true };

const distinctIds = (ids: Array<string | null>) => [...new Set(ids.filter((id): id is string => !!id))];

/**
 * Every transaction of the user (`where` as for findMany) with LEDGER_INCLUDE's
 * category, account and card. The relations are read once each and joined
 * here: for a whole ledger that is about twice as fast as Prisma's include.
 */
const findAnalyticsLedger = async (where: Prisma.TransactionWhereInput) => {
  const rows = await prisma.transaction.findMany({ where, select: ANALYTICS_COLUMNS, orderBy: { date: "desc" } });
  const [categories, accounts, cards] = await Promise.all([
    prisma.category.findMany({ where: { id: { in: distinctIds(rows.map((row) => row.categoryId)) } } }),
    prisma.financialAccount.findMany({
      where: { id: { in: distinctIds(rows.map((row) => row.accountId)) } },
      select: LEDGER_INCLUDE.account.select,
    }),
    prisma.card.findMany({ where: { id: { in: distinctIds(rows.map((row) => row.cardId)) } }, select: LEDGER_INCLUDE.card.select }),
  ]);
  const byId = <T extends { id: string }>(items: T[]) => new Map(items.map((item) => [item.id, item]));
  const [categoryById, accountById, cardById] = [byId(categories), byId(accounts), byId(cards)];
  return rows.map((row) => ({
    ...row,
    category: (row.categoryId && categoryById.get(row.categoryId)) || null,
    account: (row.accountId && accountById.get(row.accountId)) || null,
    card: (row.cardId && cardById.get(row.cardId)) || null,
  }));
};

const findLatestImportedMonth = async (userId: string, today: string) => {
  const [rawTransactions, preferences] = await Promise.all([
    // Every status: the waiting ones are split off below.
    findAnalyticsLedger({ userId, ...ANY_REVIEW }),
    getAnalyticsPreferences(userId),
  ]);
  // Analytics count reviewed entries only, like the dashboard; the rest is
  // waiting for review and shown next to the totals.
  const counted = filterAnalyticsExcludedCategories(rawTransactions, preferences);
  const allTransactions = counted.filter((tx) => tx.reviewStatus === "reviewed");
  const waitingTransactions = counted.filter((tx) => tx.reviewStatus !== "reviewed");
  const importedMonthGroups = getImportedMonthGroups(allTransactions);
  const currentMonth = today.slice(0, 7);
  // The running month can be analysed "so far" as soon as it has anything in
  // it, not only once it looks like a whole statement (a day after the 15th).
  const hasCurrentMonth = allTransactions.some((tx) => formatMonthKey(tx.date) === currentMonth);
  const months = importedMonthGroups.map(([monthKey]) => monthKey).filter((monthKey) => monthKey !== currentMonth);
  if (hasCurrentMonth) months.unshift(currentMonth);
  months.sort((a, b) => b.localeCompare(a));
  const monthGroup = (monthKey: string) =>
    importedMonthGroups.find(([key]) => key === monthKey)?.[1] ||
    (monthKey === currentMonth ? allTransactions.filter((tx) => formatMonthKey(tx.date) === currentMonth) : []);
  /** Whole months (newest first) plus the running month when it has transactions. */
  const monthGroups: Array<[string, typeof allTransactions]> = months.map((monthKey) => [monthKey, monthGroup(monthKey)]);
  const completedMonth = months.find((monthKey) => monthKey < currentMonth) || null;
  return {
    allTransactions,
    waitingTransactions,
    preferences,
    importedMonthGroups,
    monthGroups,
    months,
    currentMonth: hasCurrentMonth ? currentMonth : null,
    /** The latest month that is over: what a statement upload covers. */
    completedMonth,
    latestMonth: importedMonthGroups[0]?.[0] || null,
  };
};

/** The newest month with statement rows, so the apps can ask for the next upload. */
const latestStatementMonth = (transactions: Array<AnalyticsTransaction & { entrySource?: string }>) =>
  transactions.reduce<string | null>((latest, tx) => {
    if (tx.entrySource !== "statement") return latest;
    const month = formatMonthKey(tx.date);
    return !latest || month > latest ? month : latest;
  }, null);

/**
 * GET /api/analytics/dashboard
 * Summary analytics for dashboard
 */
analyticsRouter.get("/dashboard", async (req: Request, res: Response) => {
  try {
    const { userId, timeframe } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const timeframeDays = Math.max(Number(timeframe || 30), 1);
    // The last N calendar days to today in the user's time zone (dates are midnight UTC).
    const today = await userToday(userId as string, req.query.today);
    const endDate = new Date(`${today}T23:59:59.999Z`);
    const startDate = dayDate(shiftDayKey(today, -(timeframeDays - 1)));

    const [rawTransactions, preferences] = await Promise.all([
      prisma.transaction.findMany({
        where: {
          userId: userId as string,
          date: { gte: startDate, lte: endDate },
        },
        include: { category: true },
        orderBy: { date: "asc" },
      }),
      getAnalyticsPreferences(userId as string),
    ]);
    const transactions = filterAnalyticsExcludedCategories(
      rawTransactions,
      preferences,
    );

    const totals = transactions.reduce(
      (acc, tx) => ({
        totalIn: acc.totalIn + getEffectiveIn(tx),
        totalOut: acc.totalOut + getEffectiveOut(tx),
      }),
      { totalIn: 0, totalOut: 0 },
    );

    const days = buildDailySeries(startDate, endDate);
    const seriesMap = new Map(
      days.map((day) => [day, { date: day, in: 0, out: 0 }]),
    );

    const categoryMap = new Map<
      string,
      { category: any; totalOut: number }
    >();

    transactions.forEach((tx) => {
      const dayKey = formatDayKey(tx.date);
      const entry = seriesMap.get(dayKey);
      if (entry) {
        entry.in += getEffectiveIn(tx);
        entry.out += getEffectiveOut(tx);
      }

      const categoryId = tx.categoryId || "uncategorized";
      const category =
        tx.category ||
        (tx.categoryId
          ? null
          : { id: "uncategorized", name: "Uncategorized", color: "#9ca3af" });
      const current = categoryMap.get(categoryId) || {
        category,
        totalOut: 0,
      };
      current.totalOut += getEffectiveOut(tx);
      categoryMap.set(categoryId, current);
    });

    const categoryBreakdown = Array.from(categoryMap.values()).sort(
      (a, b) => b.totalOut - a.totalOut,
    );

    const recentTransactions = await prisma.transaction.findMany({
      where: { userId: userId as string },
      include: { category: true },
      orderBy: { date: "desc" },
      take: 6,
    });

    res.json({
      timeframeDays,
      totals: {
        ...totals,
        net: totals.totalIn - totals.totalOut,
      },
      series: Array.from(seriesMap.values()),
      categoryBreakdown,
      recentTransactions,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/dashboard-overview
 * Imported-month dashboard summary for the home overview tab
 */
analyticsRouter.get("/dashboard-overview", async (req: Request, res: Response) => {
  try {
    const { userId, month } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const today = await userToday(userId as string, req.query.today);
    const { allTransactions, importedMonthGroups, latestMonth, completedMonth } =
      await findLatestImportedMonth(userId as string, today);
    // Leads with the last month that is over (what the latest statement
    // covers), not the running month.
    const defaultMonth =
      importedMonthGroups.find(([monthKey]) => monthKey === completedMonth)?.[0] ||
      importedMonthGroups.find(([monthKey]) => monthKey < today.slice(0, 7))?.[0] ||
      latestMonth;
    const selectedMonth = (month as string | undefined) || defaultMonth;
    const selectedTransactions = selectedMonth
      ? importedMonthGroups.find(([monthKey]) => monthKey === selectedMonth)?.[1] || []
      : [];

    const categoryBreakdown = buildAnalyticsCategoryBreakdown(selectedTransactions);
    const largestTransaction = [...selectedTransactions]
      .sort((a, b) => getAnalyticsEffectiveOut(b) - getAnalyticsEffectiveOut(a))[0];

    const monthsAscending = [...importedMonthGroups].reverse();
    const selectedIndex = selectedMonth
      ? monthsAscending.findIndex(([monthKey]) => monthKey === selectedMonth)
      : -1;
    // The selected month in the middle with up to 6 months either side; when
    // one side runs out, the other side shows more.
    const [trendStart, trendEnd] = centeredWindow(
      monthsAscending.length,
      selectedIndex >= 0 ? selectedIndex : monthsAscending.length - 1,
      6,
    );
    const trend = monthsAscending.slice(trendStart, trendEnd).map(([monthKey, monthTransactions]) => ({
      month: monthKey,
      ...summarizeTransactions(monthTransactions),
    }));

    const previousMonth = selectedMonth
      ? monthsAscending[monthsAscending.findIndex(([monthKey]) => monthKey === selectedMonth) - 1]
      : undefined;
    const currentSummary = summarizeTransactions(selectedTransactions);
    const previousSummary = previousMonth ? summarizeTransactions(previousMonth[1]) : null;

    const previousCategories = new Map(
      (previousMonth ? buildAnalyticsCategoryBreakdown(previousMonth[1]) : []).map((item) => [item.key, item]),
    );
    const spendingByCategory = categoryBreakdown
      .filter((item) => item.totalOut > 0)
      .map((item) => ({
        key: item.key,
        name: item.name,
        color: item.color,
        totalOut: item.totalOut,
        transactionCount: item.transactionCount,
        previousTotalOut: previousCategories.get(item.key)?.totalOut || 0,
      }));
    const largestExpenses = selectedTransactions
      .filter((tx) => getAnalyticsEffectiveOut(tx) > 0)
      .sort((a, b) => getAnalyticsEffectiveOut(b) - getAnalyticsEffectiveOut(a))
      .slice(0, 5)
      .map(serializeForCard);

    const [recentTransactions, openDrafts] = await Promise.all([
      prisma.transaction.findMany({
        where: { userId: userId as string },
        include: { category: true },
        orderBy: { date: "desc" },
        take: 8,
      }),
      listOpenStatementDrafts(userId as string),
    ]);

    res.json({
      selectedMonth,
      importedMonths: importedMonthGroups.map(([monthKey, monthTransactions]) => ({
        month: monthKey,
        transactionCount: monthTransactions.length,
      })),
      summary: {
        ...currentSummary,
        topCategory: categoryBreakdown[0] || null,
        largestTransaction: largestTransaction ? serializeTransaction(largestTransaction) : null,
        previousMonth: previousMonth
          ? {
              month: previousMonth[0],
              totalOut: previousSummary?.totalOut || 0,
              spendingDelta: currentSummary.totalOut - (previousSummary?.totalOut || 0),
            }
          : null,
      },
      trend,
      spendingByCategory,
      largestExpenses,
      attention: {
        stagedImports: openDrafts.length,
        stagedRows: openDrafts.reduce((sum, draft) => sum + draft._count.rows, 0),
        uncategorizedCount: allTransactions.filter(isUncategorized).length,
      },
      recentTransactions: recentTransactions.map(serializeTransaction),
      hasTransactions: allTransactions.length > 0,
      today,
      latestStatementMonth: latestStatementMonth(allTransactions),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/daily-overview
 * The dashboard for daily tracking: today and this week, the month so far
 * against last month at the same day, category progress, the latest entries,
 * and what needs attention. Totals, categories and the latest entries count
 * reviewed entries only; `monthToDate.waiting` is what's still to review.
 * `today` is the client's calendar date (YYYY-MM-DD); it defaults to today in
 * the user's time zone.
 */
analyticsRouter.get("/daily-overview", async (req: Request, res: Response) => {
  try {
    const userId = req.query.userId as string | undefined;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const today = await userToday(userId as string, req.query.today);
    const monthStart = dayDate(`${today.slice(0, 7)}-01`);
    const [workflow, monthToDate, recent, toReview, autoCreatedAccounts, uncategorizedCount, unreconciled, openDrafts, transactionCount, sgdAmounts] =
      await Promise.all([
        resolveWorkflowMode(userId),
        loadMonthToDate(userId, today),
        prisma.transaction.findMany({
          where: { userId, reviewStatus: "reviewed" },
          include: LEDGER_INCLUDE,
          orderBy: [{ date: "desc" }, { createdAt: "desc" }],
          take: 12,
        }),
        prisma.transaction.count({ where: { userId, reviewStatus: "to_review" } }),
        prisma.financialAccount.findMany({
          where: { userId, autoCreated: true },
          select: { id: true, name: true, color: true, imageId: true, autoCreatedFrom: true, _count: { select: { transactions: { where: LEDGER_COUNT_WHERE } } } },
          orderBy: { createdAt: "desc" },
        }),
        prisma.transaction.count({
          where: { userId, OR: [{ categoryId: null }, { category: { name: { equals: "Uncategorized", mode: "insensitive" } } }] },
        }),
        prisma.transaction.findMany({
          where: { userId, reconciled: false },
          select: { id: true, date: true, accountId: true, reconciled: true },
        }),
        listOpenStatementDrafts(userId),
        // Entries waiting for review count too: there is something to show.
        prisma.transaction.count({ where: { userId, ...ANY_REVIEW } }),
        // Foreign purchases whose SGD amount isn't known: missing ones count as nothing in the totals.
        prisma.transaction.groupBy({
          by: ["sgdAmountStatus"],
          // Most wait in To review (reason sgd_amount): the banner counts them all.
          where: { userId, ...ANY_REVIEW, sgdAmountStatus: { in: ["estimated", "missing"] } },
          _count: { _all: true },
        }),
      ]);
    const sgdCount = (status: string) => sgdAmounts.find((group) => group.sgdAmountStatus === status)?._count._all ?? 0;

    const statements = await statementAttention(userId, unreconciled, today);
    // Accounts with no statement imported yet keep the calendar-month rule.
    const unreconciledByMonth = new Map<string, number>();
    const pastMonths = statements.withoutStatements.filter((tx) => tx.date < monthStart);
    for (const tx of pastMonths) {
      const month = formatMonthKey(tx.date);
      unreconciledByMonth.set(month, (unreconciledByMonth.get(month) || 0) + 1);
    }

    res.json({
      workflow,
      today,
      monthToDate,
      recent: recent.map(serializeForCard),
      attention: {
        toReview,
        autoCreatedAccounts: autoCreatedAccounts.map((account) => ({
          id: account.id,
          name: account.name,
          color: account.color,
          imageId: account.imageId,
          autoCreatedFrom: account.autoCreatedFrom,
          transactionCount: account._count.transactions,
        })),
        uncategorizedCount,
        /** Entries an imported statement should show but doesn't, by account and statement. */
        notOnStatement: statements.notOnStatement,
        /** Statements past their expected closing (plus a grace period) and not imported yet. */
        overdueStatements: statements.overdue,
        /** Entries waiting for a statement not issued yet: nothing to do. */
        waitingForStatement: statements.waiting,
        /** Unreconciled entries from past months on accounts with no statement imported yet. */
        unreconciledPastMonths: {
          count: pastMonths.length,
          months: Array.from(unreconciledByMonth.entries())
            .sort(([a], [b]) => b.localeCompare(a))
            .map(([month, count]) => ({ month, count })),
        },
        stagedImports: openDrafts.length,
        /** Foreign purchases with no SGD amount yet (left out of the totals) and with an estimated one. */
        sgdAmounts: { missing: sgdCount("missing"), estimated: sgdCount("estimated") },
      },
      hasTransactions: transactionCount > 0,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/** Per Account, from statement rows only: entries the assistant logged don't stand in for a missing statement. */
const loadStatementCoverage = async (userId: string) => {
  const [rows, accounts] = await Promise.all([
    prisma.transaction.findMany({ where: { userId, entrySource: "statement" }, select: { date: true, accountId: true } }),
    prisma.financialAccount.findMany({ where: { userId }, select: { id: true, name: true, color: true } }),
  ]);
  return buildStatementCoverage(
    rows.map((tx) => ({ date: tx.date, accountIdentifier: tx.accountId })),
    accounts.map((account) => ({ accountIdentifier: account.id, label: account.name, color: account.color })),
  );
};

/**
 * GET /api/analytics/statement-coverage
 * Which months each account has statements for: all the dashboards use of
 * dashboard-review, without reading the whole ledger.
 */
analyticsRouter.get("/statement-coverage", async (req: Request, res: Response) => {
  try {
    const userId = req.query.userId as string | undefined;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }
    res.json({ coverage: await loadStatementCoverage(userId) });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/dashboard-review
 * Cleanup and data-health summary for the home review tab. The apps now read
 * only its coverage, from statement-coverage; kept for older phone builds.
 */
analyticsRouter.get("/dashboard-review", async (req: Request, res: Response) => {
  try {
    const { userId } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const transactions = await prisma.transaction.findMany({
      where: { userId: userId as string },
      include: { category: true, importBatch: true },
      orderBy: { date: "desc" },
    });
    const importedMonthGroups = getImportedMonthGroups(transactions);
    const categoryBreakdown = buildAnalyticsCategoryBreakdown(transactions);
    const merchantBreakdown = buildMerchantBreakdown(transactions);

    const uncategorized = transactions
      .filter(isUncategorized)
      .slice(0, 50)
      .map(serializeTransaction);
    const averageOut = transactions.length
      ? transactions.reduce((sum, tx) => sum + getAnalyticsEffectiveOut(tx), 0) / transactions.length
      : 0;
    const largeTransactions = transactions
      .filter((tx) => getAnalyticsEffectiveOut(tx) > Math.max(averageOut * 3, 250))
      .slice(0, 8)
      .map(serializeTransaction);

    const firstSeen = new Map<string, Date>();
    [...transactions].reverse().forEach((tx) => {
      const merchant = normalizeMerchant(tx);
      if (!firstSeen.has(merchant.key)) firstSeen.set(merchant.key, tx.date);
    });
    const latestMonth = importedMonthGroups[0]?.[0] || null;
    const newMerchants = latestMonth
      ? buildMerchantBreakdown(
          transactions.filter((tx) => {
            if (formatMonthKey(tx.date) !== latestMonth) return false;
            const seen = firstSeen.get(normalizeMerchant(tx).key);
            return !!seen && formatMonthKey(seen) === latestMonth;
          }),
        ).slice(0, 8)
      : [];

    const importSummaries = getImportFileGroups(transactions)
      .slice(0, 6)
      .map(summarizeImportGroup);

    const [ruleCount, openDrafts, accounts] = await Promise.all([
      prisma.importRule.count({ where: { userId: userId as string } }),
      listOpenStatementDrafts(userId as string),
      prisma.financialAccount.findMany({
        where: { userId: userId as string },
        select: { id: true, name: true, color: true },
      }),
    ]);
    const categorizedCount = transactions.filter((tx) => !isUncategorized(tx)).length;

    res.json({
      reviewQueue: {
        uncategorized,
        newMerchants,
        newMerchantsMonth: latestMonth,
        largeTransactions,
      },
      stagedImports: openDrafts.map((draft) => ({
        id: draft.id,
        filename: draft.sourceFilename,
        rowCount: draft._count.rows,
        updatedAt: draft.updatedAt,
      })),
      // Per Account, from statement rows only: entries the assistant logged
      // don't stand in for a missing statement.
      coverage: buildStatementCoverage(
        transactions
          .filter((tx) => tx.entrySource === "statement")
          .map((tx) => ({ date: tx.date, accountIdentifier: tx.accountId })),
        accounts.map((account) => ({ accountIdentifier: account.id, label: account.name, color: account.color })),
      ),
      importSummaries,
      dataHealth: {
        transactionCount: transactions.length,
        categorizedCount,
        uncategorizedCount: transactions.length - categorizedCount,
        categorizedPercent: transactions.length ? Math.round((categorizedCount / transactions.length) * 100) : 0,
        ruleCount,
        merchantCount: merchantBreakdown.length,
        categoryCount: categoryBreakdown.length,
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/imports
 * File-level summaries for all committed imports
 */
analyticsRouter.get("/imports", async (req: Request, res: Response) => {
  try {
    const { userId } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const transactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        importBatchId: { not: null },
      },
      include: { category: true, importBatch: true },
      orderBy: { date: "desc" },
    });

    res.json({
      imports: getImportFileGroups(transactions).map(summarizeImportGroup),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/import-detail
 * Detail view for one imported file within a committed import batch
 */
analyticsRouter.get("/import-detail", async (req: Request, res: Response) => {
  try {
    const { userId, importKey } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }
    if (!importKey || typeof importKey !== "string") {
      return res.status(400).json({ error: "importKey is required" });
    }

    const { batchId, filename } = parseImportKey(importKey);
    const transactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        importBatchId: batchId,
      },
      include: { category: true, importBatch: true },
      orderBy: { date: "desc" },
    });

    const importGroup = getImportFileGroups(transactions).find(
      (group) => group.batchId === batchId && (!filename || group.filename === filename),
    );

    if (!importGroup) {
      return res.status(404).json({ error: "Import not found" });
    }

    res.json({
      import: {
        ...summarizeImportGroup(importGroup),
        accountBreakdown: buildImportAccountBreakdown(importGroup.transactions),
        dailySeries: buildImportDailySeries(importGroup.transactions),
        transactions: importGroup.transactions.map(serializeTransaction),
      },
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/report
 * Configurable reporting data for the analytics reports tab
 */
analyticsRouter.get("/report", async (req: Request, res: Response) => {
  try {
    const {
      userId,
      month,
      dateFrom,
      dateTo,
      range = "month",
      metric = "inOut",
      groupBy = "month",
      categoryId,
      merchantKey,
      interval,
      accountId,
      cardId,
    } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const today = await userToday(userId as string, req.query.today);
    const [{ latestMonth, months, currentMonth, preferences }, workflow] = await Promise.all([
      findLatestImportedMonth(userId as string, today),
      resolveWorkflowMode(userId as string),
    ]);
    // Daily trackers start on the running month; statement uploaders on the
    // latest statement month, as before.
    const defaultMonth = workflow.mode === "daily" && currentMonth ? currentMonth : latestMonth;
    const selectedMonth = (month as string | undefined) || defaultMonth || today.slice(0, 7);
    const explicitStart = typeof dateFrom === "string" && dateFrom
      ? new Date(`${dateFrom}T00:00:00`)
      : null;
    const explicitEnd = typeof dateTo === "string" && dateTo
      ? new Date(`${dateTo}T23:59:59`)
      : null;
    const fallbackRange = getRangeForQuery(range as string, selectedMonth);
    const start = explicitStart && !Number.isNaN(explicitStart.getTime())
      ? explicitStart
      : fallbackRange.start;
    const end = explicitEnd && !Number.isNaN(explicitEnd.getTime())
      ? explicitEnd
      : fallbackRange.end;

    const rawBaseTransactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        date: { gte: start, lte: end },
        reviewStatus: "reviewed",
      },
      include: LEDGER_INCLUDE,
      orderBy: { date: "asc" },
    });
    const baseTransactions = filterAnalyticsExcludedCategories(
      rawBaseTransactions,
      preferences,
    );

    // Filters on the Account model and its cards; "none" is rows without one.
    const categoryWhere = {
      ...(categoryId
        ? categoryId === "uncategorized"
          ? { categoryId: null }
          : { categoryId: categoryId as string }
        : {}),
      ...(typeof accountId === "string" && accountId
        ? { accountId: accountId === "none" ? null : accountId }
        : {}),
      ...(typeof cardId === "string" && cardId ? { cardId: cardId === "none" ? null : cardId } : {}),
    };
    const filtered = (rows: typeof rawBaseTransactions) => {
      const kept = filterAnalyticsExcludedCategories(rows, preferences);
      return merchantKey ? kept.filter((tx) => normalizeMerchant(tx).key === merchantKey) : kept;
    };

    // Every status: the waiting ones are split off below.
    const rawTransactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        date: { gte: start, lte: end },
        ...ANY_REVIEW,
        ...categoryWhere,
      },
      include: LEDGER_INCLUDE,
      orderBy: { date: "asc" },
    });
    // Reviewed entries make the report; the rest is waiting for review.
    const periodTransactions = filtered(rawTransactions);
    const transactions = periodTransactions.filter((tx) => tx.reviewStatus === "reviewed");
    const waitingTransactions = periodTransactions.filter((tx) => tx.reviewStatus !== "reviewed");

    // The period just before this one, for "vs previous period": the same
    // number of whole months when the range is month-aligned, else the same
    // number of days.
    const previousEnd = new Date(start.getTime() - 1);
    const dayAfterEnd = new Date(end.getTime() + 1000);
    const monthAligned = start.getDate() === 1 && dayAfterEnd.getDate() === 1;
    const monthSpan =
      (dayAfterEnd.getFullYear() - start.getFullYear()) * 12 + dayAfterEnd.getMonth() - start.getMonth();
    const previousStart = monthAligned && monthSpan > 0
      ? new Date(start.getFullYear(), start.getMonth() - monthSpan, 1)
      : new Date(previousEnd.getTime() - (end.getTime() - start.getTime()));
    const summary = summarizeTransactions(transactions);
    // A period that is still running (it contains today) is compared with
    // the same number of days of the previous one: the month so far against
    // last month to the same day.
    const startKey = localDayKey(start);
    const endKey = localDayKey(end);
    const partial = partialPeriod(startKey, endKey, today);
    const comparedEnd = partial
      ? (() => {
          const sameDay =
            monthAligned && monthSpan === 1
              ? sameDayIn(localDayKey(previousStart).slice(0, 7), Number(today.slice(8, 10)))
              : shiftDayKey(localDayKey(previousStart), partial.elapsedDays - 1);
          const [year, monthNumber, day] = sameDay.split("-").map(Number);
          const cutoff = new Date(year, monthNumber - 1, day, 23, 59, 59, 999);
          return cutoff < previousEnd ? cutoff : previousEnd;
        })()
      : previousEnd;
    // The whole previous period, for its line on the pace chart; the totals
    // compared count only up to comparedEnd.
    const previousPeriodTransactions = filtered(
      await prisma.transaction.findMany({
        where: {
          userId: userId as string,
          date: { gte: previousStart, lte: previousEnd },
          reviewStatus: "reviewed",
          ...categoryWhere,
        },
        include: LEDGER_INCLUDE,
      }),
    );
    const previousTransactions = previousPeriodTransactions.filter((tx) => tx.date <= comparedEnd);

    const byDay = interval ? interval === "day" : groupBy === "day";
    const seriesKeys = (from: Date, to: Date) =>
      byDay ? buildAnalyticsDailySeries(from, to) : buildMonthSeries(from, to);
    const timeSeries = buildFlowSeries(seriesKeys(start, end), transactions, byDay ? "day" : "month");
    const previousSeries = buildFlowSeries(
      seriesKeys(previousStart, previousEnd),
      previousPeriodTransactions,
      byDay ? "day" : "month",
    );

    const categoryBreakdown = buildAnalyticsCategoryBreakdown(transactions);
    const merchantBreakdown = buildMerchantBreakdown(transactions);
    const availableCategories = buildAnalyticsCategoryBreakdown(baseTransactions);
    const availableMerchants = buildMerchantBreakdown(baseTransactions);
    const getMetricValue = (item: { totalIn: number; totalOut: number }) => {
      if (metric === "income") return item.totalIn;
      if (metric === "net") return item.totalIn - item.totalOut;
      return item.totalOut;
    };
    const withMetricPercent = (items: Array<any>) => {
      const totalForPercent = items.reduce(
        (sum, item) => sum + Math.abs(getMetricValue(item)),
        0,
      );

      return items.map((item: any) => ({
        ...item,
        metricValue: getMetricValue(item),
        percentOfTotal: totalForPercent ? Math.round((Math.abs(getMetricValue(item)) / totalForPercent) * 1000) / 10 : 0,
      }));
    };
    const accountBreakdown = buildAccountBreakdown(transactions, "account");
    const cardBreakdown = buildAccountBreakdown(transactions, "card");
    const breakdown =
      groupBy === "merchant"
        ? merchantBreakdown
        : groupBy === "account"
          ? accountBreakdown
          : groupBy === "card"
            ? cardBreakdown
            : categoryBreakdown;

    res.json({
      selectedMonth,
      importedMonths: months,
      /** The running month, listed in importedMonths when it has transactions. */
      currentMonth,
      today,
      workflow,
      controls: {
        range,
        metric,
        groupBy,
        categoryId: categoryId || null,
        merchantKey: merchantKey || null,
        accountId: accountId || null,
        cardId: cardId || null,
      },
      /** `from` and `to` are the period's calendar days, as the apps should show them. */
      period: { start, end, from: startKey, to: endKey },
      /** Set while the period is still running: how far in. */
      partial,
      summary,
      /** Entries in the period (and filters) still waiting for review: not in the totals above. */
      waiting: summarizeWaitingRows(waitingTransactions),
      /** Reimbursable spending, apart from (or, with the setting, inside) the totals. */
      reimbursable: buildReimbursableSummary(transactions, preferences.countReimbursableAsOwn),
      previousPeriod: {
        start: previousStart,
        end: comparedEnd,
        /** True when only the same days of the previous period are counted. */
        sameDays: Boolean(partial),
        summary: summarizeTransactions(previousTransactions),
        /** The whole previous period by day (or month), like timeSeries: past comparedEnd too. */
        series: previousSeries,
      },
      chartSeries: groupBy === "category" || groupBy === "merchant" || groupBy === "account" || groupBy === "card"
        ? breakdown.map((item: any) => ({
            key: item.key,
            label: item.name,
            totalIn: item.totalIn,
            totalOut: item.totalOut,
            net: item.totalIn - item.totalOut,
            metricValue: getMetricValue(item),
            transactionCount: item.transactionCount,
            color: item.color || "#5750F1",
          }))
        : timeSeries,
      timeSeries,
      breakdown: withMetricPercent(breakdown),
      categoryBreakdown: withMetricPercent(categoryBreakdown),
      merchantBreakdown: withMetricPercent(merchantBreakdown),
      accountBreakdown: withMetricPercent(accountBreakdown),
      cardBreakdown: withMetricPercent(cardBreakdown),
      /** The reviewed entries, for Export CSV. */
      transactions: [...transactions].reverse().map(serializeForCard),
      categories: availableCategories.map((item) => ({ id: item.key, name: item.name, color: item.color })),
      merchants: availableMerchants.map((item) => ({ key: item.key, name: item.name })),
      accounts: buildAccountBreakdown(baseTransactions, "account").map((item) => ({ id: item.key, name: item.name, color: item.color })),
      cards: buildAccountBreakdown(baseTransactions, "card")
        .filter((item) => item.key !== "none")
        .map((item) => ({ id: item.key, name: item.name, color: item.color })),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/overview
 * All-time spending and pattern overview across imported data
 */
analyticsRouter.get("/overview", async (req: Request, res: Response) => {
  try {
    const { userId } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const today = await userToday(userId as string, req.query.today);
    const { allTransactions, importedMonthGroups, monthGroups, months, currentMonth } =
      await findLatestImportedMonth(userId as string, today);
    const categoryBreakdown = buildAnalyticsCategoryBreakdown(allTransactions);
    const merchantBreakdown = buildMerchantBreakdown(allTransactions);
    const monthsAscending = [...monthGroups].reverse();
    // The running month is in the trend "so far".
    const monthlyTrend = monthsAscending.slice(-12).map(([monthKey, monthTransactions]) => ({
      month: monthKey,
      ...summarizeTransactions(monthTransactions),
      partial: monthKey === currentMonth,
    }));
    const averageOut = allTransactions.length
      ? allTransactions.reduce((sum, tx) => sum + getAnalyticsEffectiveOut(tx), 0) / allTransactions.length
      : 0;
    const anomalies = allTransactions
      .filter((tx) => getAnalyticsEffectiveOut(tx) > Math.max(averageOut * 3, 250))
      .sort((a, b) => getAnalyticsEffectiveOut(b) - getAnalyticsEffectiveOut(a))
      .slice(0, 8)
      .map(serializeTransaction);

    res.json({
      importedMonths: months,
      currentMonth,
      summary: summarizeTransactions(allTransactions),
      monthlyTrend,
      topCategories: categoryBreakdown.slice(0, 8),
      topMerchants: merchantBreakdown.slice(0, 8),
      anomalies,
      hasTransactions: allTransactions.length > 0,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/insights
 * Opinionated insights for imported statement data
 */
analyticsRouter.get("/insights", async (req: Request, res: Response) => {
  try {
    const { userId, month } = req.query;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const today = await userToday(userId as string, req.query.today);
    const [{ allTransactions, waitingTransactions, importedMonthGroups, monthGroups, months, currentMonth, latestMonth }, workflow] =
      await Promise.all([findLatestImportedMonth(userId as string, today), resolveWorkflowMode(userId as string)]);
    const defaultMonth = workflow.mode === "daily" && currentMonth ? currentMonth : latestMonth;
    const selectedMonth = (month as string | undefined) || defaultMonth;
    const selectedTransactions = selectedMonth
      ? monthGroups.find(([monthKey]) => monthKey === selectedMonth)?.[1] || []
      : [];
    // While the selected month is running, earlier months count only up to
    // the same day, so "vs last month" compares like with like.
    const isPartial = !!selectedMonth && selectedMonth === currentMonth;
    const dayOfMonth = Number(today.slice(8, 10));
    const toSameDay = <T extends AnalyticsTransaction>([monthKey, monthTransactions]: [string, T[]]): [string, T[]] =>
      isPartial
        ? [monthKey, monthTransactions.filter((tx) => formatAnalyticsDayKey(tx.date) <= sameDayIn(monthKey, dayOfMonth))]
        : [monthKey, monthTransactions];
    const monthsAscending = [...monthGroups].reverse();
    const selectedIndex = monthsAscending.findIndex(([monthKey]) => monthKey === selectedMonth);
    const previousMonth = selectedIndex > 0 ? toSameDay(monthsAscending[selectedIndex - 1]) : null;
    const priorThree = selectedIndex > 0
      ? monthsAscending.slice(Math.max(0, selectedIndex - 3), selectedIndex).map(toSameDay)
      : [];
    const currentSummary = summarizeTransactions(selectedTransactions);
    const partial = isPartial && selectedMonth
      ? partialPeriod(`${selectedMonth}-01`, sameDayIn(selectedMonth, 31), today)
      : null;
    const previousSummary = previousMonth ? summarizeTransactions(previousMonth[1]) : null;
    const threeMonthAverage = priorThree.length
      ? priorThree.reduce((sum, [, monthTransactions]) => sum + summarizeTransactions(monthTransactions).totalOut, 0) / priorThree.length
      : null;

    // Every category with spending in either month, largest change first.
    const categoryChanges = buildCategoryChanges(selectedTransactions, previousMonth ? previousMonth[1] : null);

    const merchantBreakdown = buildMerchantBreakdown(selectedTransactions);
    // New merchants: not seen at all last month (the whole month, even while this one runs).
    const wholePreviousMonth = selectedIndex > 0 ? monthsAscending[selectedIndex - 1] : null;
    const previousMerchantKeys = new Set(wholePreviousMonth ? buildMerchantBreakdown(wholePreviousMonth[1]).map((item) => item.key) : []);
    const newMerchants = merchantBreakdown.filter((item) => !previousMerchantKeys.has(item.key)).slice(0, 8);
    const averageSelectedOut = selectedTransactions.length
      ? selectedTransactions.reduce((sum, tx) => sum + getAnalyticsEffectiveOut(tx), 0) / selectedTransactions.length
      : 0;
    const anomalies = selectedTransactions
      .filter((tx) => getAnalyticsEffectiveOut(tx) > Math.max(averageSelectedOut * 3, 250))
      .sort((a, b) => getAnalyticsEffectiveOut(b) - getAnalyticsEffectiveOut(a))
      .slice(0, 8)
      .map(serializeTransaction);
    // The month's largest entries, with what the Transactions list shows of each.
    const bigSpendings = selectedMonth ? buildBigSpendings(selectedTransactions, entriesBefore(allTransactions, selectedMonth)) : [];
    const bigSpendingRows = new Map(
      (await TransactionRepository.findListRowsByIds(userId as string, bigSpendings.map((entry) => entry.id))).map((row) => [row.id, row]),
    );

    res.json({
      selectedMonth,
      importedMonths: months,
      currentMonth,
      /** Set while the selected month is running; comparisons then use the same days of earlier months. */
      partial,
      /** The selected month's entries still waiting for review: not in the numbers here. */
      waiting: summarizeWaitingRows(
        selectedMonth ? waitingTransactions.filter((tx) => formatMonthKey(tx.date) === selectedMonth) : [],
      ),
      monthlySummary: {
        ...currentSummary,
        previousMonth: previousMonth ? previousMonth[0] : null,
        previousTotalOut: previousSummary?.totalOut || null,
        spendingDelta: previousSummary ? currentSummary.totalOut - previousSummary.totalOut : null,
        /** While the month runs, the average of the same days of these months; else of the whole months. */
        threeMonthAverage,
        threeMonthMonths: priorThree.map(([monthKey]) => monthKey),
        threeMonthDelta: threeMonthAverage !== null ? currentSummary.totalOut - threeMonthAverage : null,
        mainDrivers: categoryChanges.slice(0, 3),
      },
      merchantInsights: {
        topMerchants: merchantBreakdown.slice(0, 8),
        newMerchants,
      },
      categoryChanges,
      anomalies,
      /**
       * The month's largest entries, largest first: each as the Transactions
       * list has it, with `spent` (what it adds to the month's spending) and
       * its newMerchant and unusuallyLarge tags.
       */
      bigSpendings: bigSpendings.flatMap(({ id, amountOut, newMerchant, unusuallyLarge }) => {
        const row = bigSpendingRows.get(id);
        return row ? [{ ...row, spent: amountOut, newMerchant, unusuallyLarge }] : [];
      }),
      /** The same entries in the shape app builds before Big Spendings read ("Worth a look"). */
      worthALook: bigSpendings,
      hasTransactions: allTransactions.length > 0,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/monthly
 * Detailed analytics for selected month
 */
analyticsRouter.get("/monthly", async (req: Request, res: Response) => {
  try {
    const { userId, year, month } = req.query;
    if (!userId || !year || !month) {
      return res
        .status(400)
        .json({ error: "userId, year, and month are required" });
    }

    const yearNum = parseInt(year as string, 10);
    const monthNum = parseInt(month as string, 10);
    const startDate = new Date(yearNum, monthNum - 1, 1);
    const endDate = new Date(yearNum, monthNum, 0);
    endDate.setHours(23, 59, 59, 999);

    const preferences = await getAnalyticsPreferences(userId as string);
    const rawTransactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        date: { gte: startDate, lte: endDate },
      },
      include: { category: true, reimbursementRemainderCategory: true },
      orderBy: { date: "asc" },
    });
    const transactions = filterAnalyticsExcludedCategories(
      rawTransactions,
      preferences,
    );

    const totals = transactions.reduce(
      (acc, tx) => ({
        totalIn: acc.totalIn + getEffectiveIn(tx),
        totalOut: acc.totalOut + getEffectiveOut(tx),
      }),
      { totalIn: 0, totalOut: 0 },
    );

    const days = buildDailySeries(startDate, endDate);
    const seriesMap = new Map(
      days.map((day) => [day, { date: day, in: 0, out: 0 }]),
    );

    const categoryMap = new Map<
      string,
      { category: any; totalIn: number; totalOut: number }
    >();

    transactions.forEach((tx) => {
      const dayKey = formatDayKey(tx.date);
      const entry = seriesMap.get(dayKey);
      if (entry) {
        entry.in += getEffectiveIn(tx);
        entry.out += getEffectiveOut(tx);
      }

      const categoryId = tx.categoryId || "uncategorized";
      const category =
        tx.category ||
        (tx.categoryId
          ? null
          : { id: "uncategorized", name: "Uncategorized", color: "#9ca3af" });
      const current = categoryMap.get(categoryId) || {
        category,
        totalIn: 0,
        totalOut: 0,
      };
      current.totalIn += getEffectiveIn(tx);
      current.totalOut += getEffectiveOut(tx);
      categoryMap.set(categoryId, current);

      const rest = reimbursementRestBucket(tx);
      if (rest) {
        const restCurrent = categoryMap.get(rest.category.id) || {
          category: rest.category,
          totalIn: 0,
          totalOut: 0,
        };
        restCurrent.totalIn += rest.amount;
        categoryMap.set(rest.category.id, restCurrent);
      }
    });

    const categoryBreakdown = Array.from(categoryMap.values()).sort(
      (a, b) => b.totalOut - a.totalOut,
    );

    const trendMonths = 6;
    const trendStart = new Date(yearNum, monthNum - trendMonths, 1);
    const trendEnd = new Date(yearNum, monthNum, 0);
    trendEnd.setHours(23, 59, 59, 999);

    const rawTrendTransactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        date: { gte: trendStart, lte: trendEnd },
      },
      select: {
        date: true,
        categoryId: true,
        amountOut: true,
        linkage: true,
        reimbursableAmount: true,
      },
      orderBy: { date: "asc" },
    });
    const trendTransactions = filterAnalyticsExcludedCategories(
      rawTrendTransactions,
      preferences,
    );

    const trendSeries: Array<{ month: string; totalOut: number }> = [];
    for (let i = trendMonths - 1; i >= 0; i--) {
      const monthStart = new Date(yearNum, monthNum - 1 - i, 1);
      const monthEnd = new Date(yearNum, monthNum - i, 0);
      monthEnd.setHours(23, 59, 59, 999);

      const monthTx = trendTransactions.filter(
        (tx) => tx.date >= monthStart && tx.date <= monthEnd,
      );
      const totalOut = monthTx.reduce(
        (acc, tx) => acc + getEffectiveOut(tx),
        0,
      );
      trendSeries.push({
        month: `${monthStart.getFullYear()}-${String(
          monthStart.getMonth() + 1,
        ).padStart(2, "0")}`,
        totalOut,
      });
    }

    res.json({
      period: { year: yearNum, month: monthNum },
      totals: { ...totals, net: totals.totalIn - totals.totalOut },
      dailySeries: Array.from(seriesMap.values()),
      categoryBreakdown,
      trendSeries,
      transactions: transactions.map((tx) => ({
        id: tx.id,
        date: tx.date,
        description: tx.description,
        label: tx.label,
        amountIn: getEffectiveIn(tx),
        amountOut: getEffectiveOut(tx),
        category: tx.category
          ? { id: tx.category.id, name: tx.category.name, color: tx.category.color }
          : null,
      })),
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/monthly-summary
 * Get monthly spending summary
 */
analyticsRouter.get("/monthly-summary", async (req: Request, res: Response) => {
  try {
    const { userId, year, month } = req.query;

    if (!userId || !year || !month) {
      return res
        .status(400)
        .json({ error: "userId, year, and month are required" });
    }

    const startDate = new Date(
      parseInt(year as string),
      parseInt(month as string) - 1,
      1,
    );
    const endDate = new Date(
      parseInt(year as string),
      parseInt(month as string),
      0,
    );
    const preferences = await getAnalyticsPreferences(userId as string);
    const categoryExclusionWhere = buildCategoryExclusionWhere(
      preferences.excludedCategoryIds,
    );

    // Get category breakdown
    const categoryBreakdown = await prisma.transaction.groupBy({
      by: ["categoryId"],
      where: {
        userId: userId as string,
        ...categoryExclusionWhere,
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
      _sum: {
        amountIn: true,
        amountOut: true,
      },
    });

    // Get category details
    const categoryIds = categoryBreakdown
      .map((c: any) => c.categoryId)
      .filter((id: any): id is string => id !== null);

    const categories = await prisma.category.findMany({
      where: {
        id: { in: categoryIds },
      },
    });

    const categoryMap = new Map(categories.map((c: any) => [c.id, c]));

    // Format response
    const breakdown = categoryBreakdown.map((item: any) => ({
      category: item.categoryId ? categoryMap.get(item.categoryId) : null,
      totalIn: item._sum.amountIn?.toNumber() || 0,
      totalOut: item._sum.amountOut?.toNumber() || 0,
    }));

    // Replace raw totalOut with reimbursement-adjusted totalOut.
    // Prisma groupBy can't derive JSON-based linkage allocations in SQL directly.
    const monthlyTransactions = await prisma.transaction.findMany({
      where: {
        userId: userId as string,
        ...categoryExclusionWhere,
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
      select: {
        categoryId: true,
        amountOut: true,
        amountIn: true,
        linkage: true,
        reimbursableAmount: true,
        reimbursementRemainderCategory: { select: { id: true, name: true, color: true, icon: true } },
      },
    });

    const adjustedByCategory = new Map<string | null, { totalIn: number; totalOut: number }>();
    const restCategories = new Map<string, { id: string; name: string; color: string }>();
    for (const tx of asOwnSpending(monthlyTransactions, preferences.countReimbursableAsOwn)) {
      const key = tx.categoryId ?? null;
      const current = adjustedByCategory.get(key) || { totalIn: 0, totalOut: 0 };
      current.totalIn += getEffectiveIn(tx);
      current.totalOut += getEffectiveOut(tx);
      adjustedByCategory.set(key, current);

      const rest = reimbursementRestBucket(tx);
      if (rest) {
        const leftover = adjustedByCategory.get(rest.category.id) || {
          totalIn: 0,
          totalOut: 0,
        };
        leftover.totalIn += rest.amount;
        adjustedByCategory.set(rest.category.id, leftover);
        restCategories.set(rest.category.id, rest.category);
      }
    }

    for (const [id, category] of restCategories) {
      if (!breakdown.some((item: any) => item.category?.id === id))
        breakdown.push({ category: category as any, totalIn: 0, totalOut: 0 });
    }

    for (const item of breakdown) {
      const key = item.category?.id ?? null;
      const adjusted = adjustedByCategory.get(key) || { totalIn: 0, totalOut: 0 };
      item.totalIn = adjusted.totalIn;
      item.totalOut = adjusted.totalOut;
    }

    // Calculate totals
    const totals = breakdown.reduce(
      (acc: any, item: any) => ({
        totalIn: acc.totalIn + item.totalIn,
        totalOut: acc.totalOut + item.totalOut,
      }),
      { totalIn: 0, totalOut: 0 },
    );

    res.json({
      period: {
        year: parseInt(year as string),
        month: parseInt(month as string),
      },
      totals,
      breakdown,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/analytics/category-spending
 * Get spending by category over time
 */
analyticsRouter.get(
  "/category-spending",
  async (req: Request, res: Response) => {
    try {
      const { userId, dateFrom, dateTo, categoryId } = req.query;

      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const preferences = await getAnalyticsPreferences(userId as string);
      if (
        categoryId &&
        typeof categoryId === "string" &&
        preferences.excludedCategoryIds.includes(categoryId)
      ) {
        return res.json({ transactions: [] });
      }

      const where: any = {
        userId: userId as string,
        ...(categoryId ? {} : buildCategoryExclusionWhere(preferences.excludedCategoryIds)),
      };

      if (dateFrom && dateTo) {
        where.date = {
          gte: new Date(dateFrom as string),
          lte: new Date(dateTo as string),
        };
      }

      if (categoryId) {
        where.categoryId = categoryId;
      }

      const transactions = await prisma.transaction.findMany({
        where,
        include: {
          category: true,
        },
        orderBy: {
          date: "asc",
        },
      });

      res.json({
        transactions: asOwnSpending(transactions, preferences.countReimbursableAsOwn).map((tx) => ({
          ...tx,
          amountOut: getEffectiveOut(tx),
          rawAmountOut: toNumber(tx.amountOut),
        })),
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  },
);
