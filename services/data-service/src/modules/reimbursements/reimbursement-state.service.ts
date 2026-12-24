import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { EPSILON, money, toNumber } from "./links.core";
import { type ReimbursementState, noteMatcher, owedByKey, reimbursementState } from "./reimbursables.core";
import { linkedRows, savedLinks, shareLinesOf } from "./reimbursables.service";
import { SHARES_IN_ORDER, type ShareLine } from "./shares.core";

/**
 * Where expenses stand with reimbursement (reimbursementState), row by row:
 * for listing and filtering transactions, and for saying what an approval
 * card would change. The amounts come from the same share and link rules as
 * the Reimbursements tab.
 */

const day = (date: Date) => date.toISOString().slice(0, 10);

const stateSelect = {
  id: true,
  date: true,
  description: true,
  label: true,
  amountOut: true,
  currency: true,
  reviewStatus: true,
  reimbursable: true,
  reimbursableAmount: true,
  reimbursableNote: true,
  reimbursementResolvedAt: true,
  reimbursableShares: SHARES_IN_ORDER,
} satisfies Prisma.TransactionSelect;

export type ExpenseState = {
  id: string;
  date: string;
  description: string;
  label: string | null;
  currency: string;
  amountOut: number;
  toReview: boolean;
  state: ReimbursementState;
  marked: boolean;
  /** What is owed back in all (0 when not marked), what linked repayments cover and what is left. */
  owed: number;
  repaid: number;
  left: number;
  note: string | null;
  /** Who owes it, each with what they owe, have repaid and have left. */
  shares: ShareLine[];
};

async function statesWhere(userId: string, where: Prisma.TransactionWhereInput): Promise<ExpenseState[]> {
  const rows = await prisma.transaction.findMany({ where, select: stateSelect });
  const links = await savedLinks(userId, rows.map((row) => row.id));
  const shares = shareLinesOf(rows.filter((row) => row.reimbursable), links, await linkedRows(userId, links));
  const covered = new Map<string, number>();
  for (const link of links) covered.set(link.expenseId, (covered.get(link.expenseId) ?? 0) + link.amount);
  return rows.map((row) => {
    const owed = row.reimbursable ? money(toNumber(row.reimbursableAmount)) : 0;
    const repaid = money(covered.get(row.id) ?? 0);
    return {
      id: row.id,
      date: day(row.date),
      description: row.description,
      label: row.label,
      currency: row.currency,
      amountOut: money(toNumber(row.amountOut)),
      toReview: row.reviewStatus === "to_review",
      state: reimbursementState({ marked: row.reimbursable, owed, covered: repaid, resolved: !!row.reimbursementResolvedAt }),
      marked: row.reimbursable,
      owed,
      repaid,
      left: money(Math.max(owed - repaid, 0)),
      note: row.reimbursable ? row.reimbursableNote : null,
      shares: shares.get(row.id) ?? [],
    };
  });
}

/** The state of these expenses, by id; money in is left out. */
export async function expenseStates(userId: string, ids: string[]): Promise<Map<string, ExpenseState>> {
  if (!ids.length) return new Map();
  const states = await statesWhere(userId, { userId, id: { in: [...new Set(ids)] }, amountOut: { gt: 0 } });
  return new Map(states.map((state) => [state.id, state]));
}

const and = (base: Prisma.TransactionWhereInput, extra: Prisma.TransactionWhereInput): Prisma.TransactionWhereInput => ({
  ...base,
  AND: [...(Array.isArray(base.AND) ? base.AND : base.AND ? [base.AND] : []), extra],
});

/**
 * `base` narrowed to expenses in these states and, with owedBy, owed by that
 * person (null: marked with no one named). With a person the state is that of
 * their own share: a dinner Alice has paid her part of is repaid for Alice
 * while Bob's part is open. An unmarked expense names no one, so not_marked
 * can't be combined with owedBy.
 */
export async function narrowByReimbursement(
  userId: string,
  base: Prisma.TransactionWhereInput,
  filter: { states?: ReimbursementState[]; owedBy?: string | null },
): Promise<Prisma.TransactionWhereInput> {
  const { states, owedBy } = filter;
  if (!states && owedBy === undefined) return base;
  const alternatives: Prisma.TransactionWhereInput[] = [];
  if (states?.includes("not_marked"))
    alternatives.push({
      amountOut: { gt: 0 },
      reimbursable: false,
      reimbursementResolvedAt: null,
      reimbursementLinksAsExpense: { none: { reimbursementTransactionId: { not: null } } },
      // An internal transfer can't be owed back (ineligibleReason).
      OR: [{ linkage: { equals: Prisma.DbNull } }, { NOT: { linkage: { path: ["type"], equals: "internal" } } }],
    });
  if (!states || states.some((state) => state !== "not_marked")) {
    // Few rows are marked or paid back, so these are worked out row by row.
    const known = await statesWhere(
      userId,
      and(base, {
        amountOut: { gt: 0 },
        OR: [
          { reimbursable: true },
          { reimbursementResolvedAt: { not: null } },
          { reimbursementLinksAsExpense: { some: { reimbursementTransactionId: { not: null } } } },
        ],
      }),
    );
    const person = owedBy === undefined ? undefined : owedBy === null ? null : owedByKey(owedBy);
    const matches = known.filter((row) => {
      if (person === undefined) return !states || states.includes(row.state);
      return row.shares
        .filter((share) => (share.name ? owedByKey(share.name) : null) === person)
        .some((share) => !states || states.includes(reimbursementState({ marked: true, owed: share.owed, covered: share.repaid, resolved: row.state === "resolved" })));
    });
    alternatives.push({ id: { in: matches.map((row) => row.id) } });
  }
  return and(base, { OR: alternatives });
}

export type UnusedRepayment = {
  id: string;
  date: string;
  description: string;
  label: string | null;
  currency: string;
  amountIn: number;
  unused: number;
  /** The rest was given a category, or the repayment marked resolved, so Unused money in leaves it out. */
  setAside: boolean;
};

/**
 * Money this person paid back (its description or label names them) that no
 * link uses up, oldest first, from a day on. Wider than the tab's Unused
 * money in: a repayment whose rest was given a category or that was marked
 * resolved still counts, because it may have paid for something nobody linked.
 */
export async function unusedRepaymentsFrom(userId: string, name: string, since?: string): Promise<UnusedRepayment[]> {
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      amountIn: { gt: 0 },
      linkage: { path: ["type"], equals: "reimbursement" },
      ...(since ? { date: { gte: new Date(`${since}T00:00:00.000Z`) } } : {}),
    },
    select: { id: true, date: true, description: true, label: true, currency: true, amountIn: true, linkage: true, reimbursementRemainderCategoryId: true, reimbursementResolvedAt: true },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const names = noteMatcher(name);
  const theirs = rows.filter((row) => names(row.description, row.label) && !(row.linkage as { tripSync?: unknown } | null)?.tripSync);
  const used = new Map<string, number>();
  for (const link of await savedLinks(userId, theirs.map((row) => row.id)))
    used.set(link.reimbursementId, (used.get(link.reimbursementId) ?? 0) + link.amount);
  return theirs
    .map((row) => ({
      id: row.id,
      date: day(row.date),
      description: row.description,
      label: row.label,
      currency: row.currency,
      amountIn: money(toNumber(row.amountIn)),
      unused: money(toNumber(row.amountIn) - (used.get(row.id) ?? 0)),
      setAside: !!row.reimbursementRemainderCategoryId || !!row.reimbursementResolvedAt,
    }))
    .filter((row) => row.unused > EPSILON);
}

/** A repayment settles spending from about the last two months (a monthly settle-up, with some delay). */
const COVERS_DAYS = 62;

export type MayCover = UnusedRepayment & { name: string; rows: number; total: number };

/**
 * Earlier repayments with unused money that may already have paid for some of
 * these rows: dated on or after them, within two months, and big enough for
 * at least one. The nearest three per person.
 */
export async function repaymentsThatMayCover(
  userId: string,
  rows: Array<{ date: string; currency: string; shares: Array<{ name: string | null; owed: number }> }>,
): Promise<MayCover[]> {
  const people = new Map<string, string>();
  for (const share of rows.flatMap((row) => row.shares)) if (share.name) people.set(owedByKey(share.name), share.name);
  const found: MayCover[] = [];
  for (const [key, name] of people) {
    const theirs = rows.flatMap((row) =>
      row.shares.filter((share) => share.name && owedByKey(share.name) === key).map((share) => ({ date: row.date, currency: row.currency, owed: share.owed })),
    );
    const since = theirs.reduce((min, row) => (row.date < min ? row.date : min), theirs[0].date);
    const covering: MayCover[] = [];
    for (const repayment of await unusedRepaymentsFrom(userId, name, since)) {
      const from = day(new Date(Date.parse(`${repayment.date}T00:00:00Z`) - COVERS_DAYS * 86_400_000));
      const before = theirs.filter((row) => row.currency === repayment.currency && row.date <= repayment.date && row.date >= from);
      if (!before.some((row) => row.owed <= repayment.unused + EPSILON)) continue;
      covering.push({ ...repayment, name, rows: before.length, total: money(before.reduce((sum, row) => sum + row.owed, 0)) });
    }
    found.push(...covering.slice(0, 3));
  }
  return found;
}
