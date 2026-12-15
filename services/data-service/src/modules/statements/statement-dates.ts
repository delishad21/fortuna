/**
 * The statement dates parsers put on each row's metadata, read the same way
 * for every parser: a printed period (statementPeriodStart/End), the statement
 * date (statementDate, a card's closing date), or for a SimplyGo Transit
 * Statement the calendar month it covers. Parsers write dates as "2026-12-06"
 * or "22 Nov 2026".
 */
import { isTransitRow } from "../imports/reconcile-plan";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** A parser's date as YYYY-MM-DD, or null when it isn't one. */
export function statementDay(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value ?? "").trim();
  let year: number, month: number, date: number;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const longMatch = /^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?,?\s+(\d{4})$/.exec(text);
  if (isoMatch) [year, month, date] = [Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3])];
  else if (longMatch && MONTHS[longMatch[2].toLowerCase()])
    [year, month, date] = [Number(longMatch[3]), MONTHS[longMatch[2].toLowerCase()], Number(longMatch[1])];
  else return null;
  const parsed = new Date(Date.UTC(year, month - 1, date));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== date) return null;
  return parsed.toISOString().slice(0, 10);
}

export type StatementRow = { accountId: string | null; date: string; metadata?: unknown };

export type StatementSummary = {
  accountId: string;
  periodStart: string | null;
  periodEnd: string | null;
  statementDate: string | null;
  closingDate: string;
  basis: "printed_period" | "statement_date" | "rows";
  firstRowDate: string;
  lastRowDate: string;
  rowCount: number;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const monthEnd = (value: string) => {
  const [year, month] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
};

/** What one statement's rows say about the period it covers, per account. */
export function summarizeStatementRows(rows: StatementRow[]): StatementSummary[] {
  const byAccount = new Map<string, StatementRow[]>();
  for (const row of rows) {
    if (!row.accountId || !statementDay(row.date)) continue;
    const list = byAccount.get(row.accountId) ?? [];
    list.push(row);
    byAccount.set(row.accountId, list);
  }
  const summaries: StatementSummary[] = [];
  for (const [accountId, list] of byAccount) {
    const dates = list.map((row) => statementDay(row.date)!).sort();
    const firstRowDate = dates[0];
    const lastRowDate = dates[dates.length - 1];
    const latest = (key: string) =>
      list
        .map((row) => statementDay(record(row.metadata)[key]))
        .filter((value): value is string => !!value)
        .sort()
        .pop() ?? null;
    const earliest = (key: string) =>
      list
        .map((row) => statementDay(record(row.metadata)[key]))
        .filter((value): value is string => !!value)
        .sort()[0] ?? null;
    let periodStart = earliest("statementPeriodStart");
    let periodEnd = latest("statementPeriodEnd");
    const statementDate = latest("statementDate");
    // A SimplyGo Transit Statement covers a calendar month.
    if (!periodEnd && list.some(isTransitRow)) {
      periodStart = `${firstRowDate.slice(0, 8)}01`;
      periodEnd = monthEnd(firstRowDate);
    }
    summaries.push({
      accountId,
      periodStart,
      periodEnd,
      statementDate,
      closingDate: periodEnd ?? statementDate ?? lastRowDate,
      basis: periodEnd ? "printed_period" : statementDate ? "statement_date" : "rows",
      firstRowDate,
      lastRowDate,
      rowCount: list.length,
    });
  }
  return summaries;
}
