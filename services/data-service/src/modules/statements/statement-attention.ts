/**
 * What the daily dashboard says about statements: entries an imported
 * statement should show but doesn't (grouped by account and statement),
 * statements that are overdue, and how many entries are simply waiting for a
 * statement not issued yet. Accounts with no statement imported yet are left
 * to the caller, which keeps the calendar-month rule for them.
 */
import prisma from "../../lib/prisma";
import { overdueStatement, shortDate } from "./statement-cycles";
import { loadStatementCycles, statementStates } from "./statement-periods.service";

type Entry = { id: string; date: Date; accountId: string | null; reconciled: boolean };

export async function statementAttention(userId: string, unreconciled: Entry[], today: string) {
  const [cycles, accounts] = await Promise.all([
    loadStatementCycles(prisma, userId),
    prisma.financialAccount.findMany({
      where: { userId },
      select: { id: true, name: true, color: true, archived: true },
    }),
  ]);
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const states = statementStates(unreconciled, cycles);

  const withoutStatements: Entry[] = [];
  const missing = new Map<string, { accountId: string; statementStart: string; statementClosing: string; count: number }>();
  const waitingByAccount = new Map<string, number>();
  let waiting = 0;
  unreconciled.forEach((entry, index) => {
    const state = states[index];
    if (!entry.accountId || !cycles.cycles.has(entry.accountId)) withoutStatements.push(entry);
    else if (state.state === "waiting") {
      waiting += 1;
      waitingByAccount.set(entry.accountId, (waitingByAccount.get(entry.accountId) ?? 0) + 1);
    } else if (state.state === "missing") {
      const key = `${entry.accountId}:${state.statementClosing}`;
      const group = missing.get(key) ?? {
        accountId: entry.accountId,
        statementStart: state.statementStart,
        statementClosing: state.statementClosing,
        count: 0,
      };
      group.count += 1;
      missing.set(key, group);
    }
  });

  const account = (accountId: string) => ({
    accountName: accountById.get(accountId)?.name ?? "Account",
    color: accountById.get(accountId)?.color ?? null,
  });
  const groups = [...missing.values()]
    .sort((a, b) => b.statementClosing.localeCompare(a.statementClosing) || a.accountId.localeCompare(b.accountId))
    .map((group) => ({
      ...group,
      ...account(group.accountId),
      label: `${account(group.accountId).accountName} statement closing ${shortDate(group.statementClosing)}`,
    }));
  const overdue = [...cycles.cycles.values()]
    .filter((cycle) => !accountById.get(cycle.accountId)?.archived)
    .flatMap((cycle) => {
      const waitingEntries = waitingByAccount.get(cycle.accountId) ?? 0;
      const late = overdueStatement(cycle, today, waitingEntries);
      if (!late) return [];
      const { accountName, color } = account(cycle.accountId);
      return [
        {
          accountId: cycle.accountId,
          accountName,
          color,
          ...late,
          waiting: waitingEntries,
          label: `${accountName} statement due ~${shortDate(late.expectedClosing)} not imported yet`,
        },
      ];
    })
    .sort((a, b) => a.expectedClosing.localeCompare(b.expectedClosing));

  return {
    withoutStatements,
    notOnStatement: { count: groups.reduce((sum, group) => sum + group.count, 0), groups },
    overdue,
    waiting: { count: waiting },
  };
}
