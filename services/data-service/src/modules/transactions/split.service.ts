/**
 * Splitting a transaction into parts, and undoing it.
 *
 * The original stays as a hidden split parent (split_at set): it keeps its
 * externalId, statement match, account, card, date and balance, so a resent
 * message or a statement row still finds it and doesn't add the money again
 * (lib/ledger-scope.ts keeps it out of every list, total and report). The
 * parts (split_parent_id) are the ledger: two or more, adding up to the
 * original's net amount, each with its own description, category and type
 * (expense, income, internal, or a reimbursement linked to the expenses it
 * repays), and an expense part may be reimbursable.
 *
 * Links: a repayment linked to the original moves to the parts (the client
 * sends them on its reimbursement parts); an expense someone repaid can't be
 * split until that repayment is unlinked. Undo deletes the parts (and their
 * links) and puts the original back with the links it had.
 */
import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { ALL_ROWS, ANY_REVIEW } from "../../lib/ledger-scope";
import {
  counterpartsOf,
  linksTouching,
  lockEnds,
  refreshAfterDelete,
  replaceLinks,
  runInTransaction,
  syncTransactionCaches,
} from "../reimbursements/links.service";
import { transactionKey } from "../reimbursements/links.core";
import { TripRepository } from "../trips/trips.repository";
import { transactionDisplayInclude } from "./transactions.repository";
import { TransactionService } from "./transactions.service";
import { splitPartIds } from "./split-parts";
import { withUserEdits } from "./resend-guard";

export const SPLIT_PART_TYPES = ["expense", "income", "internal", "reimbursement"] as const;
export type SplitPartType = (typeof SPLIT_PART_TYPES)[number];

export type SplitPartInput = {
  description: string;
  label?: string | null;
  categoryId?: string | null;
  amountIn?: number | null;
  amountOut?: number | null;
  /** Expense or income (by its direction), internal, or reimbursement (money in). Default: by direction. */
  type?: SplitPartType | null;
  /** A reimbursement part: the saved expenses it pays back, and how much of each. */
  repays?: Array<{ transactionId: string; amount: number }> | null;
  /** An expense part someone owes back: in full unless reimbursableAmount says less. */
  reimbursable?: boolean | null;
  reimbursableAmount?: number | null;
  reimbursableNote?: string | null;
  /** Who owes the part, by name (optional). */
  reimbursableOwedBy?: string | null;
};

export class SplitError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export const MAX_SPLIT_PARTS = 20;

const cents = (value: unknown) => Math.round(Number(value || 0) * 100);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const money = (value: unknown) => (value == null ? null : Number(Number(value).toFixed(2)));

/** A part's type: the one given, else internal when the original was, else by its direction. */
export function partTypeOf(part: SplitPartInput, originalInternal = false): SplitPartType {
  if (part.type && SPLIT_PART_TYPES.includes(part.type)) return part.type;
  if (originalInternal) return "internal";
  return cents(part.amountIn) > 0 ? "income" : "expense";
}

/**
 * What's wrong with these parts for an original with these amounts, or null.
 * Pure: the staged import's validation uses it too.
 */
export function splitPartsProblem(
  original: { amountIn: unknown; amountOut: unknown },
  parts: SplitPartInput[],
): string | null {
  if (!Array.isArray(parts) || parts.length < 2) return "Split it into at least two parts";
  if (parts.length > MAX_SPLIT_PARTS) return `Split it into at most ${MAX_SPLIT_PARTS} parts`;
  for (const [index, part] of parts.entries()) {
    const name = `Part ${index + 1}`;
    const amountIn = cents(part.amountIn);
    const amountOut = cents(part.amountOut);
    if (!String(part.description ?? "").trim()) return `${name} needs a description`;
    if (amountIn < 0 || amountOut < 0) return `${name}'s amount can't be negative`;
    if ((amountIn > 0) === (amountOut > 0)) return `${name} needs an amount in or an amount out`;
    if (part.type && !SPLIT_PART_TYPES.includes(part.type)) return `${name} has an unknown type`;
    const type = partTypeOf(part);
    if (type === "reimbursement" && !(amountIn > 0)) return `${name} is a reimbursement, so it must be money in`;
    const repays = part.repays ?? [];
    if (repays.length && type !== "reimbursement") return `${name} repays expenses, so it must be a reimbursement`;
    if (repays.some((item) => !item.transactionId || !(cents(item.amount) > 0)))
      return `${name}: each expense it repays needs an amount`;
    if (new Set(repays.map((item) => item.transactionId)).size !== repays.length)
      return `${name} lists an expense twice`;
    if (repays.reduce((sum, item) => sum + cents(item.amount), 0) > amountIn)
      return `${name} repays more than its amount`;
    if (part.reimbursable) {
      if (!(amountOut > 0) || type === "internal") return `${name} can only be reimbursable when it's money spent`;
      if (part.reimbursableAmount != null) {
        const owed = cents(part.reimbursableAmount);
        if (!(owed > 0) || owed > amountOut) return `${name}: what's owed must be more than 0 and at most its amount`;
      }
    }
  }
  const net = cents(original.amountIn) - cents(original.amountOut);
  const total = parts.reduce((sum, part) => sum + cents(part.amountIn) - cents(part.amountOut), 0);
  if (net !== total) {
    const left = (net - total) / 100;
    return `The parts must add up to the original (${left > 0 ? "+" : "−"}${Math.abs(left).toFixed(2)} left to assign)`;
  }
  return null;
}

type SplitOptions = {
  /** Split from To review: choosing each part's category and type reviews them. */
  markReviewed?: boolean;
};

/** Reasons that belong to the original (its questions, its duplicates), not to its parts. */
const ORIGINAL_ONLY_REASONS = new Set(["question", "message_changed", "possible_duplicate", "unknown_account", "sgd_amount"]);

/** The original as its parts show it: "Split from …". */
export type SplitFrom = {
  id: string;
  description: string;
  amountIn: number | null;
  amountOut: number | null;
  parts: number;
  index: number;
};

export const SplitService = {
  /** Splits the transaction into its parts, in one database transaction. */
  async split(userId: string, id: string, parts: SplitPartInput[], options: SplitOptions = {}) {
    return runInTransaction(async (db) => {
      await lockEnds(db, userId, [transactionKey(id)]);
      const original = await db.transaction.findFirst({ where: { ...ALL_ROWS, id, userId }, include: { category: true } });
      if (!original) throw new SplitError("Transaction not found", 404);
      if (original.splitAt) throw new SplitError("This transaction is already split", 409);
      if (original.splitParentId)
        throw new SplitError("This is a part of a split. Undo that split to split the original another way.", 409);
      if (original.sgdAmountStatus !== "known")
        throw new SplitError("Give its amount in SGD before splitting it", 409);
      const problem = splitPartsProblem(original, parts);
      if (problem) throw new SplitError(problem);

      const links = await linksTouching(db, userId, [transactionKey(id)]);
      if (links.some((link) => link.expenseTransactionId === id || link.expenseDraftRowId))
        throw new SplitError(
          "A repayment is linked to this expense. Unlink it on Reimbursements, split it, then link the repayment to the part it pays back.",
          409,
        );
      if (links.some((link) => link.reimbursementTransactionId === id && !link.expenseTransactionId))
        throw new SplitError("This repayment is linked to a row of a staged import. Unlink it first.", 409);
      // The original's own repayment links move to the parts (sent on its reimbursement parts).
      const moved = links.filter((link) => link.reimbursementTransactionId === id);

      const originalLinkage = record(original.linkage);
      const originalInternal = originalLinkage.type === "internal";
      const types = parts.map((part) => partTypeOf(part, originalInternal));
      const reserved =
        types.some((type) => type === "internal" || type === "reimbursement") || originalInternal
          ? await TransactionService.ensureReservedCategories(userId)
          : null;
      const reservedIds = new Set(reserved ? [reserved.internal.id, reserved.reimbursement.id] : []);
      // A plain part doesn't keep the original's Internal or Reimbursement category.
      const originalCategory =
        original.category && ["Internal", "Reimbursement"].includes(original.category.name) ? null : original.categoryId;
      const categoryIds = parts.map((part, index) =>
        types[index] === "internal"
          ? reserved!.internal.id
          : types[index] === "reimbursement"
            ? reserved!.reimbursement.id
            : part.categoryId === undefined
              ? originalCategory
              : part.categoryId || null,
      );
      const chosen = [...new Set(categoryIds.filter((value): value is string => !!value && !reservedIds.has(value)))];
      if (chosen.length) {
        const found = await db.category.count({ where: { userId, id: { in: chosen } } });
        if (found !== chosen.length) throw new SplitError("One or more categories were not found", 404);
      }

      const now = new Date();
      const metadata = record(original.metadata);
      const description = original.label || original.description;
      await db.transaction.update({
        where: { id },
        data: {
          splitAt: now,
          metadata: {
            ...metadata,
            split: {
              at: now.toISOString(),
              parts: parts.length,
              // Put back by undo.
              links: moved.map((link) => ({ expenseTransactionId: link.expenseTransactionId, amount: link.amount })),
            },
          } as Prisma.InputJsonValue,
        },
      });
      if (moved.length) {
        await db.reimbursementLink.deleteMany({ where: { id: { in: moved.map((link) => link.id) } } });
        await syncTransactionCaches(db, userId, [id, ...moved.map((link) => link.expenseTransactionId as string)]);
      }
      await TripRepository.detachBankTransactionsTx(db, userId, [id], "split");

      const { split: _split, ...inherited } = metadata;
      const reviewed = options.markReviewed || original.reviewStatus === "reviewed";
      const created: string[] = [];
      for (const [index, part] of parts.entries()) {
        const type = types[index];
        const splitFrom: SplitFrom = {
          id,
          description,
          amountIn: money(original.amountIn),
          amountOut: money(original.amountOut),
          parts: parts.length,
          index: index + 1,
        };
        const amountIn = cents(part.amountIn) > 0 ? money(part.amountIn) : null;
        const amountOut = cents(part.amountOut) > 0 ? money(part.amountOut) : null;
        const child = await db.transaction.create({
          data: {
            userId,
            splitParentId: id,
            date: original.date,
            description: part.description.trim(),
            label: part.label?.trim() || null,
            categoryId: categoryIds[index],
            amountIn,
            amountOut,
            // The bank's running balance after it: on the last part.
            balance: index === parts.length - 1 ? original.balance : null,
            currency: original.currency,
            accountIdentifier: original.accountIdentifier,
            accountId: original.accountId,
            cardId: original.cardId,
            imageId: original.imageId,
            imageSource: original.imageSource,
            source: original.source,
            entrySource: original.entrySource,
            reconciled: original.reconciled,
            reconciledAt: original.reconciledAt,
            importBatchId: original.importBatchId,
            reviewStatus: reviewed ? "reviewed" : original.reviewStatus,
            reviewReasons: reviewed ? [] : original.reviewReasons.filter((reason) => !ORIGINAL_ONLY_REASONS.has(reason)),
            reviewedAt: reviewed ? (original.reviewStatus === "reviewed" ? original.reviewedAt : now) : null,
            // The user chose each part: a message or a reclassification never changes it.
            metadata: withUserEdits(
              {
                ...inherited,
                splitFrom,
                // Older readers of a split part.
                splitFromTransactionId: id,
                splitFromDescription: description,
                splitChildIndex: index + 1,
              },
              ["description", "label", "category", "amount", "linkage", "reimbursable"],
              now,
            ) as Prisma.InputJsonValue,
            linkage:
              type === "internal"
                ? ({ type: "internal", autoDetected: false, detectionReason: "Part of a split" } as Prisma.InputJsonValue)
                : type === "reimbursement"
                  ? ({ type: "reimbursement" } as Prisma.InputJsonValue)
                  : Prisma.DbNull,
            ...(part.reimbursable && amountOut
              ? {
                  reimbursable: true,
                  reimbursableAmount: part.reimbursableAmount == null ? amountOut : money(part.reimbursableAmount),
                  reimbursableNote: part.reimbursableNote?.trim() || null,
                  reimbursableOwedBy: part.reimbursableOwedBy?.replace(/\s+/g, " ").trim().slice(0, 80) || null,
                }
              : {}),
            createdAt: new Date(original.createdAt.getTime() + index + 1),
          },
          select: { id: true },
        });
        created.push(child.id);
      }

      const warnings: string[] = [];
      for (const [index, part] of parts.entries()) {
        if (types[index] !== "reimbursement" || !part.repays?.length) continue;
        const result = await replaceLinks(db, userId, {
          subject: { transactionId: created[index] },
          role: "reimbursement",
          links: part.repays.map((item) => ({ other: { transactionId: item.transactionId }, amount: Number(item.amount) })),
        });
        warnings.push(...result.warnings);
      }

      const transactions = await db.transaction.findMany({
        where: { userId, id: { in: created } },
        include: transactionDisplayInclude,
        orderBy: { createdAt: "asc" },
      });
      return { parentId: id, transactions, ...(warnings.length ? { warnings } : {}) };
    });
  },

  /**
   * Undoes a split, given the original or any of its parts: the parts and
   * their links go, and the original comes back with the links it had.
   */
  async undo(userId: string, id: string) {
    return runInTransaction(async (db) => {
      const row = await db.transaction.findFirst({
        where: { ...ALL_ROWS, id, userId },
        select: { id: true, splitAt: true, splitParentId: true },
      });
      if (!row) throw new SplitError("Transaction not found", 404);
      const parentId = row.splitAt ? row.id : row.splitParentId;
      if (!parentId) throw new SplitError("This transaction isn't split", 409);
      const partIds = await splitPartIds(db, userId, [parentId]);
      await lockEnds(db, userId, [parentId, ...partIds].map(transactionKey));
      const original = await db.transaction.findFirst({ where: { ...ALL_ROWS, id: parentId, userId } });
      if (!original?.splitAt) throw new SplitError("This transaction isn't split", 409);

      const warnings: string[] = [];
      const partLinks = await linksTouching(db, userId, partIds.map(transactionKey));
      if (partLinks.length)
        warnings.push(
          partLinks.length === 1
            ? "Removed the reimbursement link on its parts"
            : `Removed the ${partLinks.length} reimbursement links on its parts`,
        );
      await TripRepository.detachBankTransactionsTx(db, userId, partIds, "deleted");
      const counterparts = await counterpartsOf(db, userId, partIds);
      await db.transaction.deleteMany({ where: { userId, id: { in: partIds } } });
      await refreshAfterDelete(db, userId, counterparts);

      const metadata = record(original.metadata);
      const { split, ...rest } = metadata;
      await db.transaction.update({
        where: { id: parentId },
        data: { splitAt: null, metadata: rest as Prisma.InputJsonValue },
      });
      const links = (Array.isArray(record(split).links) ? (record(split).links as unknown[]) : [])
        .map(record)
        .filter((link) => typeof link.expenseTransactionId === "string" && Number(link.amount) > 0);
      if (links.length) {
        const result = await replaceLinks(db, userId, {
          subject: { transactionId: parentId },
          role: "reimbursement",
          links: links.map((link) => ({ other: { transactionId: link.expenseTransactionId as string }, amount: Number(link.amount) })),
        });
        warnings.push(...result.warnings);
      }
      const transaction = await db.transaction.findFirst({ where: { id: parentId, userId }, include: transactionDisplayInclude });
      return { transaction, removedPartIds: partIds, ...(warnings.length ? { warnings } : {}) };
    });
  },

  /** The original and its parts, for a part's "Split from …". */
  async splitOf(userId: string, id: string) {
    const row = await prisma.transaction.findFirst({
      where: { ...ALL_ROWS, id, userId },
      select: { id: true, splitAt: true, splitParentId: true },
    });
    const parentId = row?.splitAt ? row.id : row?.splitParentId;
    if (!parentId) return null;
    const [original, parts] = await Promise.all([
      prisma.transaction.findFirst({
        where: { ...ALL_ROWS, id: parentId, userId },
        select: { id: true, date: true, description: true, label: true, amountIn: true, amountOut: true, externalId: true, reconciled: true, splitAt: true },
      }),
      prisma.transaction.findMany({
        where: { userId, ...ANY_REVIEW, splitParentId: parentId },
        select: { id: true, description: true, label: true, amountIn: true, amountOut: true, categoryId: true, linkage: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);
    return original ? { original, parts } : null;
  },
};
