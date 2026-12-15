/**
 * Statement cycles: banks close statements on their own days (Maribank around
 * the 21st, PayLah the 22nd, UOB and Citi the 6th, DBS at month end), not on
 * calendar months. From the statements imported for an account (the
 * statement_periods table) this works out:
 * - the period each statement covers: the printed one when the parser read it,
 *   else from the day after the previous statement closed (or a month before
 *   its closing date) to its closing date;
 * - the account's usual closing day and the next closing expected;
 * - where a logged entry stands: confirmed by a statement, waiting for one not
 *   issued yet, or missing from an imported statement it should be on;
 * - statements that should have been imported by now.
 * Dates are calendar days, YYYY-MM-DD. Everything here is pure.
 */
import { RECONCILE_LAG_DAYS } from "../duplicates/reconcile-scoring";

/** A statement more than this long after the previous one leaves a gap: one in between wasn't imported. */
export const MAX_CYCLE_DAYS = 45;
/** A statement this many days past its expected closing date and still not imported is overdue. */
export const OVERDUE_GRACE_DAYS = 10;
/** How many recent statements the usual closing day is taken from. */
const CYCLE_SAMPLE = 12;

export type StoredStatementPeriod = {
  accountId: string;
  periodStart: string | null;
  closingDate: string;
  statementDate?: string | null;
  basis: string;
  firstRowDate?: string | null;
  lastRowDate?: string | null;
};

export type StatementPeriodSpan = {
  accountId: string;
  /** The first day it covers. */
  start: string;
  /** The day it closes: the last day it covers. */
  closing: string;
  basis: string;
};

/** "end" closes on the last day of the month; a number on that day (the last day in shorter months). */
export type ClosingDay = number | "end";

export type StatementCycle = {
  accountId: string;
  closingDay: ClosingDay;
  latestClosing: string;
  /** The closing after the latest imported statement's. */
  nextClosing: string;
  statements: number;
};

export type StatementState =
  /** A statement has confirmed it. */
  | { state: "reconciled" }
  /** Dated after the latest imported statement closed, or so close before it that it may post on the next one. */
  | { state: "waiting"; expectedClosing: string }
  /** Dated inside an imported statement's period (with time to post) and not matched. */
  | { state: "missing"; statementStart: string; statementClosing: string }
  /** Not reconciled, and no imported statement covers its date (or the account has none). */
  | { state: "unreconciled" };

const MS_PER_DAY = 86_400_000;
const day = (value: string | Date) => (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
const parts = (value: string) => {
  const [year, month, date] = value.split("-").map(Number);
  return { year, month, date };
};
const iso = (year: number, month: number, date: number) =>
  new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export const addDays = (value: string, days: number) =>
  new Date(Date.parse(`${day(value)}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${day(to)}T00:00:00Z`) - Date.parse(`${day(from)}T00:00:00Z`)) / MS_PER_DAY);
const isMonthEnd = (value: string) => {
  const { year, month, date } = parts(value);
  return date === daysInMonth(year, month);
};

/** The closing date a cycle gives in a month. */
export function closingIn(year: number, month: number, closingDay: ClosingDay) {
  // Months roll over: month 13 is January of the next year.
  const normalised = new Date(Date.UTC(year, month - 1, 1));
  const y = normalised.getUTCFullYear();
  const m = normalised.getUTCMonth() + 1;
  const last = daysInMonth(y, m);
  return iso(y, m, closingDay === "end" ? last : Math.min(closingDay, last));
}

/** The first closing date of the cycle on or after a day. */
export function closingOnOrAfter(value: string, closingDay: ClosingDay) {
  const { year, month } = parts(day(value));
  const thisMonth = closingIn(year, month, closingDay);
  return thisMonth >= day(value) ? thisMonth : closingIn(year, month + 1, closingDay);
}

/** The first closing date of the cycle after a day. */
export const closingAfter = (value: string, closingDay: ClosingDay) => closingOnOrAfter(addDays(value, 1), closingDay);

/**
 * The usual closing day from a run of closing dates: the day (or month end)
 * that gives the most of them exactly, then the most within a few days (a
 * statement dated on the next working day). Ties go to the latest statement's.
 */
export function usualClosingDay(closings: string[]): ClosingDay | null {
  const sample = [...new Set(closings.map(day))].sort().slice(-CYCLE_SAMPLE);
  if (!sample.length) return null;
  const candidates = new Set<ClosingDay>();
  for (const closing of sample) {
    const { date } = parts(closing);
    candidates.add(isMonthEnd(closing) || date === 31 ? "end" : date);
  }
  const latest = sample[sample.length - 1];
  let best: { closingDay: ClosingDay; exact: number; near: number; latest: boolean } | null = null;
  for (const closingDay of candidates) {
    let exact = 0;
    let near = 0;
    for (const closing of sample) {
      const { year, month } = parts(closing);
      const expected = closingIn(year, month, closingDay);
      if (expected === closing) exact += 1;
      else if (Math.abs(daysBetween(expected, closing)) <= 3) near += 1;
    }
    const { year, month } = parts(latest);
    const score = { closingDay, exact, near, latest: closingIn(year, month, closingDay) === latest };
    if (
      !best ||
      score.exact > best.exact ||
      (score.exact === best.exact && score.near > best.near) ||
      (score.exact === best.exact && score.near === best.near && score.latest && !best.latest)
    )
      best = score;
  }
  return best?.closingDay ?? null;
}

/** Each account's statements, oldest first, with the period each covers. */
export function statementSpans(periods: StoredStatementPeriod[]) {
  const byAccount = new Map<string, StoredStatementPeriod[]>();
  for (const period of periods) {
    const list = byAccount.get(period.accountId) ?? [];
    list.push(period);
    byAccount.set(period.accountId, list);
  }
  const spans = new Map<string, StatementPeriodSpan[]>();
  for (const [accountId, list] of byAccount) {
    const sorted = [...list].sort((a, b) => day(a.closingDate).localeCompare(day(b.closingDate)));
    const result: StatementPeriodSpan[] = [];
    sorted.forEach((period, index) => {
      const closing = day(period.closingDate);
      const previous = index > 0 ? day(sorted[index - 1].closingDate) : null;
      let start: string;
      if (period.periodStart) start = day(period.periodStart);
      else if (previous && daysBetween(previous, closing) <= MAX_CYCLE_DAYS) start = addDays(previous, 1);
      else if (isMonthEnd(closing)) start = `${closing.slice(0, 8)}01`;
      else {
        // A month before it closed: the day after the same date last month.
        const { year, month, date } = parts(closing);
        start = addDays(closingIn(year, month - 1, date), 1);
      }
      if (start > closing) start = closing;
      result.push({ accountId, start, closing, basis: period.basis });
    });
    spans.set(accountId, result);
  }
  return spans;
}

/** The account's cycle, from its statements; null without any. */
export function statementCycle(accountId: string, spans: StatementPeriodSpan[]): StatementCycle | null {
  if (!spans.length) return null;
  const closings = spans.map((span) => span.closing);
  const closingDay = usualClosingDay(closings)!;
  const latestClosing = closings[closings.length - 1];
  return {
    accountId,
    closingDay,
    latestClosing,
    nextClosing: closingAfter(latestClosing, closingDay),
    statements: spans.length,
  };
}

/**
 * Where an entry stands. An entry posts on a statement up to the lag after
 * its date, so one dated within the lag before the latest closing may still
 * be on the next statement: it waits, like one dated after the closing.
 */
export function statementState(
  entry: { date: string | Date; reconciled: boolean },
  spans: StatementPeriodSpan[] | undefined,
  cycle: StatementCycle | null | undefined,
  lagDays = RECONCILE_LAG_DAYS,
): StatementState {
  if (entry.reconciled) return { state: "reconciled" };
  if (!spans?.length || !cycle) return { state: "unreconciled" };
  const date = day(entry.date);
  if (addDays(date, lagDays) > cycle.latestClosing)
    return {
      state: "waiting",
      expectedClosing: date > cycle.latestClosing ? closingOnOrAfter(date, cycle.closingDay) : cycle.nextClosing,
    };
  const covering = spans.find((span) => span.start <= date && date <= span.closing);
  return covering
    ? { state: "missing", statementStart: covering.start, statementClosing: covering.closing }
    : { state: "unreconciled" };
}

/** Entries dated after this day are waiting for the account's next statement. */
export const waitingAfter = (cycle: StatementCycle, lagDays = RECONCILE_LAG_DAYS) => addDays(cycle.latestClosing, -lagDays);

/**
 * The statement an account is overdue for: today is past its expected closing
 * plus the grace period. Null when it isn't, or when nothing logged waits for it.
 */
export function overdueStatement(cycle: StatementCycle, today: string, waitingEntries: number, graceDays = OVERDUE_GRACE_DAYS) {
  if (waitingEntries <= 0) return null;
  if (daysBetween(cycle.nextClosing, today) <= graceDays) return null;
  return { expectedClosing: cycle.nextClosing, daysLate: daysBetween(cycle.nextClosing, today) };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Dec" */
export const shortDate = (value: string) => {
  const { month, date } = parts(day(value));
  return `${date} ${MONTHS[month - 1]}`;
};
const ordinal = (value: number) => {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
};

/** "Statement closes ~21st; next ~21 Dec" */
export function cycleLabel(cycle: Pick<StatementCycle, "closingDay" | "nextClosing">) {
  const closes = cycle.closingDay === "end" ? "at month end" : `~${ordinal(cycle.closingDay)}`;
  return `Statement closes ${closes}; next ~${shortDate(cycle.nextClosing)}`;
}
