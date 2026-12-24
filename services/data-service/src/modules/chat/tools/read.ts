import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { ChatError } from "../contracts";
import { ledgerRowsSql } from "../../../lib/ledger-scope";
import { withDatabase } from "../../../lib/database-context";
import { REIMBURSEMENT_STATES } from "../../reimbursements/reimbursables.core";
import {
  type ExpenseState,
  expenseStates,
  narrowByReimbursement,
} from "../../reimbursements/reimbursement-state.service";
export const rangeFields = {
  dateFrom: z.string().datetime({ offset: true }),
  dateTo: z.string().datetime({ offset: true }),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  accountIdentifier: z.string().max(120).optional(),
  categoryId: z.string().max(128).optional(),
  search: z.string().max(120).optional(),
  includeInternal: z.boolean().default(false),
  /** Only these transactions (e.g. the ones a trip gap report names). */
  transactionIds: z.array(z.string().min(1).max(128)).min(1).max(200).optional(),
};
export const summarySchema = z
  .object({
    ...rangeFields,
    groupBy: z
      .enum(["currency", "category", "merchant", "account", "day"])
      .default("currency"),
  })
  .strict()
  .refine(
    (v) =>
      new Date(v.dateTo) > new Date(v.dateFrom) &&
      new Date(v.dateTo).getTime() - new Date(v.dateFrom).getTime() <=
        366 * 10 * 86400000,
    "Choose a date range of at most ten years",
  );
/** Which expenses, by where they stand with being paid back and who owes them. */
export const reimbursementFields = {
  reimbursement: z.array(z.enum(REIMBURSEMENT_STATES)).min(1).optional(),
  /** A person's name; null for marked expenses with no one named. */
  owedBy: z.string().trim().min(1).max(80).nullable().optional(),
};
export const reimbursementFilterProperties = {
  reimbursement: {
    type: "array",
    items: { enum: REIMBURSEMENT_STATES },
    description:
      "Only expenses in these states. Not paid back yet: open + partly_repaid (marked as owed). not_marked: nobody owes it and no repayment is linked. resolved: closed by hand",
  },
  owedBy: {
    type: ["string", "null"],
    description:
      "Only expenses this person owes; the state is then of their share. null: marked, no one named. Not with not_marked: use search",
  },
};
export const transactionsSchema = z
  .object({
    ...rangeFields,
    ...reimbursementFields,
    offset: z.number().int().min(0).max(100000).default(0),
    limit: z.number().int().min(1).max(100).default(30),
  })
  .strict();
/** What a listed expense says about being paid back; nothing for money in and internal transfers. */
function reimbursementView(
  row: { linkage: Prisma.JsonValue },
  state?: ExpenseState,
) {
  const type = (row.linkage as { type?: string } | null)?.type;
  if (!state || type === "internal") return undefined;
  if (!state.marked) return { state: state.state };
  return {
    state: state.state,
    owed: state.owed,
    repaid: state.repaid,
    left: state.left,
    shares: state.shares.map(({ id, name, owed, repaid, left }) => ({
      shareId: id,
      name,
      owed,
      repaid,
      left,
    })),
  };
}
export class ReadTools {
  constructor(private db: PrismaClient) {}
  private async assertFilters(
    userId: string,
    filters: { categoryId?: string; accountIdentifier?: string },
  ) {
    if (
      filters.categoryId &&
      !(await this.db.category.findFirst({
        where: { id: filters.categoryId, userId },
      }))
    )
      throw new ChatError(404, "Category not found");
    if (
      filters.accountIdentifier &&
      !(await this.db.accountIdentifier.findFirst({
        where: { accountIdentifier: filters.accountIdentifier, userId },
      }))
    )
      throw new ChatError(404, "Account not found");
  }
  async summary(userId: string, raw: unknown) {
    const filters = summarySchema.parse(raw);
    await this.assertFilters(userId, filters);
    const groups = {
      currency: Prisma.sql`COALESCE(t.currency,'SGD')`,
      category: Prisma.sql`COALESCE(c.name,'Uncategorized')`,
      merchant: Prisma.sql`COALESCE(NULLIF(t.label,''),t.description)`,
      account: Prisma.sql`COALESCE(t.account_number,'Unassigned')`,
      day: Prisma.sql`TO_CHAR(t.date AT TIME ZONE 'UTC','YYYY-MM-DD')`,
    };
    const grouping = groups[filters.groupBy];
    const rows = await this.db.$queryRaw<
      Array<{
        group: string;
        currency: string;
        expense: Prisma.Decimal;
        income: Prisma.Decimal;
        unallocated: Prisma.Decimal;
        count: bigint;
      }>
    >`
   SELECT ${grouping} AS "group", COALESCE(t.currency,'SGD') AS currency,
    SUM(CASE WHEN t.linkage->>'type'='internal' OR LOWER(c.name)='internal' THEN CASE WHEN ${filters.includeInternal} THEN COALESCE(t.amount_out,0) ELSE 0 END
        ELSE GREATEST(COALESCE(t.amount_out,0)-COALESCE((SELECT SUM(GREATEST((a->>'amount')::numeric,0)) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.linkage->'reimbursedByAllocations')='array' THEN t.linkage->'reimbursedByAllocations' ELSE '[]'::jsonb END) a),0),0) END) AS expense,
    SUM(CASE WHEN t.linkage->>'type'='reimbursement' THEN 0 WHEN t.linkage->>'type'='internal' OR LOWER(c.name)='internal' THEN CASE WHEN ${filters.includeInternal} THEN COALESCE(t.amount_in,0) ELSE 0 END ELSE COALESCE(t.amount_in,0) END) AS income,
    SUM(CASE WHEN t.linkage->>'type'='reimbursement' THEN GREATEST(COALESCE(t.amount_in,0)-COALESCE((SELECT SUM(GREATEST((a->>'amount')::numeric,0)) FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.linkage->'reimbursesAllocations')='array' THEN t.linkage->'reimbursesAllocations' ELSE '[]'::jsonb END) a),0),0) ELSE 0 END) AS unallocated,
    COUNT(*) AS count
   FROM transactions t LEFT JOIN categories c ON c.id=t.category_id AND c.user_id=t.user_id
   WHERE t.user_id=${userId} AND ${ledgerRowsSql("t")} AND t.date>=${new Date(filters.dateFrom)} AND t.date<${new Date(filters.dateTo)}
   ${filters.currency ? Prisma.sql`AND t.currency=${filters.currency}` : Prisma.empty}
   ${filters.accountIdentifier ? Prisma.sql`AND t.account_number=${filters.accountIdentifier}` : Prisma.empty}
   ${filters.categoryId ? Prisma.sql`AND t.category_id=${filters.categoryId}` : Prisma.empty}
   ${filters.transactionIds ? Prisma.sql`AND t.id IN (${Prisma.join(filters.transactionIds)})` : Prisma.empty}
   ${filters.search ? Prisma.sql`AND (t.description ILIKE ${"%" + filters.search + "%"} OR t.label ILIKE ${"%" + filters.search + "%"})` : Prisma.empty}
   GROUP BY ${grouping},COALESCE(t.currency,'SGD') ORDER BY "group",currency`;
    return {
      filters,
      totals: rows.map((r) => ({
        group: r.group,
        currency: r.currency,
        expense: r.expense.toFixed(2),
        income: r.income.toFixed(2),
        unallocatedReimbursement: r.unallocated.toFixed(2),
        count: Number(r.count),
      })),
      note: "Range includes the start and excludes the end. Currencies are not converted. Reimbursements reduce linked spending; unallocated reimbursement is shown separately.",
    };
  }
  private transactionWhere(
    userId: string,
    filters: z.infer<typeof transactionsSchema>,
  ): Prisma.TransactionWhereInput {
    return {
      userId,
      ...(!filters.includeInternal
        ? {
            AND: [
              {
                OR: [
                  { linkage: { equals: Prisma.DbNull } },
                  {
                    NOT: { linkage: { path: ["type"], equals: "internal" } },
                  },
                ],
              },
              {
                OR: [
                  { categoryId: null },
                  {
                    category: {
                      name: { not: "Internal", mode: "insensitive" as const },
                    },
                  },
                ],
              },
            ],
          }
        : {}),
      date: { gte: new Date(filters.dateFrom), lt: new Date(filters.dateTo) },
      ...(filters.currency ? { currency: filters.currency } : {}),
      ...(filters.accountIdentifier
        ? { accountIdentifier: filters.accountIdentifier }
        : {}),
      ...(filters.categoryId ? { categoryId: filters.categoryId } : {}),
      ...(filters.transactionIds ? { id: { in: filters.transactionIds } } : {}),
      ...(filters.search
        ? {
            OR: [
              {
                description: {
                  contains: filters.search,
                  mode: "insensitive" as const,
                },
              },
              {
                label: {
                  contains: filters.search,
                  mode: "insensitive" as const,
                },
              },
            ],
          }
        : {}),
    };
  }
  async transactions(userId: string, raw: unknown) {
    return (await this.transactionPage(userId, raw)).rows;
  }
  /** One page of matching transactions plus the total match count, for paginated display. */
  async transactionPage(userId: string, raw: unknown) {
    const filters = transactionsSchema.parse(raw);
    await this.assertFilters(userId, filters);
    if (filters.owedBy !== undefined && filters.reimbursement?.includes("not_marked"))
      throw new ChatError(
        400,
        "not_marked expenses name no one, so owedBy can't narrow them. List them by search (e.g. the name in the label) without owedBy.",
      );
    const where = await withDatabase(this.db, () =>
      narrowByReimbursement(userId, this.transactionWhere(userId, filters), {
        states: filters.reimbursement,
        owedBy: filters.owedBy,
      }),
    );
    const [rows, total] = await Promise.all([
      this.db.transaction.findMany({
        where,
        orderBy: [{ date: "desc" }, { id: "asc" }],
        skip: filters.offset,
        take: filters.limit,
        select: {
          id: true,
          date: true,
          description: true,
          label: true,
          amountIn: true,
          amountOut: true,
          currency: true,
          category: { select: { id: true, name: true, color: true } },
          accountIdentifier: true,
          linkage: true,
          updatedAt: true,
          reimbursable: true,
          reimbursableOwedBy: true,
          reimbursementResolvedAt: true,
        },
      }),
      this.db.transaction.count({ where }),
    ]);
    const states = await withDatabase(this.db, () =>
      expenseStates(userId, rows.map((row) => row.id)),
    );
    return {
      rows: rows.map((row) => {
        const reimbursement = reimbursementView(row, states.get(row.id));
        return reimbursement ? { ...row, reimbursement } : row;
      }),
      total,
    };
  }
  async context(userId: string) {
    const [categories, accounts] = await Promise.all([
      this.db.category.findMany({
        where: { userId, tripOnly: false },
        select: { id: true, name: true },
        take: 300,
      }),
      this.db.accountIdentifier.findMany({
        where: { userId },
        select: { id: true, accountIdentifier: true, label: true },
        take: 100,
      }),
    ]);
    return { categories, accounts, currentDate: new Date().toISOString() };
  }
  /** What a review's editor offers: the same lists with their colours, for display only. */
  async reviewChoices(userId: string) {
    const [categories, accounts] = await Promise.all([
      this.db.category.findMany({
        where: { userId, tripOnly: false },
        select: { id: true, name: true, color: true },
        take: 300,
      }),
      this.db.accountIdentifier.findMany({
        where: { userId },
        select: { id: true, accountIdentifier: true, label: true, color: true },
        take: 100,
      }),
    ]);
    return { categories, accounts };
  }
}
