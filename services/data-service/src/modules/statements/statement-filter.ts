/**
 * The transaction list's statement filter: "waiting" lists entries waiting
 * for a statement not issued yet (dated after their account's latest imported
 * statement closed, or within the posting lag before it); "unreconciled"
 * lists the rest of the entries no statement has confirmed.
 */
import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { waitingAfter } from "./statement-cycles";
import { loadStatementCycles } from "./statement-periods.service";

export const STATEMENT_FILTERS = ["reconciled", "waiting", "unreconciled"] as const;
export type StatementFilter = (typeof STATEMENT_FILTERS)[number];

export const parseStatementFilter = (value: unknown): StatementFilter | undefined =>
  (STATEMENT_FILTERS as readonly string[]).includes(String(value)) ? (value as StatementFilter) : undefined;

export async function statementFilterWhere(userId: string, filter: StatementFilter): Promise<Prisma.TransactionWhereInput> {
  if (filter === "reconciled") return { reconciled: true };
  const { cycles } = await loadStatementCycles(prisma, userId);
  const waiting: Prisma.TransactionWhereInput[] = [...cycles.values()].map((cycle) => ({
    accountId: cycle.accountId,
    date: { gt: new Date(`${waitingAfter(cycle)}T23:59:59.999Z`) },
  }));
  if (filter === "waiting") return waiting.length ? { reconciled: false, OR: waiting } : { id: { in: [] } };
  return waiting.length ? { reconciled: false, NOT: { OR: waiting } } : { reconciled: false };
}
