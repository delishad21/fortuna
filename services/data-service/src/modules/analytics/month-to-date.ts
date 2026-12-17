import {
  AnalyticsTransaction,
  buildAccountBreakdown,
  buildCategoryBreakdown,
  getAccountInfo,
  formatDayKey,
  getEffectiveIn,
  getEffectiveOut,
  shiftMonthKey,
} from "./analytics.utils";

/**
 * The running month: what is spent so far, against last month at the same
 * day. The dashboard, the analytics screens and the agent endpoint
 * (GET /api/agent/analytics/month-to-date) all use these numbers, so the
 * assistant and the apps agree. They count reviewed entries only; what is
 * still waiting for review is reported next to them (buildWaiting).
 *
 * Transaction dates are calendar days stored as midnight UTC, so every key
 * here is a plain "YYYY-MM-DD" and "today" is the user's calendar date.
 */

/**
 * The timezone "today" is taken in when the user hasn't chosen one (their
 * own is userTimeZone in lib/user-timezone.ts): Singapore.
 */
export const DEFAULT_TIME_ZONE = process.env.FORTUNA_TIME_ZONE || "Asia/Singapore";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Today's calendar date in the timezone, as YYYY-MM-DD. */
export const todayKey = (now = new Date(), timeZone = DEFAULT_TIME_ZONE) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};

/** A `today=YYYY-MM-DD` the client sent (its own calendar date), else today in the timezone. */
export const resolveToday = (value: unknown, now = new Date(), timeZone = DEFAULT_TIME_ZONE) => {
  if (typeof value === "string" && DAY_PATTERN.test(value)) {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value) return value;
  }
  return todayKey(now, timeZone);
};

export const daysInMonth = (monthKey: string) => {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Adds days to a YYYY-MM-DD key. */
export const shiftDayKey = (day: string, offset: number) => {
  const date = dayDate(day);
  date.setUTCDate(date.getUTCDate() + offset);
  return formatDayKey(date);
};

/** Monday of the week containing the day. */
export const weekStartKey = (day: string) => {
  const weekday = dayDate(day).getUTCDay();
  return shiftDayKey(day, -((weekday + 6) % 7));
};

/** The same day of the month in another month, clamped to that month's length (31 Mar → 28 Feb). */
export const sameDayIn = (monthKey: string, dayOfMonth: number) =>
  `${monthKey}-${String(Math.min(dayOfMonth, daysInMonth(monthKey))).padStart(2, "0")}`;

const round = (value: number) => Number(value.toFixed(2));

const sumOut = (transactions: AnalyticsTransaction[]) =>
  round(transactions.reduce((sum, tx) => sum + getEffectiveOut(tx), 0));

const sumIn = (transactions: AnalyticsTransaction[]) =>
  round(transactions.reduce((sum, tx) => sum + getEffectiveIn(tx), 0));

const between = (transactions: AnalyticsTransaction[], from: string, to: string) =>
  transactions.filter((tx) => {
    const day = formatDayKey(tx.date);
    return day >= from && day <= to;
  });

/**
 * How far a period that contains today has run. Null for periods entirely in
 * the past or the future.
 */
export const partialPeriod = (start: string, end: string, today: string) => {
  if (today < start || today > end) return null;
  const length = (from: string, to: string) => Math.round((dayDate(to).getTime() - dayDate(from).getTime()) / 86400000) + 1;
  return { asOf: today, elapsedDays: length(start, today), totalDays: length(start, end) };
};

/** Entries still waiting for review: how many, and what they spend. */
export const summarizeWaiting = (transactions: AnalyticsTransaction[]) => ({
  count: transactions.length,
  amountOut: sumOut(transactions),
});

/**
 * What is waiting for review today, this week and this month so far (the
 * month at the top level), from entries not reviewed yet.
 */
export const buildWaiting = (transactions: AnalyticsTransaction[], today: string) => {
  const month = summarizeWaiting(between(transactions, `${today.slice(0, 7)}-01`, today));
  return {
    ...month,
    today: summarizeWaiting(between(transactions, today, today)),
    week: summarizeWaiting(between(transactions, weekStartKey(today), today)),
  };
};

export type Waiting = ReturnType<typeof buildWaiting>;

/** What the dashboard's account cards show besides the money: the account's kind, card and next statement. */
export type AccountFacts = {
  /** savings | current | credit_card | other */
  type: string;
  /** The account's cards, oldest first. */
  cards: Array<{ id: string; last4: string }>;
  /** The statement closing expected next on or after today (YYYY-MM-DD), null with no statements yet. */
  statementCloses: string | null;
};

/**
 * One card per account with reviewed spending this month: what it spent, the
 * same days of last month, what still waits for review on it, the card digits (the card used most this month, else its first)
 * and when its statement closes. Largest spending first.
 */
export const buildAccountCards = (
  soFar: AnalyticsTransaction[],
  previousSoFar: AnalyticsTransaction[],
  waitingSoFar: AnalyticsTransaction[],
  facts: Map<string, AccountFacts> = new Map(),
) => {
  const spent = new Map(buildAccountBreakdown(soFar).map((item) => [item.key, item]));
  const previous = new Map(buildAccountBreakdown(previousSoFar).map((item) => [item.key, item]));
  const cardUse = new Map<string, number>();
  for (const tx of [...soFar, ...waitingSoFar]) if (tx.cardId) cardUse.set(tx.cardId, (cardUse.get(tx.cardId) ?? 0) + 1);
  return [...spent.values()]
    .filter((info) => info.totalOut > 0)
    .map((info) => {
      const key = info.key;
      const fact = facts.get(key);
      const cards = fact?.cards ?? [];
      const card = cards.reduce<(typeof cards)[number] | null>(
        (best, item) => (!best || (cardUse.get(item.id) ?? 0) > (cardUse.get(best.id) ?? 0) ? item : best),
        null,
      );
      const waitingRows = waitingSoFar.filter((tx) => getAccountInfo(tx).key === key);
      return {
        key,
        name: info.name,
        color: info.color,
        spent: round(info.totalOut),
        transactionCount: info.transactionCount,
        /** The same days of last month (1st to today's day). */
        previousSameDay: round(previous.get(key)?.totalOut ?? 0),
        waiting: summarizeWaiting(waitingRows),
        type: fact?.type ?? null,
        last4: card?.last4 ?? null,
        statementCloses: fact?.statementCloses ?? null,
      };
    })
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
};

/**
 * Month-to-date numbers from the transactions of this month and last month
 * (already filtered to what analytics counts: reviewed entries only).
 * `waiting` (entries still to review) and `accountFacts` only add to the
 * account cards.
 */
export const buildMonthToDate = (
  transactions: AnalyticsTransaction[],
  today: string,
  { waiting = [], accountFacts }: { waiting?: AnalyticsTransaction[]; accountFacts?: Map<string, AccountFacts> } = {},
) => {
  const month = today.slice(0, 7);
  const previousMonth = shiftMonthKey(month, -1);
  const dayOfMonth = Number(today.slice(8, 10));
  const totalDays = daysInMonth(month);
  const previousSameDay = sameDayIn(previousMonth, dayOfMonth);
  const previousEnd = `${previousMonth}-${String(daysInMonth(previousMonth)).padStart(2, "0")}`;
  const weekStart = weekStartKey(today);

  const soFar = between(transactions, `${month}-01`, today);
  const previousSoFar = between(transactions, `${previousMonth}-01`, previousSameDay);
  const previousWhole = between(transactions, `${previousMonth}-01`, previousEnd);
  const spent = sumOut(soFar);
  const previousSpentSameDay = sumOut(previousSoFar);

  const previousCategories = new Map(buildCategoryBreakdown(previousSoFar).map((item) => [item.key, item]));
  const previousWholeCategories = new Map(buildCategoryBreakdown(previousWhole).map((item) => [item.key, item]));
  const iconOf = new Map(
    transactions.map((tx) => [tx.categoryId || "uncategorized", tx.category?.icon ?? null] as const),
  );
  const categories = buildCategoryBreakdown(soFar)
    .filter((item) => item.totalOut > 0)
    .map((item) => ({
      key: item.key,
      name: item.name,
      color: item.color,
      icon: iconOf.get(item.key) ?? null,
      spent: round(item.totalOut),
      transactionCount: item.transactionCount,
      previousSameDay: round(previousCategories.get(item.key)?.totalOut || 0),
      previousTotal: round(previousWholeCategories.get(item.key)?.totalOut || 0),
    }));
  // Spending per account this month, for the dashboard's account cards.
  const accounts = buildAccountCards(soFar, previousSoFar, between(waiting, `${month}-01`, today), accountFacts);

  return {
    month,
    today,
    dayOfMonth,
    daysInMonth: totalDays,
    spent,
    income: sumIn(soFar),
    transactionCount: soFar.length,
    todaySpent: sumOut(between(transactions, today, today)),
    weekStart,
    weekSpent: sumOut(between(transactions, weekStart, today)),
    previous: {
      month: previousMonth,
      sameDay: previousSameDay,
      spentSameDay: previousSpentSameDay,
      spentTotal: sumOut(previousWhole),
      hasData: previousWhole.length > 0,
    },
    change: round(spent - previousSpentSameDay),
    categories,
    accounts,
  };
};

export type MonthToDate = ReturnType<typeof buildMonthToDate>;

/** First day buildMonthToDate needs: the 1st of last month (a week never starts earlier). */
export const monthToDateFrom = (today: string) => `${shiftMonthKey(today.slice(0, 7), -1)}-01`;
