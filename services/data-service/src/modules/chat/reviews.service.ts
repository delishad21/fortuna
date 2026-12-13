import { Prisma, PrismaClient } from "@prisma/client";
import { withDatabase } from "../../lib/database-context";
import { HermesWorkflowService as workflow } from "../imports/hermes-workflow.service";
import { z } from "zod";
import { ChatContext, ChatError, idSchema } from "./contracts";
import { json } from "./tools/transactions";
import { supersedeReviews } from "./pending";
import { ReadTools } from "./tools/read";
import {
  alignReviewRows,
  internalCategoryIds,
  withChosenLinkage,
  withSuggestedLinkage,
} from "./internal-mark";
import { decorateDraftRows } from "../reimbursements/links.service";
const amount = z.number().finite().min(0).max(9999999999.99).nullable();
export const reviewPatch = z
  .object({
    date: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date"),
    description: z.string().min(1).max(4000),
    label: z.string().max(1000).nullable(),
    categoryId: idSchema.nullable(),
    accountIdentifier: z.string().max(120).nullable(),
    amountIn: amount,
    amountOut: amount,
    balance: z.number().finite().nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    linkage: z
      .object({
        type: z.enum(["internal", "reimbursement", "reimbursed"]),
        reimbursesAllocations: z
          .array(
            z
              .object({
                transactionId: idSchema.optional(),
                stagedDraftId: idSchema.optional(),
                stagedRowId: idSchema.optional(),
                amount: z.number().finite().positive(),
              })
              .strict(),
          )
          .max(100)
          .optional(),
        // Retired; accepted from older clients and dropped when saved.
        leftoverCategoryId: idSchema.nullable().optional(),
        autoDetected: z.boolean().optional(),
        detectionReason: z.string().max(2000).optional(),
      })
      .strict()
      .nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0);
export type ReviewRow = {
  id: string;
  version: number;
  source: { transactionId?: string; draftId?: string; rowId?: string };
  original: any;
  value: any;
  /** Why the assistant pre-filled this row, and how sure it is (0–1). */
  suggestion?: { reason?: string; confidence?: number };
};
export const requestReviewSchema = z
  .object({
    title: z.string().min(1).max(120),
    instructions: z.string().max(160).default(""),
    transactionIds: z.array(idSchema).max(100).default([]),
    stagedRowIds: z.array(idSchema).max(100).default([]),
    /** Pre-filled edits; the user adjusts these instead of typing every change. */
    suggestions: z
      .array(
        z
          .object({
            transactionId: idSchema.optional(),
            stagedRowId: idSchema.optional(),
            patch: reviewPatch,
            reason: z.string().trim().min(1).max(200).optional(),
            confidence: z.number().min(0).max(1).optional(),
          })
          .strict()
          .refine((s) => !!s.transactionId !== !!s.stagedRowId),
      )
      .max(100)
      .default([]),
  })
  .strict()
  .refine(
    (v) =>
      v.transactionIds.length + v.stagedRowIds.length > 0 &&
      v.transactionIds.length + v.stagedRowIds.length <= 100,
  );
const UNSURE_CONFIDENCE = 0.7;
const actor = { actorType: "system" as const, actorId: "fortuna-chat" };
/**
 * Staged-import rows live in their draft, the single source of truth shared with the
 * staged import page; read their current values and versions from it.
 */
export async function withLiveStagedRows(
  db: PrismaClient | Prisma.TransactionClient,
  rows: ReviewRow[],
) {
  const ids = rows.flatMap((r) => (r.source.rowId ? [r.source.rowId] : []));
  if (!ids.length) return rows;
  const rawStaged = await db.importDraftRow.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      draftId: true,
      rowIndex: true,
      version: true,
      currentPayload: true,
      draft: { select: { userId: true } },
    },
  });
  // Link data lives in the links table; attach it the way the import page shows it.
  const userId = rawStaged[0]?.draft.userId;
  const staged = userId
    ? await decorateDraftRows(db as never, userId, rawStaged)
    : rawStaged;
  const byId = new Map(staged.map((r) => [r.id, r]));
  return rows.map((row) => {
    const live = row.source.rowId ? byId.get(row.source.rowId) : undefined;
    return live
      ? { ...row, value: live.currentPayload as any, version: live.version }
      : row;
  });
}
/** An open review's rows as the editor shows them and as they are submitted. */
export async function openReviewRows(
  db: PrismaClient | Prisma.TransactionClient,
  userId: string,
  rows: ReviewRow[],
) {
  return withLiveStagedRows(
    db,
    alignReviewRows(rows, await internalCategoryIds(db, userId)),
  );
}
const stale = (error: unknown) =>
  (error as { status?: number }).status === 409
    ? new ChatError(
        409,
        "This row changed elsewhere. Your edit was not saved. Reload the row and try again.",
      )
    : error;
/** What the assistant reads in the conversation after the user cancels a review. */
export const cancelledReviewNote = (title: string) =>
  `The user cancelled the review "${title}" without applying its suggestions. Don't suggest those changes again unless the user asks.`;
export class ReviewService {
  constructor(private db: PrismaClient) {}
  async create(context: ChatContext, raw: unknown) {
    const input = requestReviewSchema.parse(raw);
    const created = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${context.userId} FOR UPDATE`;
      const run = await tx.chatRun.findFirst({
        where: {
          id: context.runId,
          userId: context.userId,
          conversationId: context.conversationId,
          cancelRequested: false,
          status: "running",
          conversation: { deletedAt: null },
        },
      });
      if (!run) throw new ChatError(409, "This conversation run has closed");
      const saved = await tx.transaction.findMany({
        where: { userId: context.userId, id: { in: input.transactionIds } },
      });
      const staged = await tx.importDraftRow.findMany({
        where: {
          id: { in: input.stagedRowIds },
          draft: {
            userId: context.userId,
            status: { notIn: ["committed", "discarded"] },
          },
        },
      });
      if (
        saved.length !== input.transactionIds.length ||
        staged.length !== input.stagedRowIds.length
      )
        throw new ChatError(
          404,
          "A transaction was not found or is no longer staged",
        );
      const suggested = new Map(
        input.suggestions.map((s) => [
          (s.transactionId || s.stagedRowId)!,
          s.patch as Record<string, unknown>,
        ]),
      );
      const notes = new Map(
        input.suggestions
          .filter((s) => s.reason || s.confidence !== undefined)
          .map((s) => [
            (s.transactionId || s.stagedRowId)!,
            { reason: s.reason, confidence: s.confidence },
          ]),
      );
      if (
        [...suggested.keys()].some(
          (id) =>
            !input.transactionIds.includes(id) &&
            !input.stagedRowIds.includes(id),
        )
      )
        throw new ChatError(
          400,
          "Suggestions must target transactions in this review",
        );
      const patches = [...suggested.values()];
      const categoryIds = patches.flatMap((p) =>
        typeof p.categoryId === "string" ? [p.categoryId] : [],
      );
      const accounts = patches.flatMap((p) =>
        typeof p.accountIdentifier === "string" ? [p.accountIdentifier] : [],
      );
      if (
        (categoryIds.length &&
          (await tx.category.count({
            where: { userId: context.userId, id: { in: categoryIds } },
          })) !== new Set(categoryIds).size) ||
        (accounts.length &&
          (await tx.accountIdentifier.count({
            where: {
              userId: context.userId,
              accountIdentifier: { in: accounts },
            },
          })) !== new Set(accounts).size)
      )
        throw new ChatError(
          404,
          "A suggested category or account was not found",
        );
      const internalIds = await internalCategoryIds(tx, context.userId);
      const suggestedIds = [...suggested.keys()];
      // Links to staged rows aren't in the cached linkage, so read the link table.
      const links = await tx.reimbursementLink.findMany({
        where: {
          userId: context.userId,
          OR: [
            { reimbursementTransactionId: { in: suggestedIds } },
            { expenseTransactionId: { in: suggestedIds } },
            { reimbursementDraftRowId: { in: suggestedIds } },
            { expenseDraftRowId: { in: suggestedIds } },
          ],
        },
      });
      const linked = new Set(
        links.flatMap((l) => [
          l.reimbursementTransactionId,
          l.expenseTransactionId,
          l.reimbursementDraftRowId,
          l.expenseDraftRowId,
        ]),
      );
      const withSuggestion = (id: string, original: any) => ({
        ...original,
        ...withSuggestedLinkage(
          original,
          suggested.get(id) || {},
          internalIds,
          {
            type: "internal",
            autoDetected: true,
            detectionReason: "Suggested category is Internal",
          },
          linked.has(id),
        ),
      });
      const rows: ReviewRow[] = [
        ...saved.map((t) => {
          const value = {
            date: t.date.toISOString(),
            description: t.description,
            label: t.label,
            categoryId: t.categoryId,
            accountIdentifier: t.accountIdentifier,
            amountIn: t.amountIn === null ? null : Number(t.amountIn),
            amountOut: t.amountOut === null ? null : Number(t.amountOut),
            balance: t.balance === null ? null : Number(t.balance),
            currency: t.currency,
            linkage: t.linkage,
          };
          return {
            id: t.id,
            version: 1,
            source: { transactionId: t.id },
            original: value,
            value: withSuggestion(t.id, value),
            ...(notes.has(t.id) ? { suggestion: notes.get(t.id) } : {}),
          };
        }),
        ...staged.map((r) => ({
          id: r.id,
          version: r.version,
          source: { draftId: r.draftId, rowId: r.id },
          original: r.currentPayload,
          value: withSuggestion(r.id, r.currentPayload),
          ...(notes.has(r.id) ? { suggestion: notes.get(r.id) } : {}),
        })),
      ].sort(
        // Chronological, like a statement; unsure rows are called out separately.
        (a, b) =>
          String((a.value as any)?.date).localeCompare(
            String((b.value as any)?.date),
          ),
      );
      const review = await tx.chatTransactionReview.create({
        data: {
          ...context,
          title: input.title,
          instructions: input.instructions,
          rows: json(rows),
        },
      });
      await supersedeReviews(tx, review);
      return { ...review, rows };
    });
    // Suggestions for staged rows are written into the draft itself, so the staged import
    // page and this review show the same values. Nothing reaches the ledger until commit.
    const notes = new Map(
      input.suggestions.map((s) => [(s.transactionId || s.stagedRowId)!, s]),
    );
    for (const row of created.rows) {
      const suggestion = row.source.rowId ? notes.get(row.id) : undefined;
      if (!suggestion || !row.source.draftId) continue;
      const unsure = (suggestion.confidence ?? 1) < UNSURE_CONFIDENCE;
      const metadata = {
        ...((row.original as any)?.metadata || {}),
        ...(suggestion.reason ? { assistantNote: suggestion.reason } : {}),
      };
      await withDatabase(this.db, () =>
        workflow.updateRow(
          context.userId,
          row.source.draftId!,
          row.source.rowId!,
          {
            expectedVersion: row.version,
            currentPayload: { ...row.value, metadata },
            reviewStatus: unsure ? "unresolved" : "edited",
          },
          actor,
        ),
      ).catch((error) => {
        throw stale(error);
      });
    }
    return {
      ...created,
      rows: await withLiveStagedRows(this.db, created.rows),
    };
  }
  async get(userId: string, id: string) {
    const review = await this.db.chatTransactionReview.findFirst({
      where: { id, userId, run: { conversation: { deletedAt: null } } },
    });
    if (!review) throw new ChatError(404, "Review not found");
    const choices = await new ReadTools(this.db).reviewChoices(userId);
    const rows = review.rows as unknown as ReviewRow[];
    return {
      ...review,
      rows: ["pending", "queued"].includes(review.status)
        ? await openReviewRows(this.db, userId, rows)
        : await withLiveStagedRows(this.db, rows),
      categories: choices.categories,
      accounts: choices.accounts,
    };
  }
  async update(userId: string, id: string, raw: unknown) {
    const input = z
      .object({
        rowId: idSchema,
        version: z.number().int().positive(),
        patch: reviewPatch,
      })
      .strict()
      .parse(raw);
    const result = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
      const review = await tx.chatTransactionReview.findFirst({
        where: { id, userId, run: { conversation: { deletedAt: null } } },
      });
      if (!review) throw new ChatError(404, "Review not found");
      if (review.status !== "pending")
        throw new ChatError(
          409,
          "This review is closed. Ask Fortuna for a new review.",
        );
      const internalIds = await internalCategoryIds(tx, userId);
      const rows = alignReviewRows(
        review.rows as unknown as ReviewRow[],
        internalIds,
      );
      const stored = rows.find((r) => r.id === input.rowId);
      if (!stored) throw new ChatError(404, "Review row not found");
      const [row] = await withLiveStagedRows(tx, [stored]);
      if (row.version !== input.version)
        throw new ChatError(
          409,
          "This row changed on another device. Your edit was not saved. Reload the row and try again.",
        );
      if (
        input.patch.categoryId &&
        !(await tx.category.findFirst({
          where: { id: input.patch.categoryId, userId },
        }))
      )
        throw new ChatError(404, "Category not found");
      if (
        input.patch.accountIdentifier &&
        !(await tx.accountIdentifier.findFirst({
          where: { accountIdentifier: input.patch.accountIdentifier, userId },
        }))
      )
        throw new ChatError(404, "Account not found");
      const patch = withChosenLinkage(row.value, input.patch, internalIds);
      if (row.source.rowId) return { staged: row, patch };
      stored.value = { ...stored.value, ...patch };
      stored.version++;
      await tx.chatTransactionReview.update({
        where: { id },
        data: { rows: json(rows), version: { increment: 1 } },
      });
      return { staged: null, patch };
    });
    if (result.staged) {
      const row = result.staged;
      await withDatabase(this.db, () =>
        workflow.updateRow(
          userId,
          row.source.draftId!,
          row.source.rowId!,
          {
            expectedVersion: input.version,
            currentPayload: { ...row.value, ...result.patch },
            reviewStatus: "edited",
          },
          actor,
        ),
      ).catch((error) => {
        throw stale(error);
      });
      await this.db.chatTransactionReview.update({
        where: { id },
        data: { version: { increment: 1 } },
      });
    }
    return this.get(userId, id);
  }
  /**
   * Closes a review the user doesn't want, without applying its suggestions. A review
   * queued behind the current reply is cancelled too, and its queued message removed.
   * The conversation records it, so the next reply doesn't raise the suggestions again.
   */
  async cancel(userId: string, id: string, raw: unknown) {
    const input = z
      .object({ version: z.number().int().positive() })
      .strict()
      .parse(raw);
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
      const review = await tx.chatTransactionReview.findFirst({
        where: { id, userId, run: { conversation: { deletedAt: null } } },
      });
      if (!review) throw new ChatError(404, "Review not found");
      if (review.status === "cancelled" && review.decidedAt) return;
      if (review.status === "submitted")
        throw new ChatError(
          409,
          "This review was already sent to Fortuna, so it can't be cancelled.",
        );
      if (!["pending", "queued"].includes(review.status))
        throw new ChatError(409, "This review is already closed.");
      if (review.version !== input.version)
        throw new ChatError(
          409,
          "This review changed on another device. Reload it before cancelling.",
        );
      // A queued review that has started is already "submitted"; this one hasn't.
      await tx.chatQueuedMessage.deleteMany({
        where: { userId, reviewId: id },
      });
      await tx.chatTransactionReview.update({
        where: { id },
        data: { status: "cancelled", decidedAt: new Date() },
      });
      await tx.chatMessage.create({
        data: {
          userId,
          conversationId: review.conversationId,
          role: "assistant",
          blocks: json([{ type: "text", text: cancelledReviewNote(review.title) }]),
        },
      });
    });
    return this.get(userId, id);
  }
}
