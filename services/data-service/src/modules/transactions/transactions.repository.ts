import { SHARES_IN_ORDER } from "../reimbursements/shares.core";
import { afterCommit } from "../../lib/database-context";
import { scheduleMerchantLogos } from "../merchant-logos/scheduler";
import prisma from "../../lib/prisma";
import { ALL_ROWS, LEDGER_REVIEW_STATUS } from "../../lib/ledger-scope";
import { toTransactionDate } from "./transaction-date";
import { buildSearchWhere } from "./transaction-search";
import {
  andWhere,
  beforeEntryWhere,
  categoryWhere,
  entryTypeWhere,
  listOrderBy,
  originWhere,
  summaryWhere,
  type EntryOrigin,
  type EntryTypeFilter,
} from "./transaction-filters";

/** The list filters beyond the plain columns (see transaction-filters.ts). */
type ListFilters = {
  accountId?: string;
  cardId?: string;
  entryType?: EntryTypeFilter;
  origin?: EntryOrigin;
};
import { Prisma } from "@prisma/client";
import {
  ImportTransactionInput,
  TransactionLinkage,
} from "../duplicates/duplicate-detector";
import { rowOriginal } from "./foreign-amounts";
import { attachStatementStatus } from "../statements/statement-periods.service";
import { ownSpendingRules, sumOwnSpending } from "../analytics/month-to-date.service";

/** What lists and detail views show with each transaction. */
export const transactionDisplayInclude = {
  category: true,
  importBatch: true,
  account: { select: { id: true, name: true, color: true, type: true, imageId: true } },
  card: { select: { id: true, last4: true, network: true, nickname: true, imageId: true } },
  /** Who owes a reimbursable, each with what they owe (reimbursements/shares.core.ts). */
  reimbursableShares: SHARES_IN_ORDER,
} satisfies Prisma.TransactionInclude;

/**
 * A statement row's original (foreign) amount, when its parser gave one in
 * metadata.originalCurrency/originalAmount: its SGD amount is the statement's.
 */
function statementOriginal(row: ImportTransactionInput) {
  const original = rowOriginal({ metadata: row.metadata });
  if (!original.originalCurrency || original.originalCurrency === String(row.currency || "SGD").toUpperCase()) return {};
  return { ...original, sgdAmountStatus: "known", sgdAmountSource: "statement" };
}

export class TransactionRepository {
  // Adds the trip fundings and trip entries each bank transaction backs.
  private static async attachTripFundingSummary<T extends { id: string }>(
    userId: string,
    transactions: T[],
  ) {
    if (transactions.length === 0) {
      return transactions.map((tx) => ({
        ...tx,
        tripFundings: [],
        tripEntries: [],
      }));
    }

    const ids = transactions.map((tx) => tx.id);
    const [fundingRows, entryRows] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          id: string;
          transactionId: string;
          tripId: string;
          tripName: string;
        }>
      >`
        SELECT
          tf.id,
          tf.bank_transaction_id AS "transactionId",
          t.id AS "tripId",
          t.name AS "tripName"
        FROM trip_fundings tf
        INNER JOIN trips t ON t.id = tf.trip_id
        WHERE
          tf.bank_transaction_id IN (${Prisma.join(ids)})
          AND t.user_id = ${userId}
      `,
      prisma.$queryRaw<
        Array<{
          id: string;
          type: string;
          transactionId: string;
          tripId: string;
          tripName: string;
        }>
      >`
        SELECT
          te.id,
          te.type,
          te.source_transaction_id AS "transactionId",
          t.id AS "tripId",
          t.name AS "tripName"
        FROM trip_entries te
        INNER JOIN trips t ON t.id = te.trip_id
        WHERE
          te.source_transaction_id IN (${Prisma.join(ids)})
          AND te.type <> 'funding_in'
          AND t.user_id = ${userId}
      `,
    ]);

    const fundingMap = new Map<
      string,
      Array<{ id: string; trip: { id: string; name: string } }>
    >();
    fundingRows.forEach((row) => {
      const existing = fundingMap.get(row.transactionId) || [];
      existing.push({
        id: row.id,
        trip: { id: row.tripId, name: row.tripName },
      });
      fundingMap.set(row.transactionId, existing);
    });

    const entryMap = new Map<
      string,
      Array<{ id: string; type: string; trip: { id: string; name: string } }>
    >();
    entryRows.forEach((row) => {
      const existing = entryMap.get(row.transactionId) || [];
      existing.push({
        id: row.id,
        type: row.type,
        trip: { id: row.tripId, name: row.tripName },
      });
      entryMap.set(row.transactionId, existing);
    });

    return transactions.map((tx) => ({
      ...tx,
      tripFundings: fundingMap.get(tx.id) || [],
      tripEntries: entryMap.get(tx.id) || [],
    }));
  }

  private static async attachLinkedReimbursementSummary<
    T extends { id: string; linkage?: unknown },
  >(userId: string, transactions: T[]) {
    if (transactions.length === 0) {
      return transactions.map((tx) => ({
        ...tx,
        linkedTransactions: { reimburses: [], reimbursedBy: [] },
      }));
    }

    const linkedIdSet = new Set<string>();
    const allocationsByTransactionId = new Map<
      string,
      {
        reimburses: Array<{ transactionId: string; amount: number }>;
        reimbursedBy: Array<{ transactionId: string; amount: number }>;
      }
    >();

    for (const tx of transactions) {
      const linkage = (tx.linkage || null) as any;
      const reimburses = Array.isArray(linkage?.reimbursesAllocations)
        ? linkage.reimbursesAllocations
        : [];
      const reimbursedBy = Array.isArray(linkage?.reimbursedByAllocations)
        ? linkage.reimbursedByAllocations
        : [];

      const mappedReimburses: Array<{ transactionId: string; amount: number }> =
        reimburses
        .filter(
          (item: any) =>
            typeof item?.transactionId === "string" &&
            item.transactionId.length > 0 &&
            item.transactionId !== tx.id,
        )
        .map((item: any) => ({
          transactionId: item.transactionId as string,
          amount: Number(item.amount || 0),
        }));

      const mappedReimbursedBy: Array<{ transactionId: string; amount: number }> =
        reimbursedBy
        .filter(
          (item: any) =>
            typeof item?.transactionId === "string" &&
            item.transactionId.length > 0 &&
            item.transactionId !== tx.id,
        )
        .map((item: any) => ({
          transactionId: item.transactionId as string,
          amount: Number(item.amount || 0),
        }));

      mappedReimburses.forEach((item) => linkedIdSet.add(item.transactionId));
      mappedReimbursedBy.forEach((item) => linkedIdSet.add(item.transactionId));

      allocationsByTransactionId.set(tx.id, {
        reimburses: mappedReimburses,
        reimbursedBy: mappedReimbursedBy,
      });
    }

    if (linkedIdSet.size === 0) {
      return transactions.map((tx) => ({
        ...tx,
        linkedTransactions: { reimburses: [], reimbursedBy: [] },
      }));
    }

    const linkedTransactions = await prisma.transaction.findMany({
      where: {
        userId,
        id: { in: Array.from(linkedIdSet) },
      },
      select: {
        id: true,
        date: true,
        label: true,
        description: true,
        amountIn: true,
        amountOut: true,
      },
    });

    const linkedMap = new Map(linkedTransactions.map((row) => [row.id, row]));

    return transactions.map((tx) => {
      const allocations = allocationsByTransactionId.get(tx.id) || {
        reimburses: [],
        reimbursedBy: [],
      };

      const reimburses = allocations.reimburses
        .map((item) => {
          const linked = linkedMap.get(item.transactionId);
          if (!linked) return null;
          return {
            id: linked.id,
            date: linked.date,
            label: linked.label,
            description: linked.description,
            amountIn: linked.amountIn,
            amountOut: linked.amountOut,
            reimbursementAmount: item.amount,
          };
        })
        .filter(Boolean);

      const reimbursedBy = allocations.reimbursedBy
        .map((item) => {
          const linked = linkedMap.get(item.transactionId);
          if (!linked) return null;
          return {
            id: linked.id,
            date: linked.date,
            label: linked.label,
            description: linked.description,
            amountIn: linked.amountIn,
            amountOut: linked.amountOut,
            reimbursementAmount: item.amount,
          };
        })
        .filter(Boolean);

      return {
        ...tx,
        linkedTransactions: { reimburses, reimbursedBy },
      };
    });
  }

  static buildWhere(
    userId: string,
    filters?: {
      dateFrom?: Date;
      dateTo?: Date;
      categoryIds?: string[];
      search?: string;
      transactionType?: "income" | "expense";
      minAmount?: number;
      maxAmount?: number;
      accountIdentifier?: string;
      entrySources?: string[];
      reconciled?: boolean;
      reviewStatus?: string;
      /** Where entries stand against their statements (see statements/statement-filter.ts). */
      statementWhere?: Prisma.TransactionWhereInput;
    } & ListFilters,
    excludeIds?: string[],
    ids?: string[],
  ) {
    // The ledger: never a split parent, and reviewed entries only (below), also
    // for bulk updates and deletes (lib/ledger-scope.ts).
    const where: Prisma.TransactionWhereInput = { userId, splitAt: null };

    if (ids && ids.length > 0) {
      where.id = { in: ids };
    }

    if (filters?.dateFrom || filters?.dateTo) {
      where.date = {};
      if (filters.dateFrom) where.date.gte = filters.dateFrom;
      if (filters.dateTo) where.date.lte = filters.dateTo;
    }

    // Under AND, as "uncategorized" adds an OR that the amount range's OR below can't share.
    const and: Prisma.TransactionWhereInput[] = [];
    const categories = categoryWhere(filters?.categoryIds ?? []);
    if (categories) and.push(categories);

    if (filters?.accountIdentifier) {
      where.accountIdentifier = filters.accountIdentifier;
    }
    if (filters?.accountId) {
      where.accountId = filters.accountId;
    }
    if (filters?.cardId) {
      where.cardId = filters.cardId === "none" ? null : filters.cardId;
    }
    if (filters?.entryType) and.push(entryTypeWhere(filters.entryType));
    if (filters?.origin) and.push(originWhere(filters.origin));

    if (filters?.entrySources && filters.entrySources.length > 0) {
      where.entrySource = { in: filters.entrySources };
    }

    if (filters?.reconciled !== undefined) {
      where.reconciled = filters.reconciled;
    }

    // Entries waiting for review are outside the ledger (lib/ledger-scope.ts):
    // reviewed only unless the filter says to_review or all. Rows picked by id
    // are taken whatever their status.
    if (filters?.reviewStatus === "all") {
      where.reviewStatus = undefined;
    } else if (filters?.reviewStatus) {
      where.reviewStatus = filters.reviewStatus;
    } else {
      where.reviewStatus = ids && ids.length > 0 ? undefined : LEDGER_REVIEW_STATUS;
    }

    // Under AND so the amount-range OR below can't widen the search.
    if (filters?.search) and.push(buildSearchWhere(filters.search));
    if (filters?.statementWhere) and.push(filters.statementWhere);
    if (and.length) where.AND = and;

    if (filters?.transactionType) {
      if (filters.transactionType === "income") {
        where.amountIn = { not: null };
      } else if (filters.transactionType === "expense") {
        where.amountOut = { not: null };
      }
    }

    if (filters?.minAmount !== undefined || filters?.maxAmount !== undefined) {
      where.OR = where.OR || [];
      if (filters.minAmount !== undefined && filters.maxAmount !== undefined) {
        where.OR.push(
          {
            AND: [
              { amountIn: { gte: filters.minAmount, lte: filters.maxAmount } },
            ],
          },
          {
            AND: [
              { amountOut: { gte: filters.minAmount, lte: filters.maxAmount } },
            ],
          },
        );
      } else if (filters.minAmount !== undefined) {
        where.OR.push(
          { amountIn: { gte: filters.minAmount } },
          { amountOut: { gte: filters.minAmount } },
        );
      } else if (filters.maxAmount !== undefined) {
        where.OR.push(
          { amountIn: { lte: filters.maxAmount } },
          { amountOut: { lte: filters.maxAmount } },
        );
      }
    }

    if (excludeIds && excludeIds.length > 0) {
      where.NOT = { id: { in: excludeIds } };
    }

    return where;
  }
  /**
   * Create multiple transactions in a single batch
   */
  static async createMany(
    userId: string,
    transactions: ImportTransactionInput[],
    importBatchId?: string,
  ) {
    // Imported rows come from a statement, which confirms them.
    const importedAt = new Date();
    const created = await prisma.transaction.createManyAndReturn({
      select: { id: true, metadata: true },
      data: transactions.map((t) => ({
        entrySource: "statement",
        reconciled: true,
        reconciledAt: importedAt,
        userId,
        date: t.date,
        description: t.description,
        label: t.label,
        categoryId: t.categoryId,
        amountIn: t.amountIn,
        amountOut: t.amountOut,
        balance: t.balance,
        ...({ currency: t.currency || "SGD" } as any),
        ...statementOriginal(t),
        accountIdentifier: t.accountIdentifier,
        accountId: t.accountId ?? undefined,
        cardId: t.cardId ?? undefined,
        source: t.source,
        metadata: t.metadata
          ? (t.metadata as Prisma.InputJsonValue)
          : Prisma.DbNull,
        linkage: t.linkage
          ? (t.linkage as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        importBatchId,
      })),
    });
    // Their merchants' logos, looked up in the background once committed.
    await afterCommit(async () => scheduleMerchantLogos(userId));
    // Each committed row a rule classified counts as one of its hits.
    const hits = new Map<string, number>();
    for (const row of created) {
      const ruleId = (row.metadata as { fixedRuleId?: unknown } | null)?.fixedRuleId;
      if (typeof ruleId === "string") hits.set(ruleId, (hits.get(ruleId) ?? 0) + 1);
    }
    for (const [ruleId, count] of hits)
      await prisma.importRule.updateMany({
        where: { id: ruleId, userId },
        data: { hitCount: { increment: count }, lastHitAt: importedAt },
      });
    return created;
  }

  /**
   * Get transactions with filters
   */
  static async findMany(
    userId: string,
    filters?: {
      dateFrom?: Date;
      dateTo?: Date;
      categoryIds?: string[];
      search?: string;
      transactionType?: "income" | "expense";
      dateOrder?: "asc" | "desc";
      minAmount?: number;
      maxAmount?: number;
      accountIdentifier?: string;
      entrySources?: string[];
      reconciled?: boolean;
      reviewStatus?: string;
      statementWhere?: Prisma.TransactionWhereInput;
      limit?: number;
      offset?: number;
      /** Adds `summary`: the money in and out of the whole filtered list. */
      includeSummary?: boolean;
    } & ListFilters,
  ) {
    const where = TransactionRepository.buildWhere(userId, filters);

    const [transactions, total, summary] = await Promise.all([
      prisma.transaction.findMany({
        where,
        include: transactionDisplayInclude,
        orderBy: listOrderBy(filters?.dateOrder),
        take: filters?.limit || 50,
        skip: filters?.offset || 0,
      }),
      prisma.transaction.count({ where }),
      filters?.includeSummary ? TransactionRepository.summarize(userId, where, filters.entryType) : null,
    ]);

    const tripDecorated = await TransactionRepository.attachTripFundingSummary(
      userId,
      transactions,
    );
    const decoratedTransactions = await attachStatementStatus(
      userId,
      await TransactionRepository.attachLinkedReimbursementSummary(
        userId,
        tripDecorated,
      ),
    );
    return {
      transactions: decoratedTransactions,
      total,
      ...(summary ? { summary: { ...summary, count: total } } : {}),
    };
  }

  /**
   * The money in and out of a filtered list (buildWhere), every page of it.
   * Internal transfers are left out of the money, as in the list's day
   * totals, unless the list is only internal transfers. `ownSpending` is the
   * user's own spending in it, by the dashboard's rule (sumOwnSpending): what
   * others owe back and categories kept out of spending left out, so an
   * account's list for a month matches its dashboard card.
   */
  static async summarize(userId: string, where: Prisma.TransactionWhereInput, entryType?: EntryTypeFilter) {
    const scoped = summaryWhere(where, entryType);
    const [sums, rows, rules] = await Promise.all([
      prisma.transaction.aggregate({ where: scoped, _sum: { amountIn: true, amountOut: true } }),
      prisma.transaction.findMany({
        where: andWhere(scoped, { amountOut: { gt: 0 } }),
        select: {
          amountOut: true,
          linkage: true,
          reimbursableAmount: true,
          currency: true,
          categoryId: true,
          category: { select: { id: true, name: true, color: true } },
        },
      }),
      ownSpendingRules(userId),
    ]);
    return {
      totalIn: Number(sums._sum.amountIn ?? 0),
      totalOut: Number(sums._sum.amountOut ?? 0),
      ownSpending: sumOwnSpending(rows, rules),
    };
  }

  /**
   * Where an entry sits in the filtered list (buildWhere, listOrderBy): its
   * offset from the top, or null when the filters leave it out. Null as a
   * whole when there is no such entry.
   */
  static async findPosition(
    userId: string,
    id: string,
    filters?: Parameters<typeof TransactionRepository.buildWhere>[1] & { dateOrder?: "asc" | "desc" },
  ) {
    const entry = await prisma.transaction.findFirst({
      where: { userId, id, ...ALL_ROWS },
      select: { id: true, date: true, reviewStatus: true, splitAt: true },
    });
    if (!entry) return null;
    const where = TransactionRepository.buildWhere(userId, filters);
    const matches = (await prisma.transaction.count({ where: andWhere(where, { id: entry.id }) })) > 0;
    const offset = matches
      ? await prisma.transaction.count({ where: andWhere(where, beforeEntryWhere(entry, filters?.dateOrder)) })
      : null;
    return {
      id: entry.id,
      date: entry.date,
      reviewStatus: entry.reviewStatus,
      split: entry.splitAt !== null,
      matches,
      offset,
    };
  }

  /** Transactions as the list shows them (GET /api/transactions), in the order of `ids`. */
  static async findListRowsByIds(userId: string, ids: string[]) {
    if (ids.length === 0) return [];
    const transactions = await prisma.transaction.findMany({
      where: { userId, id: { in: ids } },
      include: transactionDisplayInclude,
    });
    const decorated = await attachStatementStatus(
      userId,
      await TransactionRepository.attachLinkedReimbursementSummary(
        userId,
        await TransactionRepository.attachTripFundingSummary(userId, transactions),
      ),
    );
    const byId = new Map(decorated.map((tx) => [tx.id, tx]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  static async findManyByIds(userId: string, ids: string[]) {
    const where = TransactionRepository.buildWhere(
      userId,
      undefined,
      undefined,
      ids,
    );
    const transactions = await prisma.transaction.findMany({
      where,
      include: transactionDisplayInclude,
      orderBy: { date: "desc" },
    });
    return TransactionRepository.attachTripFundingSummary(userId, transactions);
  }

  static async findManyByFilter(
    userId: string,
    filters?: {
      dateFrom?: Date;
      dateTo?: Date;
      categoryIds?: string[];
      search?: string;
      transactionType?: "income" | "expense";
      minAmount?: number;
      maxAmount?: number;
      dateOrder?: "asc" | "desc";
      accountIdentifier?: string;
      entrySources?: string[];
      reconciled?: boolean;
      statementWhere?: Prisma.TransactionWhereInput;
      reviewStatus?: string;
    } & ListFilters,
    excludeIds?: string[],
  ) {
    const where = TransactionRepository.buildWhere(userId, filters, excludeIds);
    const transactions = await prisma.transaction.findMany({
      where,
      include: transactionDisplayInclude,
      orderBy: listOrderBy(filters?.dateOrder),
    });
    return TransactionRepository.attachTripFundingSummary(userId, transactions);
  }

  static async updateManyByIds(
    userId: string,
    ids: string[],
    updates: Partial<ImportTransactionInput>,
  ) {
    const where = TransactionRepository.buildWhere(
      userId,
      undefined,
      undefined,
      ids,
    );
    return prisma.transaction.updateMany({
      where,
      data: {
        ...(updates.description !== undefined && { description: updates.description }),
        ...(updates.label !== undefined && { label: updates.label }),
        ...(updates.categoryId !== undefined && { categoryId: updates.categoryId }),
        ...(updates.amountIn !== undefined && { amountIn: updates.amountIn }),
        ...(updates.amountOut !== undefined && { amountOut: updates.amountOut }),
        ...(updates.balance !== undefined && { balance: updates.balance }),
        ...(updates.currency !== undefined
          ? ({ currency: updates.currency } as any)
          : {}),
        ...(updates.date !== undefined && { date: toTransactionDate(updates.date) }),
        ...(updates.accountIdentifier !== undefined && { accountIdentifier: updates.accountIdentifier }),
        ...(updates.accountId !== undefined && { accountId: updates.accountId }),
        ...(updates.cardId !== undefined && { cardId: updates.cardId }),
      },
    });
  }

  static async updateManyByFilter(
    userId: string,
    filters: {
      dateFrom?: Date;
      dateTo?: Date;
      categoryIds?: string[];
      search?: string;
      transactionType?: "income" | "expense";
      minAmount?: number;
      maxAmount?: number;
      accountIdentifier?: string;
      entrySources?: string[];
      reconciled?: boolean;
      statementWhere?: Prisma.TransactionWhereInput;
      reviewStatus?: string;
    } & ListFilters,
    excludeIds: string[] | undefined,
    updates: Partial<ImportTransactionInput>,
  ) {
    const where = TransactionRepository.buildWhere(userId, filters, excludeIds);
    return prisma.transaction.updateMany({
      where,
      data: {
        ...(updates.description !== undefined && { description: updates.description }),
        ...(updates.label !== undefined && { label: updates.label }),
        ...(updates.categoryId !== undefined && { categoryId: updates.categoryId }),
        ...(updates.amountIn !== undefined && { amountIn: updates.amountIn }),
        ...(updates.amountOut !== undefined && { amountOut: updates.amountOut }),
        ...(updates.balance !== undefined && { balance: updates.balance }),
        ...(updates.currency !== undefined
          ? ({ currency: updates.currency } as any)
          : {}),
        ...(updates.date !== undefined && { date: toTransactionDate(updates.date) }),
        ...(updates.accountIdentifier !== undefined && { accountIdentifier: updates.accountIdentifier }),
        ...(updates.accountId !== undefined && { accountId: updates.accountId }),
        ...(updates.cardId !== undefined && { cardId: updates.cardId }),
      },
    });
  }

  static async findIdsByFilter(
    userId: string,
    filters: {
      dateFrom?: Date;
      dateTo?: Date;
      categoryIds?: string[];
      search?: string;
      transactionType?: "income" | "expense";
      minAmount?: number;
      maxAmount?: number;
      accountIdentifier?: string;
      entrySources?: string[];
      reconciled?: boolean;
      statementWhere?: Prisma.TransactionWhereInput;
      reviewStatus?: string;
    } & ListFilters,
    excludeIds?: string[],
  ) {
    const where = TransactionRepository.buildWhere(userId, filters, excludeIds);
    const rows = await prisma.transaction.findMany({ where, select: { id: true } });
    return rows.map((row) => row.id);
  }

  static async deleteManyByFilter(
    userId: string,
    filters: {
      dateFrom?: Date;
      dateTo?: Date;
      categoryIds?: string[];
      search?: string;
      transactionType?: "income" | "expense";
      minAmount?: number;
      maxAmount?: number;
      accountIdentifier?: string;
      entrySources?: string[];
      reconciled?: boolean;
      statementWhere?: Prisma.TransactionWhereInput;
      reviewStatus?: string;
    } & ListFilters,
    excludeIds?: string[],
  ) {
    const where = TransactionRepository.buildWhere(userId, filters, excludeIds);
    return prisma.transaction.deleteMany({
      where,
    });
  }

  static async getYears(userId: string) {
    const transactions = await prisma.transaction.findMany({
      where: { userId },
      select: { date: true },
    });

    const years = Array.from(
      new Set(transactions.map((t) => t.date.getFullYear())),
    ).sort((a, b) => b - a);

    return years;
  }

  /**
   * Get a single transaction by ID
   */
  static async findById(id: string, userId: string) {
    const transaction = await prisma.transaction.findFirst({
      where: { id, userId },
      include: transactionDisplayInclude,
    });
    if (!transaction) return null;
    const [decorated] = await attachStatementStatus(
      userId,
      await TransactionRepository.attachTripFundingSummary(userId, [transaction]),
    );
    return decorated;
  }

  /**
   * Update a transaction
   */
  static async update(
    id: string,
    userId: string,
    data: Partial<ImportTransactionInput>,
  ) {
    const linkageData =
      data.linkage === undefined
        ? undefined
        : data.linkage === null
          ? Prisma.DbNull
          : (data.linkage as unknown as Prisma.InputJsonValue);

    return prisma.transaction.update({
      where: { id, userId },
      data: {
        description: data.description,
        label: data.label,
        categoryId: data.categoryId,
        amountIn: data.amountIn,
        amountOut: data.amountOut,
        balance: data.balance,
        ...(data.currency !== undefined
          ? ({ currency: data.currency || undefined } as any)
          : {}),
        date: data.date === undefined || data.date === null ? undefined : toTransactionDate(data.date),
        accountIdentifier: data.accountIdentifier,
        accountId: data.accountId,
        cardId: data.cardId,
        linkage: linkageData,
      },
    });
  }

  /**
   * Delete a transaction
   */
  static async delete(id: string, userId: string) {
    return prisma.transaction.delete({
      where: { id, userId },
    });
  }

  /**
   * Delete multiple transactions
   */
  static async deleteMany(ids: string[], userId: string) {
    return prisma.transaction.deleteMany({
      where: {
        id: { in: ids },
        userId,
      },
    });
  }

  /**
   * Search transactions for reimbursement linking
   */
  static async searchForReimbursement(
    userId: string,
    query: string | undefined,
    limit: number = 20,
    offset: number = 0,
    filters?: {
      transactionType?: "in" | "out";
      categoryId?: string;
      dateFrom?: Date;
      dateTo?: Date;
      amountEquals?: number;
    },
  ) {
    const trimmed = query?.trim();
    const where: Prisma.TransactionWhereInput = {
      userId,
      ...(filters?.categoryId
        ? {
            categoryId:
              filters.categoryId === "__uncategorized__"
                ? null
                : filters.categoryId,
          }
        : {}),
      ...(filters?.transactionType === "in"
        ? { amountIn: { gt: 0 } }
        : filters?.transactionType === "out"
          ? { amountOut: { gt: 0 } }
          : {}),
      ...(filters?.dateFrom || filters?.dateTo
        ? {
            date: {
              ...(filters.dateFrom ? { gte: filters.dateFrom } : {}),
              ...(filters.dateTo ? { lte: filters.dateTo } : {}),
            },
          }
        : {}),
      ...(typeof filters?.amountEquals === "number" &&
      Number.isFinite(filters.amountEquals)
        ? (() => {
            const normalizedAmount = Number(filters.amountEquals.toFixed(2));
            if (filters.transactionType === "out") {
              return { amountOut: { equals: normalizedAmount } };
            }
            if (filters.transactionType === "in") {
              return { amountIn: { equals: normalizedAmount } };
            }
            return {
              OR: [
                { amountOut: { equals: normalizedAmount } },
                { amountIn: { equals: normalizedAmount } },
              ],
            };
          })()
        : {}),
      ...(trimmed
        ? {
            AND: [
              {
                OR: [
                  { description: { contains: trimmed, mode: "insensitive" } },
                  { label: { contains: trimmed, mode: "insensitive" } },
                ],
              },
            ],
          }
        : {}),
    };

    const [transactions, total] = await Promise.all([
      prisma.transaction.findMany({
        where,
        select: {
          id: true,
          userId: true,
          date: true,
          description: true,
          label: true,
          categoryId: true,
          amountIn: true,
          amountOut: true,
          balance: true,
          accountIdentifier: true,
          source: true,
          currency: true,
          metadata: true,
          category: true,
          linkage: true,
        },
        take: limit,
        skip: offset,
        orderBy: { date: "desc" },
      }),
      prisma.transaction.count({ where }),
    ]);

    return { transactions, total };
  }

  /**
   * Update linkage for a transaction
   */
  static async updateLinkage(
    id: string,
    userId: string,
    linkage: TransactionLinkage | Prisma.InputJsonValue | null,
  ) {
    const linkageData =
      linkage === null
        ? Prisma.DbNull
        : (linkage as Prisma.InputJsonValue);
    return prisma.transaction.update({
      where: { id, userId },
      data: { linkage: linkageData },
      include: { category: true },
    });
  }

  /**
   * Update linkage and category for a transaction
   */
  static async updateLinkageAndCategory(
    id: string,
    userId: string,
    linkage: TransactionLinkage | Prisma.InputJsonValue | null,
    categoryId: string,
  ) {
    const linkageData =
      linkage === null
        ? Prisma.DbNull
        : (linkage as Prisma.InputJsonValue);
    return prisma.transaction.update({
      where: { id, userId },
      data: { linkage: linkageData, categoryId },
      include: { category: true },
    });
  }

  /**
   * Get linked transactions by IDs
   */
  static async getLinkedTransactions(userId: string, ids: string[]) {
    return prisma.transaction.findMany({
      where: {
        userId,
        id: { in: ids },
      },
      include: {
        category: true,
      },
    });
  }
}
