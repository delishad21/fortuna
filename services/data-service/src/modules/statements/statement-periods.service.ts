/**
 * Statement periods in the database: recorded when a statement is committed,
 * and read back as each account's statements and cycle (statement-cycles.ts).
 */
import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import {
  cycleLabel,
  statementCycle,
  statementSpans,
  statementState,
  type StatementCycle,
  type StatementPeriodSpan,
  type StatementState,
  type StoredStatementPeriod,
} from "./statement-cycles";
import { summarizeStatementRows, type StatementRow, type StatementSummary } from "./statement-dates";

type Db = Prisma.TransactionClient | typeof prisma;

const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
const asDay = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);

export type StatementCycles = {
  spans: Map<string, StatementPeriodSpan[]>;
  cycles: Map<string, StatementCycle>;
};

/** The user's statement periods, oldest first. */
export async function loadStoredPeriods(db: Db, userId: string, accountIds?: string[]): Promise<StoredStatementPeriod[]> {
  const rows = await db.statementPeriod.findMany({
    where: { userId, ...(accountIds ? { accountId: { in: accountIds } } : {}) },
    select: {
      accountId: true,
      periodStart: true,
      closingDate: true,
      statementDate: true,
      basis: true,
      firstRowDate: true,
      lastRowDate: true,
    },
    orderBy: [{ accountId: "asc" }, { closingDate: "asc" }],
  });
  return rows.map((row) => ({
    accountId: row.accountId,
    periodStart: asDay(row.periodStart),
    closingDate: asDay(row.closingDate)!,
    statementDate: asDay(row.statementDate),
    basis: row.basis,
    firstRowDate: asDay(row.firstRowDate),
    lastRowDate: asDay(row.lastRowDate),
  }));
}

/** Each account's statements and cycle. */
export async function loadStatementCycles(db: Db, userId: string, accountIds?: string[]): Promise<StatementCycles> {
  const spans = statementSpans(await loadStoredPeriods(db, userId, accountIds));
  const cycles = new Map<string, StatementCycle>();
  for (const [accountId, list] of spans) {
    const cycle = statementCycle(accountId, list);
    if (cycle) cycles.set(accountId, cycle);
  }
  return { spans, cycles };
}

/** Where each entry stands against its account's statements. */
export function statementStates<T extends { accountId: string | null; date: Date | string; reconciled: boolean }>(
  entries: T[],
  cycles: StatementCycles,
): StatementState[] {
  return entries.map((entry) =>
    statementState(
      entry,
      entry.accountId ? cycles.spans.get(entry.accountId) : undefined,
      entry.accountId ? cycles.cycles.get(entry.accountId) : undefined,
    ),
  );
}

/** Adds `statementStatus` to transactions for the list and the entry detail. */
export async function attachStatementStatus<T extends { accountId: string | null; date: Date; reconciled: boolean }>(
  userId: string,
  transactions: T[],
): Promise<Array<T & { statementStatus: StatementState }>> {
  if (!transactions.length) return [];
  const accountIds = [...new Set(transactions.map((tx) => tx.accountId).filter((id): id is string => !!id))];
  const cycles = accountIds.length ? await loadStatementCycles(prisma, userId, accountIds) : { spans: new Map(), cycles: new Map() };
  const states = statementStates(transactions, cycles);
  return transactions.map((tx, index) => ({ ...tx, statementStatus: states[index] }));
}

/**
 * The period a statement being imported covers, per account: what its rows
 * say, with the start taken from the account's previous statement when the
 * statement doesn't print one.
 */
export async function draftStatementSpans(db: Db, userId: string, rows: StatementRow[]) {
  const summaries = summarizeStatementRows(rows);
  const result = new Map<string, StatementPeriodSpan & { summary: StatementSummary }>();
  if (!summaries.length) return result;
  const stored = await loadStoredPeriods(db, userId, summaries.map((summary) => summary.accountId));
  for (const summary of summaries) {
    const others = stored.filter(
      (period) => period.accountId === summary.accountId && period.closingDate !== summary.closingDate,
    );
    const spans = statementSpans([
      ...others,
      { accountId: summary.accountId, periodStart: summary.periodStart, closingDate: summary.closingDate, basis: summary.basis },
    ]).get(summary.accountId)!;
    const span = spans.find((item) => item.closing === summary.closingDate)!;
    result.set(summary.accountId, { ...span, summary });
  }
  return result;
}

/**
 * Records the period of a committed statement for each of its accounts. The
 * same statement imported again (the same account and closing date) widens
 * the stored one rather than adding a second.
 */
export async function recordStatementPeriods(
  db: Db,
  userId: string,
  rows: StatementRow[],
  source: { importBatchId?: string | null; draftId?: string | null; sourceFilename?: string | null; parserId?: string | null },
) {
  const summaries = summarizeStatementRows(rows);
  for (const summary of summaries) {
    const existing = await db.statementPeriod.findUnique({
      where: { accountId_closingDate: { accountId: summary.accountId, closingDate: asDate(summary.closingDate) } },
    });
    const data = {
      periodStart: summary.periodStart ? asDate(summary.periodStart) : existing?.periodStart ?? null,
      periodEnd: summary.periodEnd ? asDate(summary.periodEnd) : existing?.periodEnd ?? null,
      statementDate: summary.statementDate ? asDate(summary.statementDate) : existing?.statementDate ?? null,
      basis: summary.basis,
      firstRowDate: asDate(
        existing?.firstRowDate && asDay(existing.firstRowDate)! < summary.firstRowDate ? asDay(existing.firstRowDate)! : summary.firstRowDate,
      ),
      lastRowDate: asDate(
        existing?.lastRowDate && asDay(existing.lastRowDate)! > summary.lastRowDate ? asDay(existing.lastRowDate)! : summary.lastRowDate,
      ),
      rowCount: (existing?.rowCount ?? 0) + summary.rowCount,
      importBatchId: source.importBatchId ?? null,
      draftId: source.draftId ?? null,
      sourceFilename: source.sourceFilename ?? null,
      parserId: source.parserId ?? null,
    };
    if (existing) await db.statementPeriod.update({ where: { id: existing.id }, data });
    else
      await db.statementPeriod.create({
        data: { ...data, userId, accountId: summary.accountId, closingDate: asDate(summary.closingDate) },
      });
  }
  return summaries;
}

/** The cycle shown on an account: "Statement closes ~21st; next ~21 Dec". */
export function publicCycle(cycle: StatementCycle | undefined) {
  if (!cycle) return null;
  return {
    closingDay: cycle.closingDay,
    latestClosing: cycle.latestClosing,
    nextClosing: cycle.nextClosing,
    statements: cycle.statements,
    label: cycleLabel(cycle),
  };
}

/** Adds `statementCycle` (null for an account with no statements yet) to accounts. */
export async function attachStatementCycles<T extends { id: string }>(userId: string, accounts: T[]) {
  if (!accounts.length) return [] as Array<T & { statementCycle: ReturnType<typeof publicCycle> }>;
  const { cycles } = await loadStatementCycles(prisma, userId, accounts.map((account) => account.id));
  return accounts.map((account) => ({ ...account, statementCycle: publicCycle(cycles.get(account.id)) }));
}
