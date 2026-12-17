import prisma from "../../lib/prisma";
import { ANY_REVIEW } from "../../lib/ledger-scope";
import { asOwnSpending, buildReimbursableSummary, getEffectiveOut } from "./analytics.utils";
import { buildMonthToDate, buildWaiting, dayDate, monthToDateFrom, type AccountFacts } from "./month-to-date";
import { loadStatementCycles } from "../statements/statement-periods.service";
import { closingOnOrAfter } from "../statements/statement-cycles";
import { categoriesLeftOutOfSpending } from "./spending-categories";

export const WORKFLOW_MODES = ["daily", "statements"] as const;
export type WorkflowMode = (typeof WORKFLOW_MODES)[number];

export const isWorkflowMode = (value: unknown): value is WorkflowMode =>
  typeof value === "string" && (WORKFLOW_MODES as readonly string[]).includes(value);

/**
 * How the user mainly works. Until they choose, someone with assistant
 * entries tracks daily and everyone else uploads statements. It only changes
 * what the apps show first.
 */
export async function resolveWorkflowMode(userId: string): Promise<{ mode: WorkflowMode; chosen: boolean }> {
  const settings = await prisma.userSettings.findUnique({ where: { userId }, select: { workflowMode: true } });
  if (isWorkflowMode(settings?.workflowMode)) return { mode: settings.workflowMode, chosen: true };
  const assistant = await prisma.transaction.findFirst({
    where: { userId, entrySource: "assistant", ...ANY_REVIEW },
    select: { id: true },
  });
  return { mode: assistant ? "daily" : "statements", chosen: false };
}

/**
 * What counts as the user's own spending, as the dashboard and the agent's
 * spending figures count it: their own currency only, the categories they
 * keep out of spending left out, and reimbursable spending apart unless they
 * count it as their own (asOwnSpending). getEffectiveOut takes off what was
 * paid back or is owed, and internal transfers count as nothing.
 */
export async function ownSpendingRules(userId: string) {
  const [settings, excluded] = await Promise.all([
    prisma.userSettings.findUnique({ where: { userId }, select: { currency: true, analyticsCountReimbursable: true } }),
    categoriesLeftOutOfSpending(userId),
  ]);
  return {
    currency: settings?.currency || "SGD",
    countsAsOwn: settings?.analyticsCountReimbursable ?? false,
    excluded: new Set(excluded),
  };
}

/**
 * The user's own spending on a set of rows (ownSpendingRules), e.g. the
 * Transactions list's "your spending", which then matches an account's
 * figure on the dashboard for the same account and days.
 */
export function sumOwnSpending<T extends AnalyticsRow>(rows: T[], rules: Awaited<ReturnType<typeof ownSpendingRules>>) {
  const counted = asOwnSpending(
    rows.filter((tx) => (!tx.currency || tx.currency === rules.currency) && (!tx.categoryId || !rules.excluded.has(tx.categoryId))),
    rules.countsAsOwn,
  );
  return Number(counted.reduce((sum, tx) => sum + getEffectiveOut(tx), 0).toFixed(2));
}

type AnalyticsRow = Parameters<typeof getEffectiveOut>[0] & {
  currency?: string | null;
  categoryId?: string | null;
  category?: { name: string } | null;
};

/**
 * Month-to-date numbers for the user (see buildMonthToDate). One currency,
 * the user's own, the categories they keep out of analytics left out, and
 * reimbursable spending apart unless they count it as their own: the same
 * rules as GET /api/agent/analytics/spending, so the assistant's answers
 * match the dashboard. Only reviewed entries count; `waiting` is what the
 * entries still to review spend (today, this week and the month so far).
 * `reimbursable` is the month so far for other people.
 */
export async function loadMonthToDate(userId: string, today: string) {
  const { currency, countsAsOwn, excluded } = await ownSpendingRules(userId);
  // Every status: what waits for review is split off below.
  const transactions = await prisma.transaction.findMany({
    where: {
      userId,
      ...ANY_REVIEW,
      currency,
      date: { gte: dayDate(monthToDateFrom(today)), lte: new Date(`${today}T23:59:59.999Z`) },
    },
    include: { category: true, account: { select: { id: true, name: true, color: true } } },
  });
  const counted = asOwnSpending(
    transactions.filter((tx) => !tx.categoryId || !excluded.has(tx.categoryId)),
    countsAsOwn,
  );
  const kept = counted.filter((tx) => tx.reviewStatus === "reviewed");
  const waiting = counted.filter((tx) => tx.reviewStatus !== "reviewed");
  const monthStart = `${today.slice(0, 7)}-01`;
  const accountFacts = await loadAccountFacts(
    userId,
    [...new Set(transactions.map((tx) => tx.accountId).filter((id): id is string => !!id))],
    today,
  );
  return {
    currency,
    ...buildMonthToDate(kept, today, { waiting, accountFacts }),
    waiting: buildWaiting(waiting, today),
    reimbursable: buildReimbursableSummary(
      kept.filter((tx) => tx.date.toISOString().slice(0, 10) >= monthStart),
      countsAsOwn,
    ),
  };
}

/**
 * The account cards' facts for these accounts: the type, the cards (oldest
 * first) and the statement closing expected next, on or after today (the
 * cycle's next closing, or the one after today when that is already past).
 */
async function loadAccountFacts(userId: string, accountIds: string[], today: string) {
  const facts = new Map<string, AccountFacts>();
  if (!accountIds.length) return facts;
  const [accounts, { cycles }] = await Promise.all([
    prisma.financialAccount.findMany({
      where: { userId, id: { in: accountIds } },
      select: { id: true, type: true, cards: { select: { id: true, last4: true }, orderBy: { createdAt: "asc" } } },
    }),
    loadStatementCycles(prisma, userId, accountIds),
  ]);
  for (const account of accounts) {
    const cycle = cycles.get(account.id);
    facts.set(account.id, {
      type: account.type,
      cards: account.cards,
      statementCloses: cycle ? (cycle.nextClosing >= today ? cycle.nextClosing : closingOnOrAfter(today, cycle.closingDay)) : null,
    });
  }
  return facts;
}
