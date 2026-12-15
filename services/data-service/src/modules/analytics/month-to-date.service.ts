import prisma from "../../lib/prisma";
import { asOwnSpending, buildReimbursableSummary } from "./analytics.utils";
import { buildMonthToDate, buildWaiting, dayDate, monthToDateFrom } from "./month-to-date";

export const WORKFLOW_MODES = ["daily", "statements"] as const;
export type WorkflowMode = (typeof WORKFLOW_MODES)[number];

export const isWorkflowMode = (value: unknown): value is WorkflowMode =>
  typeof value === "string" && (WORKFLOW_MODES as readonly string[]).includes(value);

const excludedIds = (value: unknown) =>
  new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);

/**
 * How the user mainly works. Until they choose, someone with assistant
 * entries tracks daily and everyone else uploads statements. It only changes
 * what the apps show first.
 */
export async function resolveWorkflowMode(userId: string): Promise<{ mode: WorkflowMode; chosen: boolean }> {
  const settings = await prisma.userSettings.findUnique({ where: { userId }, select: { workflowMode: true } });
  if (isWorkflowMode(settings?.workflowMode)) return { mode: settings.workflowMode, chosen: true };
  const assistant = await prisma.transaction.findFirst({
    where: { userId, entrySource: "assistant" },
    select: { id: true },
  });
  return { mode: assistant ? "daily" : "statements", chosen: false };
}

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
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { currency: true, analyticsExcludedCategoryIds: true, analyticsCountReimbursable: true },
  });
  const currency = settings?.currency || "SGD";
  const countsAsOwn = settings?.analyticsCountReimbursable ?? false;
  const excluded = excludedIds(settings?.analyticsExcludedCategoryIds);
  const transactions = await prisma.transaction.findMany({
    where: {
      userId,
      currency,
      date: { gte: dayDate(monthToDateFrom(today)), lte: new Date(`${today}T23:59:59.999Z`) },
    },
    include: { category: true },
  });
  const counted = asOwnSpending(
    transactions.filter((tx) => !tx.categoryId || !excluded.has(tx.categoryId)),
    countsAsOwn,
  );
  const kept = counted.filter((tx) => tx.reviewStatus === "reviewed");
  const monthStart = `${today.slice(0, 7)}-01`;
  return {
    currency,
    ...buildMonthToDate(kept, today),
    waiting: buildWaiting(
      counted.filter((tx) => tx.reviewStatus !== "reviewed"),
      today,
    ),
    reimbursable: buildReimbursableSummary(
      kept.filter((tx) => tx.date.toISOString().slice(0, 10) >= monthStart),
      countsAsOwn,
    ),
  };
}
