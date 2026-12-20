import { cleanShares, type ShareInput } from "../reimbursements/shares.core";
import { writeShares } from "../reimbursements/reimbursables.service";
import { draftAccountQuestions } from "./draft-account-questions";
import { draftSplitIssues, draftSplitParts } from "./draft-split";
import { SplitError, SplitService } from "../transactions/split.service";
import { afterCommit } from "../../lib/database-context";
import { draftAmountIssues, reviewDraftRows, summarizeDraftReview } from "./draft-review";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { TransactionService } from "../transactions/transactions.service";
import { TripService } from "../trips/trips.service";
import { createCommitToken, verifyCommitToken } from "./commit-token";
import {
  applyProposalPayload,
  hashValue,
  materializeDraftTransaction,
  proposalCanAutoApply,
  sanitizeStatementFilename,
  stableJson,
  validateDraftAccountAssignment,
  validateDraftTransaction,
} from "./hermes-workflow.utils";
import { cleanupExpiredWorkflowData } from "./workflow-cleanup";
import { statementFilesInUse } from "./statement-files";
import { applyDraftRowImages } from "./draft-row-images";
import { bookTransitRowsToCards } from "./transit-cards";
import { enrichImportRows } from "./import-enrichment";
import { findStagedDuplicates, type DuplicateFinding, type StagedRowSummary } from "./staged-duplicates";
import {
  applyDraftRowLinkage,
  decorateDraftRows,
  removeDraftLinks,
  runInTransaction,
  storedDraftPayload,
  swapCommittedRows,
  validateDraftLinks,
} from "../reimbursements/links.service";
import { LinkError } from "../reimbursements/links.core";
import { recordStatementPeriods } from "../statements/statement-periods.service";
import {
  ReconcileError,
  applyReconcilePlan,
  loadReconcilePlan,
  nextOverrides,
  reconcileRows,
  type OverrideInput,
} from "./reconcile.service";
import { reconcileSignature, type ReconcilePlan } from "./reconcile-plan";

const STORAGE_ROOT = path.resolve(
  process.env.STATEMENT_STORAGE_DIR || "/data/statements",
);
const PARSER_SERVICE_URL =
  process.env.PARSER_SERVICE_URL || "http://file-parser:4000";
/** How long an untouched import draft lives; statement files themselves never expire. */
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
/** Parser ID recorded on drafts whose rows were extracted by the assistant rather than a parser. */
export const ASSISTANT_ROWS_PARSER_ID = "assistant_rows";
const COMMIT_TOKEN_TTL_MS = 10 * 60 * 1000;

/** Serialises staging of one source for one user until the transaction ends. */
async function lockDraftSource(
  tx: Prisma.TransactionClient,
  userId: string,
  sourceSha256: string,
  mode: string,
) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`import-draft:${userId}:${mode}:${sourceSha256}`}, 0))`;
}

function commitSecret() {
  const secret = process.env.COMMIT_TOKEN_SECRET;
  if (!secret)
    throw Object.assign(new Error("Commit confirmation is not configured"), {
      status: 503,
    });
  return secret;
}

export type Actor = {
  actorType: "api_token" | "trusted_service" | "user" | "system";
  actorId?: string;
  requestId?: string;
  model?: string;
  effort?: string;
  promptVersion?: string;
};

type ProposalInput = {
  draftRowId: string;
  inputRowVersion: number;
  proposedLabel?: string | null;
  proposedCategoryId?: string | null;
  proposedLinkage?: Record<string, unknown> | null;
  proposedTripId?: string | null;
  proposedTripEntryType?: string | null;
  proposedWalletId?: string | null;
  confidence: number;
  reason: string;
  evidence?: Record<string, unknown>;
  idempotencyKey: string;
};

function publicFile(file: {
  id: string;
  filename: string;
  contentType: string;
  sha256: string;
  sizeBytes: number;
  status: string;
  createdAt: Date;
}) {
  return {
    id: file.id,
    filename: file.filename,
    contentType: file.contentType,
    sha256: file.sha256,
    sizeBytes: file.sizeBytes,
    status: file.status,
    createdAt: file.createdAt,
  };
}

export async function audit(
  tx: Prisma.TransactionClient,
  userId: string,
  actor: Actor,
  event: {
    toolName: string;
    targetType: string;
    targetId: string;
    beforeValue?: Prisma.InputJsonValue;
    afterValue?: Prisma.InputJsonValue;
    metadata?: Prisma.InputJsonValue;
  },
) {
  await tx.agentAuditEvent.create({
    data: {
      userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: actor.requestId,
      model: actor.model,
      effort: actor.effort,
      promptVersion: actor.promptVersion,
      ...event,
    },
  });
}

// Trip drafts keep their reimbursement allocations (to trip entries or rows of the
// same statement) in the row itself; the main-ledger links table only knows bank
// transactions and main-ledger draft rows.
const storedPayloadFor = (mode: string, payload: Record<string, unknown>) =>
  mode === "trip" ? payload : storedDraftPayload(payload);

const applyLinkageFor = (
  mode: string,
  ...args: Parameters<typeof applyDraftRowLinkage>
): ReturnType<typeof applyDraftRowLinkage> =>
  mode === "trip" ? Promise.resolve([]) : applyDraftRowLinkage(...args);

/**
 * Rows of a bank statement that were assigned to a trip become trip records once the
 * bank transactions are saved. Spending and reimbursements become trip entries; funding
 * is created when the wallet holds the trip's currency. Anything else is reported back
 * for the user to finish in the trip, without failing the import.
 */
export async function applyTripAssignments(
  tx: Prisma.TransactionClient,
  userId: string,
  payloads: Array<Record<string, any>>,
  transactionIds: string[],
) {
  const applied: Array<{ transactionId: string; tripId: string; entryType: string }> = [];
  const skipped: Array<{ transactionId: string; tripId: string; reason: string }> = [];
  for (const [position, payload] of payloads.entries()) {
    const transactionId = transactionIds[position];
    const tripId = typeof payload?.tripId === "string" ? payload.tripId : null;
    if (!transactionId || !tripId) continue;
    const entryType = String(payload.entryType || (Number(payload.amountOut || 0) > 0 ? "spending" : "reimbursement"));
    try {
      if (entryType === "spending" || entryType === "reimbursement") {
        await TripService.addEntriesFromSourceTransactions(userId, tripId, {
          transactionIds: [transactionId],
          entryType,
          categoryId: entryType === "spending" ? (payload.categoryId ?? null) : null,
        });
      } else if (entryType === "funding_in" && payload.walletId) {
        const wallet = await tx.wallet.findFirst({
          where: { id: payload.walletId, tripId, trip: { userId } },
          select: { currency: true, trip: { select: { baseCurrency: true } } },
        });
        const amount = Number(payload.amountOut || 0);
        if (!wallet || wallet.currency.toUpperCase() !== wallet.trip.baseCurrency.toUpperCase() || !(amount > 0)) {
          skipped.push({ transactionId, tripId, reason: "Add this top-up's received amount in the trip's funding page." });
          continue;
        }
        await TripService.createFunding(userId, {
          tripId,
          walletId: payload.walletId,
          bankTransactionId: transactionId,
          sourceType: "bank_wallet_topup",
          sourceCurrency: wallet.trip.baseCurrency,
          sourceAmount: amount,
          destinationCurrency: wallet.currency,
          destinationAmount: amount,
        });
      } else {
        skipped.push({ transactionId, tripId, reason: "Add this transfer in the trip; it needs a destination." });
        continue;
      }
      applied.push({ transactionId, tripId, entryType });
    } catch (error) {
      skipped.push({ transactionId, tripId, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { applied, skipped };
}

/** Where a row stands in its draft's reconcile plan. */
function rowReconcile(plan: ReconcilePlan, rowId: string) {
  const match = plan.matched.find((item) => item.rowId === rowId);
  if (match)
    return {
      status: "matched" as const,
      transactionId: match.transactionId,
      mode: match.mode,
      amountDifference: match.amountDifference,
      warnings: match.warnings,
      errors: match.errors,
    };
  const gap = plan.gaps.find((item) => item.rowId === rowId);
  return gap ? { status: "gap" as const, unmatched: gap.unmatched } : { status: "not_selected" as const };
}

/**
 * A matched row isn't saved: the logged entry keeps its own label and
 * category, so the row only needs review for its amount or match problems.
 */
function reconciledReviews<R extends { id: string }>(
  plan: ReconcilePlan,
  rows: R[],
  reviews: ReturnType<typeof reviewDraftRows>,
) {
  return rows.map((row, index) => {
    const match = plan.matched.find((item) => item.rowId === row.id);
    const review = reviews[index];
    if (!match) return review;
    const reasons = [
      ...review.amountErrors,
      ...match.errors,
      ...match.warnings,
    ];
    return {
      ...review,
      labelling: false,
      reconciliation: false,
      needsReview: reasons.length > 0,
      pendingProposals: 0,
      reasons: [`Matches logged entry "${match.entry.label || match.entry.description}" (${match.entry.date})`, ...reasons],
    };
  });
}

export class HermesWorkflowService {
  static async cleanupExpiredData(now = new Date()) {
    return cleanupExpiredWorkflowData(prisma, now);
  }

  static async registerStatement(
    userId: string,
    file: {
      originalname: string;
      mimetype: string;
      buffer: Buffer;
      size: number;
    },
    actor: Actor,
  ) {
    const sha256 = createHash("sha256").update(file.buffer).digest("hex");
    const existing = await prisma.statementFile.findUnique({
      where: { userId_sha256: { userId, sha256 } },
    });
    // Uploads are deduplicated by content; a file the user deleted is stored again.
    if (existing && !existing.deletedAt)
      return { ...publicFile(existing), duplicate: true };

    await mkdir(STORAGE_ROOT, { recursive: true, mode: 0o700 });
    const filename = sanitizeStatementFilename(file.originalname);
    const id = existing?.id || `upload_${randomBytes(12).toString("hex")}`;
    const storagePath = path.join(STORAGE_ROOT, id);
    const temporaryPath = `${storagePath}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temporaryPath, file.buffer, { mode: 0o600 });
    await rename(temporaryPath, storagePath);

    const record = await prisma.$transaction(async (tx) => {
      const next = existing
        ? await tx.statementFile.update({
            where: { id },
            data: {
              filename,
              contentType: file.mimetype || "application/octet-stream",
              storagePath,
              sizeBytes: file.size,
              status: "available",
              deletedAt: null,
              createdAt: new Date(),
            },
          })
        : await tx.statementFile.create({
            data: {
              id,
              userId,
              filename,
              contentType: file.mimetype || "application/octet-stream",
              storagePath,
              sha256,
              sizeBytes: file.size,
            },
          });
      await audit(tx, userId, actor, {
        toolName: "register_statement",
        targetType: "statement_file",
        targetId: next.id,
        metadata: { sha256, sizeBytes: file.size },
      });
      return next;
    });
    return { ...publicFile(record), duplicate: false };
  }

  /**
   * Stage rows extracted from a document (for example by the chat assistant) so they follow the
   * normal review, duplicate check and approval flow. Import rules apply as for parsed statements.
   */
  static async createDraftFromRows(
    userId: string,
    input: {
      sourceFileId?: string | null;
      sourceFilename: string;
      rows: Array<Record<string, unknown>>;
      rowsAreDistinct: boolean;
      /** Stage trip rows for this trip instead of main-ledger rows (no import rules apply). */
      targetTripId?: string | null;
    },
    actor: Actor,
  ) {
    const mode = input.targetTripId ? "trip" : "main";
    if (input.targetTripId && !(await prisma.trip.findFirst({ where: { id: input.targetTripId, userId }, select: { id: true } })))
      throw Object.assign(new Error("Trip not found"), { status: 404 });
    const file = input.sourceFileId
      ? await prisma.statementFile.findFirst({
          where: { id: input.sourceFileId, userId, deletedAt: null },
        })
      : null;
    if (input.sourceFileId && !file)
      throw Object.assign(new Error("Source document not found"), { status: 404 });
    const sourceSha256 = createHash("sha256")
      .update(JSON.stringify({ file: file?.sha256 ?? null, rows: input.rows, ...(input.targetTripId ? { tripId: input.targetTripId } : {}) }))
      .digest("hex");
    const existing = await prisma.importDraft.findFirst({
      where: {
        userId,
        sourceSha256,
        mode,
        status: { notIn: ["committed", "discarded", "failed"] },
      },
      include: { rows: { orderBy: { rowIndex: "asc" } } },
    });
    if (existing) return { ...existing, duplicate: true };
    // Trip rows keep what the assistant mapped; main-ledger import rules don't apply to them.
    const ruled = input.targetTripId
      ? input.rows
      : await enrichImportRows(userId, { filename: input.sourceFilename }, input.rows);
    return prisma.$transaction(async (tx) => {
      // Checked again under a lock: another conversation may have staged the same rows.
      await lockDraftSource(tx, userId, sourceSha256, mode);
      const raced = await tx.importDraft.findFirst({
        where: {
          userId,
          sourceSha256,
          mode,
          status: { notIn: ["committed", "discarded", "failed"] },
        },
        include: { rows: { orderBy: { rowIndex: "asc" } } },
      });
      if (raced) return { ...raced, duplicate: true };
      const draft = await tx.importDraft.create({
        data: {
          userId,
          mode,
          targetTripId: input.targetTripId ?? null,
          parserId: ASSISTANT_ROWS_PARSER_ID,
          parserVersion: "assistant",
          sourceFilename: input.sourceFilename,
          sourceFileId: file?.id ?? null,
          sourceSha256,
          status: "review",
          expiresAt: new Date(Date.now() + SEVEN_DAYS_MS),
        },
      });
      await tx.importDraftRow.createMany({
        data: ruled.map((transaction, rowIndex) => {
          const metadata = {
            ...((transaction as any).metadata || {}),
            ...(input.rowsAreDistinct ? { distinctWithinDraft: true } : {}),
          };
          const fixedRuleId = String(metadata.fixedRuleId || "");
          return {
            draftId: draft.id,
            rowIndex,
            parsedPayload: input.rows[rowIndex] as Prisma.InputJsonValue,
            currentPayload: { ...transaction, metadata } as unknown as Prisma.InputJsonValue,
            reviewStatus: fixedRuleId ? "auto_applied" : "unresolved",
            provenance: {
              source: "assistant",
              ...(fixedRuleId ? { fixedRuleId } : {}),
            } as Prisma.InputJsonValue,
          };
        }),
      });
      await audit(tx, userId, actor, {
        toolName: "stage_rows",
        targetType: "import_draft",
        targetId: draft.id,
        metadata: { rowCount: ruled.length, sourceFileId: file?.id ?? null },
      });
      return {
        ...(await tx.importDraft.findUniqueOrThrow({
          where: { id: draft.id },
          include: { rows: { orderBy: { rowIndex: "asc" } } },
        })),
        duplicate: false,
      };
    });
  }

  /**
   * Append rows to an open staged import, for transactions its source shows but the parser
   * missed. The rows get the import's rules and go through its review like parsed rows;
   * provenance and metadata.addedRow record who added them and why. Re-parsing the import
   * replaces them along with the parsed rows.
   */
  static async addDraftRows(
    userId: string,
    draftId: string,
    input: {
      expectedVersion: number;
      reason: string;
      rows: Array<Record<string, unknown>>;
    },
    actor: Actor,
  ) {
    const draft = await prisma.importDraft.findFirst({
      where: { id: draftId, userId },
      include: { rows: { orderBy: { rowIndex: "asc" } } },
    });
    if (!draft)
      throw Object.assign(new Error("Import draft not found"), { status: 404 });
    if (draft.mode !== "main")
      throw Object.assign(new Error("Rows can only be added to main-ledger imports"), {
        status: 400,
      });
    // Missing payloads get the account the import's rows already share.
    const accounts = [
      ...new Set(
        draft.rows
          .map((row) => (row.currentPayload as Record<string, unknown>).accountIdentifier)
          .filter((value): value is string => typeof value === "string" && value !== ""),
      ),
    ];
    const rows = input.rows.map((row) => ({
      ...row,
      accountIdentifier:
        row.accountIdentifier || (accounts.length === 1 ? accounts[0] : undefined),
      metadata: {
        ...((row.metadata as Record<string, unknown> | undefined) || {}),
        addedRow: { by: actor.actorId || actor.actorType, reason: input.reason },
      },
    }));
    const ruled = await enrichImportRows(
      userId,
      { filename: draft.sourceFilename, parserId: draft.parserId || undefined },
      rows,
    );
    return runInTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM import_drafts WHERE id = ${draftId} AND user_id = ${userId} FOR UPDATE`;
      const parent = await tx.importDraft.findUniqueOrThrow({ where: { id: draftId } });
      if (["committed", "discarded", "expired", "failed", "inspecting"].includes(parent.status))
        throw Object.assign(new Error(`Cannot add rows to a ${parent.status} draft`), {
          status: 409,
        });
      if (parent.version !== input.expectedVersion)
        throw Object.assign(new Error("Import draft is stale"), { status: 409 });
      const last = await tx.importDraftRow.findFirst({
        where: { draftId },
        orderBy: { rowIndex: "desc" },
        select: { rowIndex: true },
      });
      const firstIndex = (last?.rowIndex ?? -1) + 1;
      await tx.importDraftRow.createMany({
        data: ruled.map((transaction, offset) => {
          const fixedRuleId = String(
            ((transaction as any).metadata as Record<string, unknown> | undefined)
              ?.fixedRuleId || "",
          );
          return {
            draftId,
            rowIndex: firstIndex + offset,
            parsedPayload: rows[offset] as Prisma.InputJsonValue,
            currentPayload: transaction as unknown as Prisma.InputJsonValue,
            reviewStatus: fixedRuleId ? "auto_applied" : "unresolved",
            provenance: {
              source: "added_row",
              addedBy: actor.actorId || actor.actorType,
              reason: input.reason,
              ...(fixedRuleId ? { fixedRuleId } : {}),
            } as Prisma.InputJsonValue,
          };
        }),
      });
      const next = await tx.importDraft.update({
        where: { id: draftId },
        data: {
          status: "review",
          version: { increment: 1 },
          validationHash: null,
          commitTokenHash: null,
          commitTokenExpiresAt: null,
        },
      });
      const added = await tx.importDraftRow.findMany({
        where: { draftId, rowIndex: { gte: firstIndex } },
        orderBy: { rowIndex: "asc" },
      });
      await audit(tx, userId, actor, {
        toolName: "add_import_draft_rows",
        targetType: "import_draft",
        targetId: draftId,
        afterValue: added.map((row) => row.currentPayload) as Prisma.InputJsonValue,
        metadata: { rowCount: added.length, reason: input.reason, draftVersion: next.version },
      });
      return { draft: next, rows: added };
    });
  }

  static async createDraft(
    userId: string,
    input: {
      fileRef: string;
      mode: "main" | "trip";
      parserId?: string;
      targetTripId?: string;
    },
    actor: Actor,
  ) {
    const file = await prisma.statementFile.findFirst({
      where: {
        id: input.fileRef,
        userId,
        status: "available",
        deletedAt: null,
      },
    });
    if (!file) {
      throw Object.assign(new Error("Statement file not found or deleted"), {
        status: 404,
      });
    }
    if (input.mode === "trip" && !input.targetTripId) {
      throw Object.assign(
        new Error("targetTripId is required for a trip draft"),
        { status: 400 },
      );
    }
    if (input.targetTripId) {
      const trip = await prisma.trip.findFirst({
        where: { id: input.targetTripId, userId },
      });
      if (!trip)
        throw Object.assign(new Error("Target trip not found"), {
          status: 404,
        });
    }

    const draft = await prisma.$transaction(async (tx) => {
      // Two conversations can stage the same statement at once; one draft results.
      await lockDraftSource(tx, userId, file.sha256, input.mode);
      const duplicate = await tx.importDraft.findFirst({
        where: {
          userId,
          sourceSha256: file.sha256,
          mode: input.mode,
          status: { notIn: ["committed", "discarded", "failed"] },
        },
        include: { rows: { orderBy: { rowIndex: "asc" } } },
      });
      if (duplicate) return { ...duplicate, duplicate: true as const };
      const next = await tx.importDraft.create({
        data: {
          userId,
          mode: input.mode,
          parserId: input.parserId,
          sourceFilename: file.filename,
          sourceFileId: file.id,
          sourceSha256: file.sha256,
          targetTripId: input.targetTripId,
          expiresAt: new Date(Date.now() + SEVEN_DAYS_MS),
        },
      });
      await audit(tx, userId, actor, {
        toolName: "create_import_draft",
        targetType: "import_draft",
        targetId: next.id,
        afterValue: {
          mode: next.mode,
          parserId: next.parserId,
          fileRef: file.id,
        },
      });
      return { ...next, rows: [], duplicate: false as const };
    });
    return draft;
  }

  static async listDrafts(userId: string, status?: string) {
    const drafts = await prisma.importDraft.findMany({
      where: { userId, ...(status ? { status } : {}) },
      select: {
        id: true,
        mode: true,
        parserId: true,
        sourceFilename: true,
        sourceFileId: true,
        status: true,
        version: true,
        targetTripId: true,
        expiresAt: true,
        committedAt: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { rows: true, proposals: true } },
        rows: {
          orderBy: { rowIndex: "asc" },
          select: {
            reviewStatus: true,
            selected: true,
            currentPayload: true,
            proposals: {
              select: {
                status: true,
                proposedLinkage: true,
                proposedTripEntryType: true,
                proposedLabel: true,
                proposedCategoryId: true,
                reason: true,
              },
            },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    });
    // Drafts joined by reimbursement links must be committed together.
    const pairs = await prisma.$queryRaw<Array<{ a: string; b: string }>>`
      SELECT DISTINCT ra.draft_id AS a, rb.draft_id AS b
      FROM reimbursement_links l
      JOIN import_draft_rows ra ON ra.id = l.reimbursement_draft_row_id
      JOIN import_draft_rows rb ON rb.id = l.expense_draft_row_id
      WHERE l.user_id = ${userId} AND ra.draft_id <> rb.draft_id`;
    const linked = new Map<string, Set<string>>();
    for (const { a, b } of pairs) {
      if (!linked.has(a)) linked.set(a, new Set());
      if (!linked.has(b)) linked.set(b, new Set());
      linked.get(a)!.add(b);
      linked.get(b)!.add(a);
    }
    return drafts.map(({ rows, ...draft }) => ({
      ...draft,
      reviewSummary: summarizeDraftReview(rows, { runningBalance: draft.mode === "main" }),
      linkedDraftIds: [...(linked.get(draft.id) || [])],
    }));
  }

  static async getDraft(userId: string, draftId: string) {
    let draft = await prisma.importDraft.findFirst({
      where: { id: draftId, userId },
      include: {
        rows: {
          orderBy: { rowIndex: "asc" },
          include: { proposals: { orderBy: { createdAt: "desc" } } },
        },
        jobs: { orderBy: { createdAt: "desc" } },
        proposals: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!draft)
      throw Object.assign(new Error("Import draft not found"), { status: 404 });
    if (
      draft.mode === "main" &&
      !["committed", "discarded", "expired"].includes(draft.status) &&
      draft.rows.length > 0
    ) {
      await TransactionService.bootstrapDefaultImportRules(userId);
      const currentPayloads = draft.rows.map(
        (row) => row.currentPayload as Record<string, unknown>,
      );
      const ruleApplied = await TransactionService.applyImportRules(
        userId,
        draft.parserId || undefined,
        currentPayloads as never[],
      );
      const changed = draft.rows.flatMap((row, index) =>
        JSON.stringify(currentPayloads[index]) ===
        JSON.stringify(ruleApplied[index])
          ? []
          : [{ row, payload: ruleApplied[index] }],
      );
      if (changed.length > 0) {
        const activeDraftId = draft.id;
        await prisma.$transaction(async (tx) => {
          for (const { row, payload } of changed) {
            const fixedRuleId = String(
              (payload.metadata as Record<string, unknown> | undefined)
                ?.fixedRuleId || "",
            );
            await tx.importDraftRow.update({
              where: { id: row.id },
              data: {
                currentPayload: payload as unknown as Prisma.InputJsonValue,
                reviewStatus: "auto_applied",
                version: { increment: 1 },
                provenance: {
                  source: "fixed_rule",
                  fixedRuleId,
                } as Prisma.InputJsonValue,
              },
            });
            await tx.classificationProposal.updateMany({
              where: { draftRowId: row.id, status: "proposed" },
              data: { status: "stale", decidedAt: new Date() },
            });
          }
          await tx.importDraft.update({
            where: { id: activeDraftId },
            data: {
              status: "review",
              version: { increment: 1 },
              validationHash: null,
              commitTokenHash: null,
              commitTokenExpiresAt: null,
            },
          });
          await audit(
            tx,
            userId,
            { actorType: "system" },
            {
              toolName: "apply_fixed_rules_to_import_draft",
              targetType: "import_draft",
              targetId: activeDraftId,
              metadata: { updatedRows: changed.length },
            },
          );
        });
        draft = await prisma.importDraft.findFirst({
          where: { id: draftId, userId },
          include: {
            rows: {
              orderBy: { rowIndex: "asc" },
              include: { proposals: { orderBy: { createdAt: "desc" } } },
            },
            jobs: { orderBy: { createdAt: "desc" } },
            proposals: { orderBy: { createdAt: "desc" } },
          },
        });
        if (!draft)
          throw Object.assign(new Error("Import draft not found"), {
            status: 404,
          });
      }
    }
    const decorated = await decorateDraftRows(prisma, userId, draft.rows);
    const rows =
      draft.mode === "trip"
        ? decorated.map((row, index) => ({ ...row, currentPayload: draft.rows[index].currentPayload }))
        : decorated;
    const reviewOptions = { runningBalance: draft.mode === "main" };
    const reviews = reviewDraftRows(rows, reviewOptions);
    const reconcile = await loadReconcilePlan(prisma, userId, draft);
    const rowReviews = reconcile ? reconciledReviews(reconcile, rows, reviews) : reviews;
    return {
      ...draft,
      reviewSummary: reconcile
        ? { ...summarizeDraftReview(rows, reviewOptions), needsReview: rowReviews.filter((r) => r.needsReview).length, ready: rowReviews.filter((r) => !r.needsReview).length }
        : summarizeDraftReview(rows, reviewOptions),
      reconcile,
      rows: rows.map((row, index) => ({
        ...row,
        review: rowReviews[index],
        ...(reconcile ? { reconcile: rowReconcile(reconcile, row.id) } : {}),
      })),
    };
  }

  /** Run a draft's statement through a parser's current version; main drafts get import rules and suggestions. */
  static async runDraftParser(
    userId: string,
    draft: {
      mode: string;
      sourceFilename: string;
      sourceFile: { storagePath: string; contentType: string };
    },
    parserId: string,
  ) {
    const bytes = await readFile(draft.sourceFile.storagePath);
    const form = new FormData();
    form.append(
      "file",
      new Blob([bytes], { type: draft.sourceFile.contentType }),
      draft.sourceFilename,
    );
    form.append("parserId", parserId);
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN;
    if (!internalToken)
      throw new Error("INTERNAL_SERVICE_TOKEN is required for parser calls");
    const response = await fetch(new URL("/parse", PARSER_SERVICE_URL), {
      method: "POST",
      body: form,
      headers: {
        "X-Internal-Service-Token": internalToken,
        "X-Authenticated-User-Id": userId,
      },
    });
    const result = (await response.json()) as {
      error?: string;
      parserVersion?: string;
      transactions?: Array<Record<string, unknown>>;
    };
    if (!response.ok || !Array.isArray(result.transactions)) {
      throw new Error(result.error || `Parser returned ${response.status}`);
    }
    const parsedTransactions =
      draft.mode === "main"
        ? await enrichImportRows(
            userId,
            { filename: draft.sourceFilename, parserId },
            result.transactions,
          )
        : result.transactions;
    return {
      result: result as typeof result & { transactions: Array<Record<string, unknown>> },
      parsedTransactions: parsedTransactions as Array<Record<string, unknown>>,
    };
  }

  static async parseDraft(
    userId: string,
    draftId: string,
    parserId: string,
    actor: Actor,
  ) {
    const draft = await prisma.importDraft.findFirst({
      where: { id: draftId, userId },
      include: { sourceFile: true },
    });
    if (!draft?.sourceFile || draft.sourceFile.deletedAt) {
      throw Object.assign(new Error("Draft source file is unavailable"), {
        status: 404,
      });
    }
    if (["committed", "discarded"].includes(draft.status)) {
      throw Object.assign(new Error(`Cannot parse a ${draft.status} draft`), {
        status: 409,
      });
    }

    await prisma.importDraft.update({
      where: { id: draft.id },
      data: { status: "inspecting", error: null },
    });
    try {
      const { result, parsedTransactions } = await this.runDraftParser(
        userId,
        { ...draft, sourceFile: draft.sourceFile },
        parserId,
      );
      return await runInTransaction(async (tx) => {
        await removeDraftLinks(tx, userId, draft.id);
        await tx.classificationProposal.deleteMany({
          where: { draftId: draft.id },
        });
        await tx.classificationJob.deleteMany({ where: { draftId: draft.id } });
        await tx.importDraftRow.deleteMany({ where: { draftId: draft.id } });
        if (parsedTransactions.length > 0) {
          await tx.importDraftRow.createMany({
            data: parsedTransactions.map((transaction, rowIndex) => {
              const fixedRuleId = String(
                (transaction.metadata as Record<string, unknown> | undefined)
                  ?.fixedRuleId || "",
              );
              return {
                draftId: draft.id,
                rowIndex,
                parsedPayload: result.transactions[
                  rowIndex
                ] as Prisma.InputJsonValue,
                currentPayload: transaction as unknown as Prisma.InputJsonValue,
                reviewStatus: fixedRuleId ? "auto_applied" : "unresolved",
                provenance: {
                  parserId,
                  fields: { parser: Object.keys(transaction) },
                  ...(fixedRuleId ? { source: "fixed_rule", fixedRuleId } : {}),
                } as Prisma.InputJsonValue,
              };
            }),
          });
        }
        const next = await tx.importDraft.update({
          where: { id: draft.id },
          data: {
            parserId,
            parserVersion: result.parserVersion || "registry-current",
            // Overrides name rows by id; the parse replaced every row.
            reconcileOverrides: Prisma.DbNull,
            status: "review",
            version: { increment: 1 },
            validationHash: null,
            commitTokenHash: null,
            commitTokenExpiresAt: null,
          },
          include: { rows: { orderBy: { rowIndex: "asc" } } },
        });
        await audit(tx, userId, actor, {
          toolName: "parse_import_draft",
          targetType: "import_draft",
          targetId: draft.id,
          metadata: { parserId, rowCount: parsedTransactions.length },
        });
        return next;
      });
    } catch (error) {
      await prisma.importDraft.update({
        where: { id: draft.id },
        data: {
          status: "failed",
          error: error instanceof Error ? error.message : "Parser failed",
        },
      });
      throw error;
    }
  }

  static async updateRow(
    userId: string,
    draftId: string,
    rowId: string,
    input: {
      expectedVersion: number;
      currentPayload?: Record<string, unknown>;
      selected?: boolean;
      reviewStatus?: string;
    },
    actor: Actor,
  ) {
    return runInTransaction(async (tx) => {
      // Lock first so two devices saving the same version cannot both pass the check.
      await tx.$queryRaw`SELECT r.id FROM import_draft_rows r JOIN import_drafts d ON d.id = r.draft_id WHERE r.id = ${rowId} AND r.draft_id = ${draftId} AND d.user_id = ${userId} FOR UPDATE OF r`;
      const row = await tx.importDraftRow.findFirst({
        where: { id: rowId, draftId, draft: { userId } },
      });
      if (!row)
        throw Object.assign(new Error("Draft row not found"), { status: 404 });
      const parent = await tx.importDraft.findFirst({
        where: { id: draftId, userId },
      });
      if (
        !parent ||
        ["committed", "discarded", "expired"].includes(parent.status)
      )
        throw Object.assign(new Error("This draft is closed or expired"), {
          status: 409,
        });
      if (row.version !== input.expectedVersion) {
        throw Object.assign(new Error("Draft row is stale"), { status: 409 });
      }
      const updated = await tx.importDraftRow.update({
        where: { id: row.id },
        data: {
          ...(input.currentPayload !== undefined
            ? {
                currentPayload: storedPayloadFor(
                  parent.mode,
                  input.currentPayload,
                ) as Prisma.InputJsonValue,
              }
            : {}),
          ...(input.selected !== undefined ? { selected: input.selected } : {}),
          ...(input.reviewStatus ? { reviewStatus: input.reviewStatus } : {}),
          version: { increment: 1 },
        },
      });
      const linkWarnings =
        input.currentPayload !== undefined
          ? await applyLinkageFor(
              parent.mode,
              tx,
              userId,
              { id: row.id, draftId, previousPayload: row.currentPayload },
              input.currentPayload,
            )
          : [];
      const draft = await tx.importDraft.update({
        where: { id: draftId },
        data: {
          version: { increment: 1 },
          status: "review",
          validationHash: null,
          commitTokenHash: null,
        },
      });
      if (input.currentPayload !== undefined)
        await tx.classificationProposal.updateMany({
          where: { draftRowId: row.id, status: "proposed" },
          data: { status: "stale", decidedAt: new Date() },
        });
      if (input.currentPayload === undefined)
        await tx.classificationProposal.updateMany({
          where: {
            draftRowId: row.id,
            status: "proposed",
            inputRowVersion: row.version,
          },
          data: { inputRowVersion: updated.version },
        });
      await audit(tx, userId, actor, {
        toolName: "update_import_draft_row",
        targetType: "import_draft_row",
        targetId: row.id,
        beforeValue: row.currentPayload as Prisma.InputJsonValue,
        afterValue: updated.currentPayload as Prisma.InputJsonValue,
        metadata: { draftVersion: draft.version },
      });
      return { ...updated, linkWarnings };
    });
  }

  /**
   * Override the reconcile plan: match a row to another logged entry (or to
   * none, or back to automatic), and choose what happens to logged entries the
   * statement doesn't show (keep, delete, move to another account). Nothing
   * changes in the ledger until the draft is committed.
   */
  static async reconcileDraft(
    userId: string,
    draftId: string,
    input: OverrideInput & { expectedVersion: number },
    actor: Actor,
  ) {
    await runInTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM import_drafts WHERE id = ${draftId} AND user_id = ${userId} FOR UPDATE`;
      const draft = await tx.importDraft.findFirst({
        where: { id: draftId, userId },
        include: { rows: { orderBy: { rowIndex: "asc" } } },
      });
      if (!draft)
        throw Object.assign(new Error("Import draft not found"), { status: 404 });
      if (["committed", "discarded", "expired"].includes(draft.status))
        throw Object.assign(new Error("This draft is closed or expired"), { status: 409 });
      if (draft.version !== input.expectedVersion)
        throw Object.assign(new Error("Import draft is stale"), { status: 409 });
      let overrides;
      try {
        overrides = await nextOverrides(tx, userId, draft, input);
      } catch (error) {
        if (error instanceof ReconcileError)
          throw Object.assign(new Error(error.message), { status: error.status });
        throw error;
      }
      await tx.importDraft.update({
        where: { id: draft.id },
        data: {
          reconcileOverrides: overrides as Prisma.InputJsonValue,
          version: { increment: 1 },
          status: "review",
          validationHash: null,
          commitTokenHash: null,
          commitTokenExpiresAt: null,
        },
      });
      await audit(tx, userId, actor, {
        toolName: "reconcile_import_draft",
        targetType: "import_draft",
        targetId: draft.id,
        beforeValue: (draft.reconcileOverrides ?? null) as Prisma.InputJsonValue,
        afterValue: overrides as Prisma.InputJsonValue,
      });
    });
    const draft = await this.getDraft(userId, draftId);
    return { draftId, version: draft.version, reconcile: draft.reconcile };
  }

  static async assignDraftAccount(
    userId: string,
    draftId: string,
    input: {
      expectedVersion: number;
      accountIdentifier: string;
      selectedOnly: boolean;
    },
    actor: Actor,
  ) {
    const accountIdentifier = input.accountIdentifier.trim();
    if (!accountIdentifier)
      throw Object.assign(new Error("Account identifier is required"), {
        status: 400,
      });
    return prisma.$transaction(async (tx) => {
      const [draft, account] = await Promise.all([
        tx.importDraft.findFirst({
          where: { id: draftId, userId },
          include: { rows: true },
        }),
        tx.accountIdentifier.findUnique({
          where: { userId_accountIdentifier: { userId, accountIdentifier } },
        }),
      ]);
      if (!draft)
        throw Object.assign(new Error("Import draft not found"), {
          status: 404,
        });
      if (draft.mode !== "main")
        throw Object.assign(
          new Error("Accounts can only be assigned to main-ledger drafts"),
          { status: 409 },
        );
      if (["committed", "discarded"].includes(draft.status)) {
        throw Object.assign(new Error(`Cannot edit a ${draft.status} draft`), {
          status: 409,
        });
      }
      if (draft.version !== input.expectedVersion)
        throw Object.assign(new Error("Import draft is stale"), {
          status: 409,
        });
      if (!account)
        throw Object.assign(
          new Error("Create the account before assigning it to a draft"),
          { status: 409 },
        );
      const rows = draft.rows.filter(
        (row) => !input.selectedOnly || row.selected,
      );
      if (rows.length === 0)
        throw Object.assign(new Error("No matching draft rows to update"), {
          status: 409,
        });
      await Promise.all(
        rows.map((row) =>
          tx.importDraftRow.update({
            where: { id: row.id },
            data: {
              currentPayload: {
                ...(row.currentPayload as Record<string, unknown>),
                accountIdentifier: account.accountIdentifier,
              } as Prisma.InputJsonValue,
              reviewStatus: "edited",
              version: { increment: 1 },
            },
          }),
        ),
      );
      const updated = await tx.importDraft.update({
        where: { id: draft.id },
        data: {
          version: { increment: 1 },
          status: "review",
          validationHash: null,
          commitTokenHash: null,
          commitTokenExpiresAt: null,
          commitTokenUsedAt: null,
        },
        include: { rows: { orderBy: { rowIndex: "asc" } } },
      });
      await audit(tx, userId, actor, {
        toolName: "assign_import_draft_account",
        targetType: "import_draft",
        targetId: draft.id,
        afterValue: {
          accountIdentifier: account.accountIdentifier,
          updatedCount: rows.length,
        },
      });
      return { draft: updated, account, updatedCount: rows.length };
    });
  }

  static async submitProposals(
    userId: string,
    draftId: string,
    input: {
      inputVersion: number;
      jobId?: string;
      model: string;
      effort?: string;
      promptVersion: string;
      proposals: ProposalInput[];
    },
    actor: Actor,
  ) {
    return prisma.$transaction(async (tx) => {
      const requested = input.proposals.map((proposal) => ({
        proposal,
        payloadHash: hashValue({
          ...proposal,
          draftId,
          inputDraftVersion: input.inputVersion,
          model: input.model,
          effort: input.effort,
          promptVersion: input.promptVersion,
        }),
      }));
      const existingIdempotent = await tx.classificationProposal.findMany({
        where: {
          idempotencyKey: {
            in: requested.map((item) => item.proposal.idempotencyKey),
          },
        },
      });
      if (existingIdempotent.length === requested.length) {
        const existingByKey = new Map(
          existingIdempotent.map((proposal) => [
            proposal.idempotencyKey,
            proposal,
          ]),
        );
        return requested.map(({ proposal, payloadHash }) => {
          const existing = existingByKey.get(proposal.idempotencyKey);
          if (
            !existing ||
            existing.draftId !== draftId ||
            existing.payloadHash !== payloadHash
          ) {
            throw Object.assign(
              new Error("Idempotency key was reused with different content"),
              { status: 409 },
            );
          }
          return existing;
        });
      }
      const draft = await tx.importDraft.findFirst({
        where: { id: draftId, userId },
      });
      if (!draft)
        throw Object.assign(new Error("Import draft not found"), {
          status: 404,
        });
      if (draft.version !== input.inputVersion)
        throw Object.assign(new Error("Import draft is stale"), {
          status: 409,
        });
      const rows = await tx.importDraftRow.findMany({
        where: {
          draftId,
          id: { in: input.proposals.map((proposal) => proposal.draftRowId) },
        },
      });
      const rowById = new Map(rows.map((row) => [row.id, row]));
      const categoryIds = [
        ...new Set(
          input.proposals
            .map((item) => item.proposedCategoryId)
            .filter(Boolean),
        ),
      ] as string[];
      if (categoryIds.length) {
        const owned = await tx.category.count({
          where: { userId, id: { in: categoryIds } },
        });
        if (owned !== categoryIds.length)
          throw Object.assign(new Error("A proposed category is invalid"), {
            status: 400,
          });
      }
      const tripIds = [
        ...new Set(
          input.proposals.map((item) => item.proposedTripId).filter(Boolean),
        ),
      ] as string[];
      if (tripIds.length) {
        const owned = await tx.trip.count({
          where: { userId, id: { in: tripIds } },
        });
        if (owned !== tripIds.length)
          throw Object.assign(new Error("A proposed trip is invalid"), {
            status: 400,
          });
      }
      const walletIds = [
        ...new Set(
          input.proposals.map((item) => item.proposedWalletId).filter(Boolean),
        ),
      ] as string[];
      if (walletIds.length) {
        const owned = await tx.wallet.count({
          where: { id: { in: walletIds }, trip: { userId } },
        });
        if (owned !== walletIds.length)
          throw Object.assign(new Error("A proposed wallet is invalid"), {
            status: 400,
          });
      }

      const created = [];
      let autoAppliedCount = 0;
      for (const proposal of input.proposals) {
        const row = rowById.get(proposal.draftRowId);
        if (!row)
          throw Object.assign(new Error("A proposed draft row is invalid"), {
            status: 400,
          });
        if (row.version !== proposal.inputRowVersion)
          throw Object.assign(new Error("A proposed draft row is stale"), {
            status: 409,
          });
        const payloadHash = requested.find(
          (item) => item.proposal === proposal,
        )!.payloadHash;
        const prior = await tx.classificationProposal.findUnique({
          where: { idempotencyKey: proposal.idempotencyKey },
        });
        if (prior) {
          if (prior.payloadHash !== payloadHash || prior.draftId !== draftId) {
            throw Object.assign(
              new Error("Idempotency key was reused with different content"),
              { status: 409 },
            );
          }
          created.push(prior);
          continue;
        }
        const autoApply = proposalCanAutoApply(proposal);
        const next = await tx.classificationProposal.create({
          data: {
            draftId,
            jobId: input.jobId,
            draftRowId: row.id,
            inputDraftVersion: input.inputVersion,
            inputRowVersion: proposal.inputRowVersion,
            proposedLabel: proposal.proposedLabel,
            proposedCategoryId: proposal.proposedCategoryId,
            proposedLinkage:
              (proposal.proposedLinkage as Prisma.InputJsonValue | undefined) ??
              Prisma.JsonNull,
            proposedTripId: proposal.proposedTripId,
            proposedTripEntryType: proposal.proposedTripEntryType,
            proposedWalletId: proposal.proposedWalletId,
            confidence: proposal.confidence,
            reason: proposal.reason,
            evidence:
              (proposal.evidence as Prisma.InputJsonValue | undefined) ??
              Prisma.JsonNull,
            model: input.model,
            effort: input.effort,
            promptVersion: input.promptVersion,
            status: autoApply ? "auto_applied" : "proposed",
            idempotencyKey: proposal.idempotencyKey,
            payloadHash,
            ...(autoApply ? { decidedAt: new Date() } : {}),
          },
        });
        if (autoApply) {
          autoAppliedCount += 1;
          const current = row.currentPayload as Record<string, unknown>;
          const updatedPayload = applyProposalPayload(current, proposal);
          await tx.importDraftRow.update({
            where: { id: row.id },
            data: {
              currentPayload: storedPayloadFor(
                draft.mode,
                updatedPayload,
              ) as Prisma.InputJsonValue,
              reviewStatus: "auto_applied",
              version: { increment: 1 },
              provenance: {
                source: "hermes",
                proposalId: next.id,
                model: input.model,
                promptVersion: input.promptVersion,
              },
            },
          });
          await applyLinkageFor(
            draft.mode,
            tx,
            userId,
            { id: row.id, draftId, previousPayload: current },
            updatedPayload,
          );
        } else {
          await tx.importDraftRow.update({
            where: { id: row.id },
            data: { reviewStatus: "proposed" },
          });
        }
        created.push(next);
      }
      if (autoAppliedCount > 0) {
        await tx.importDraft.update({
          where: { id: draftId },
          data: { version: { increment: 1 } },
        });
      }
      await audit(
        tx,
        userId,
        {
          ...actor,
          model: input.model,
          effort: input.effort,
          promptVersion: input.promptVersion,
        },
        {
          toolName: "submit_classification_proposals",
          targetType: "import_draft",
          targetId: draftId,
          metadata: { proposalCount: created.length },
        },
      );
      return created;
    });
  }

  static async decideProposal(
    userId: string,
    proposalId: string,
    decision: "accept" | "reject",
    actor: Actor,
  ) {
    return runInTransaction(async (tx) => {
      const proposal = await tx.classificationProposal.findFirst({
        where: { id: proposalId, draft: { userId } },
        include: { draft: true, draftRow: true },
      });
      if (!proposal)
        throw Object.assign(new Error("Proposal not found"), { status: 404 });
      if (
        ["committed", "discarded", "expired"].includes(proposal.draft.status)
      )
        throw Object.assign(new Error("This draft is closed or expired"), {
          status: 409,
        });
      if (proposal.status !== "proposed")
        throw Object.assign(
          new Error(`Proposal is already ${proposal.status}`),
          { status: 409 },
        );
      if (proposal.inputRowVersion !== proposal.draftRow.version) {
        await tx.classificationProposal.update({
          where: { id: proposal.id },
          data: { status: "stale", decidedAt: new Date() },
        });
        throw Object.assign(new Error("Proposal is stale"), { status: 409 });
      }
      if (decision === "accept") {
        // Decisions on other rows do not invalidate this row's unchanged payload.
        const payload = applyProposalPayload(
          proposal.draftRow.currentPayload as Record<string, unknown>,
          proposal,
        );
        await tx.importDraftRow.update({
          where: { id: proposal.draftRowId },
          data: {
            currentPayload: storedPayloadFor(proposal.draft.mode, payload) as Prisma.InputJsonValue,
            version: { increment: 1 },
            reviewStatus: "accepted",
            provenance: { source: "hermes", proposalId },
          },
        });
        await applyLinkageFor(
          proposal.draft.mode,
          tx,
          userId,
          {
            id: proposal.draftRowId,
            draftId: proposal.draftId,
            previousPayload: proposal.draftRow.currentPayload,
          },
          payload,
        );
      } else {
        await tx.importDraftRow.update({
          where: { id: proposal.draftRowId },
          data: { reviewStatus: "rejected" },
        });
      }
      const updated = await tx.classificationProposal.update({
        where: { id: proposal.id },
        data: {
          status: decision === "accept" ? "accepted" : "rejected",
          decidedAt: new Date(),
        },
      });
      if (decision === "accept")
        await tx.classificationProposal.updateMany({
          where: {
            draftRowId: proposal.draftRowId,
            status: "proposed",
            id: { not: proposal.id },
          },
          data: { status: "stale", decidedAt: new Date() },
        });
      await tx.importDraft.update({
        where: { id: proposal.draftId },
        data: { version: { increment: 1 } },
      });
      await audit(tx, userId, actor, {
        toolName: `${decision}_classification_proposal`,
        targetType: "classification_proposal",
        targetId: proposal.id,
      });
      return updated;
    });
  }

  static async createJob(
    userId: string,
    draftId: string,
    targetType: string,
    actor: Actor,
  ) {
    return prisma.$transaction(async (tx) => {
      const draft = await tx.importDraft.findFirst({
        where: { id: draftId, userId },
      });
      if (!draft)
        throw Object.assign(new Error("Import draft not found"), {
          status: 404,
        });
      const job = await tx.classificationJob.create({
        data: { userId, draftId, targetType, inputVersion: draft.version },
      });
      await audit(tx, userId, actor, {
        toolName: "create_classification_job",
        targetType: "classification_job",
        targetId: job.id,
      });
      return job;
    });
  }

  static async claimJob(
    userId: string,
    agentId: string,
    capabilities: string[],
    leaseSeconds = 300,
  ) {
    const now = new Date();
    const candidates = await prisma.classificationJob.findMany({
      where: {
        userId,
        OR: [
          { status: "queued" },
          { status: "claimed", leaseExpiresAt: { lt: now } },
        ],
      },
      orderBy: { createdAt: "asc" },
      take: 10,
    });
    const candidate = candidates.find(
      (job) =>
        capabilities.length === 0 || capabilities.includes(job.targetType),
    );
    if (!candidate) return null;
    const claimed = await prisma.classificationJob.updateMany({
      where: {
        id: candidate.id,
        OR: [
          { status: "queued" },
          { status: "claimed", leaseExpiresAt: { lt: now } },
        ],
      },
      data: {
        status: "claimed",
        claimedBy: agentId,
        capabilities,
        claimedAt: now,
        leaseExpiresAt: new Date(now.getTime() + leaseSeconds * 1000),
        attemptCount: { increment: 1 },
      },
    });
    if (claimed.count !== 1) return null;
    return prisma.classificationJob.findUnique({ where: { id: candidate.id } });
  }

  static async finishJob(
    userId: string,
    jobId: string,
    agentId: string,
    result: { success: boolean; retryable?: boolean; error?: string },
  ) {
    const job = await prisma.classificationJob.findFirst({
      where: { id: jobId, userId },
    });
    if (!job)
      throw Object.assign(new Error("Classification job not found"), {
        status: 404,
      });
    if (job.status !== "claimed" || job.claimedBy !== agentId)
      throw Object.assign(
        new Error("Classification job is not claimed by this agent"),
        { status: 409 },
      );
    return prisma.classificationJob.update({
      where: { id: job.id },
      data: result.success
        ? {
            status: "completed",
            completedAt: new Date(),
            leaseExpiresAt: null,
            error: null,
          }
        : {
            status: result.retryable ? "queued" : "failed",
            leaseExpiresAt: null,
            claimedBy: result.retryable ? null : job.claimedBy,
            error: result.error || "Agent failed",
          },
    });
  }

  static async validateDraft(
    userId: string,
    draftId: string,
    selection: string[] = [draftId],
  ) {
    const draft = await this.getDraft(userId, draftId);
    const selectedRows = draft.rows.filter((row) => row.selected);
    const errors: Array<{ rowId: string; rowIndex?: number; message: string }> = selectedRows.flatMap((row) =>
      validateDraftTransaction(
        row.currentPayload as Record<string, unknown>,
      ).map((message) => ({ rowId: row.id, rowIndex: row.rowIndex, message })),
    );
    // The running balance runs through every row, selected or not.
    const amountIssues = draftAmountIssues(
      draft.rows.map((row) => row.currentPayload),
      { runningBalance: draft.mode === "main" },
    );
    draft.rows.forEach((row, index) => {
      const message = amountIssues[index].runningBalance;
      if (row.selected && message)
        errors.push({ rowId: row.id, rowIndex: row.rowIndex, message });
    });
    const selectedAccountIdentifiers = selectedRows.map((row) =>
      String(
        (row.currentPayload as Record<string, unknown>).accountIdentifier || "",
      ).trim(),
    );
    const distinctAccountIdentifiers = [
      ...new Set(selectedAccountIdentifiers.filter(Boolean)),
    ];
    const knownAccounts =
      draft.mode === "main" && distinctAccountIdentifiers.length > 0
        ? await prisma.accountIdentifier.findMany({
            where: {
              userId,
              accountIdentifier: { in: distinctAccountIdentifiers },
            },
            select: { accountIdentifier: true },
          })
        : [];
    const knownIdentifiers = new Set(
      knownAccounts.map((account) => account.accountIdentifier),
    );
    selectedRows.forEach((row) => {
      validateDraftAccountAssignment(
        draft.mode,
        row.currentPayload as Record<string, unknown>,
        knownIdentifiers,
      ).forEach((message) =>
        errors.push({ rowId: row.id, rowIndex: row.rowIndex, message }),
      );
    });
    const linkCheck =
      draft.mode === "main"
        ? await validateDraftLinks(prisma, userId, [draftId], selection)
        : { errors: [], warnings: [], partnerDraftIds: [] as string[] };
    linkCheck.errors.forEach((issue) =>
      errors.push({ rowId: issue.rowId, rowIndex: issue.rowIndex, message: issue.message }),
    );
    const reconcile = draft.reconcile;
    const matchedRowIds = new Set((reconcile?.matched || []).map((match) => match.rowId));
    // Rows split into parts: the parts add up and carry the links (draft-split.ts).
    if (draft.mode === "main")
      (
        await draftSplitIssues(
          userId,
          selectedRows,
          new Map((reconcile?.matched || []).map((match) => [match.rowId, match.transactionId])),
        )
      ).forEach((issue) => errors.push(issue));
    for (const match of reconcile?.matched || [])
      for (const message of match.errors)
        errors.push({ rowId: match.rowId, rowIndex: match.rowIndex, message });
    for (const leftover of reconcile?.leftovers || [])
      for (const message of leftover.errors)
        errors.push({ rowId: "", message: `${leftover.entry.label || leftover.entry.description} (${leftover.entry.date}): ${message}` });
    const selectedRowIds = new Set(selectedRows.map((row) => row.id));
    // A matched row's proposals don't matter: the logged entry keeps its classification.
    const highImpact = draft.proposals.filter(
      (proposal) =>
        selectedRowIds.has(proposal.draftRowId) &&
        !matchedRowIds.has(proposal.draftRowId) &&
        proposal.status === "proposed" &&
        (proposal.proposedLinkage ||
          proposal.proposedTripEntryType === "reimbursement" ||
          proposal.proposedTripEntryType === "funding_in" ||
          proposal.proposedTripEntryType === "funding_out"),
    );
    return {
      valid:
        errors.length === 0 &&
        highImpact.length === 0 &&
        selectedRows.length > 0,
      draftVersion: draft.version,
      errors,
      warnings: [
        ...highImpact.map((proposal) => ({
          proposalId: proposal.id,
          rowId: proposal.draftRowId,
          rowIndex: draft.rows.find(row => row.id === proposal.draftRowId)?.rowIndex,
          transaction: draft.rows.find(row => row.id === proposal.draftRowId)?.currentPayload,
          message: "High-impact proposal requires review",
        })),
        ...linkCheck.warnings.map((issue) => ({
          rowId: issue.rowId,
          rowIndex: issue.rowIndex,
          message: issue.message,
        })),
      ],
      linkedDraftIds: linkCheck.partnerDraftIds,
      summary: {
        rows: draft.rows.length,
        selected: selectedRows.length,
        autoApplied: draft.proposals.filter(
          (proposal) => proposal.status === "auto_applied",
        ).length,
        needsReview: summarizeDraftReview(draft.rows, { runningBalance: draft.mode === "main" }).needsReview,
        accountIdentifiers: distinctAccountIdentifiers,
        missingAccountAssignments: selectedAccountIdentifiers.filter(
          (value) => !value,
        ).length,
        unknownAccountIdentifiers: distinctAccountIdentifiers.filter(
          (value) => !knownIdentifiers.has(value),
        ),
        ...(reconcile ? { reconcile: reconcile.summary } : {}),
      },
      // An unknown identifier is a question for the user, not an account to make up.
      accountQuestions: await draftAccountQuestions(
        userId,
        draft.mode === "main" ? distinctAccountIdentifiers.filter((value) => !knownIdentifiers.has(value)) : [],
      ),
      ...(reconcile
        ? {
            reconcile: {
              ...reconcile.summary,
              amountWarnings: reconcile.matched
                .filter((match) => match.warnings.length)
                .map((match) => ({ rowId: match.rowId, rowIndex: match.rowIndex, transactionId: match.transactionId, warnings: match.warnings })),
            },
          }
        : {}),
    };
  }

  static async prepareCommit(
    userId: string,
    draftId: string,
    actor: Actor,
    selection: string[] = [draftId],
  ) {
    const validation = await this.validateDraft(userId, draftId, selection);
    if (!validation.valid) return validation;
    const draft = await this.getDraft(userId, draftId);
    const selected = draft.rows
      .filter((row) => row.selected)
      .map((row) => row.currentPayload as Record<string, unknown>);
    const found =
      draft.mode === "main"
        ? await TransactionService.checkImport(
            userId,
            selected.map(materializeDraftTransaction) as never[],
          )
        : { duplicates: [], cleanCount: selected.length };
    // A matched row confirms its logged entry instead of adding a row, so it can't duplicate one.
    const matchedRowIds = new Set((draft.reconcile?.matched || []).map((match) => match.rowId));
    const selectedRowsList = draft.rows.filter((row) => row.selected);
    const duplicates = {
      ...found,
      duplicates: found.duplicates.filter(
        (item) => !matchedRowIds.has(selectedRowsList[item.index]?.id),
      ),
    };
    const validationHash = hashValue({
      draftId,
      draftVersion: draft.version,
      selected: draft.rows
        .filter((row) => row.selected)
        .map((row) => ({
          id: row.id,
          version: row.version,
          payload: row.currentPayload,
        })),
      duplicates: duplicates.duplicates.map((item) => item.index),
      reconcile: reconcileSignature(draft.reconcile),
    });
    const expiresAt = new Date(Date.now() + COMMIT_TOKEN_TTL_MS);
    const confirmationToken = createCommitToken(
      {
        userId,
        draftId,
        draftVersion: draft.version,
        validationHash,
        expiresAt: expiresAt.toISOString(),
        nonce: randomBytes(16).toString("base64url"),
        reconcileHash: hashValue(reconcileSignature(draft.reconcile)),
      },
      commitSecret(),
    );
    await prisma.$transaction(async (tx) => {
      await tx.importDraft.update({
        where: { id: draftId },
        data: {
          status: "valid",
          validationHash,
          commitTokenHash: createHash("sha256")
            .update(confirmationToken)
            .digest("hex"),
          commitTokenExpiresAt: expiresAt,
          commitTokenUsedAt: null,
        },
      });
      await audit(tx, userId, actor, {
        toolName: "validate_import_draft",
        targetType: "import_draft",
        targetId: draftId,
        metadata: {
          validationHash,
          duplicateCount: duplicates.duplicates.length,
        },
      });
    });
    return {
      ...validation,
      duplicates: duplicates.duplicates,
      confirmationToken,
      confirmationExpiresAt: expiresAt,
    };
  }

  static async prepareSelection(userId: string, draftIds: string[], actor: Actor) {
    const drafts = await Promise.all(draftIds.map((draftId) => this.getDraft(userId, draftId)));
    for (const draft of drafts) {
      if (["committed", "discarded", "expired"].includes(draft.status)) {
        throw Object.assign(new Error(`${draft.sourceFilename} is already closed`), { status: 409 });
      }
    }

    const rowSummary = (draft: typeof drafts[number], row: typeof drafts[number]["rows"][number]): StagedRowSummary => {
      const payload = row.currentPayload as Record<string, unknown>;
      return {
        draftId: draft.id,
        rowId: row.id,
        rowIndex: row.rowIndex,
        filename: draft.sourceFilename,
        date: String(payload.date || "").slice(0, 10),
        description: String(payload.description || ""),
        amountIn: payload.amountIn == null ? null : Number(payload.amountIn),
        amountOut: payload.amountOut == null ? null : Number(payload.amountOut),
        accountIdentifier: payload.accountIdentifier == null ? null : String(payload.accountIdentifier),
        metadata: payload.metadata,
        content: stableJson(payload),
        distinctWithinDraft:
          (payload.metadata as Record<string, unknown> | undefined)?.distinctWithinDraft === true,
      };
    };

    const selectedRows = drafts.flatMap((draft) =>
      draft.mode === "main"
        ? draft.rows.filter((row) => row.selected).map((row) => rowSummary(draft, row))
        : [],
    );
    const stagedDuplicates = findStagedDuplicates(selectedRows);
    const validations = await Promise.all(drafts.map(async (draft) => ({
      draftId: draft.id,
      filename: draft.sourceFilename,
      validation: await this.prepareCommit(userId, draft.id, actor, draftIds),
    })));
    // Two statements reviewed together can't both confirm one logged entry.
    const matchedBy = new Map<string, string>();
    for (const draft of drafts) {
      for (const match of draft.reconcile?.matched || []) {
        const other = matchedBy.get(match.transactionId);
        if (!other) {
          matchedBy.set(match.transactionId, draft.sourceFilename);
          continue;
        }
        const item = validations.find((entry) => entry.draftId === draft.id)!;
        item.validation = {
          ...item.validation,
          valid: false,
          errors: [
            ...item.validation.errors,
            {
              rowId: match.rowId,
              rowIndex: match.rowIndex,
              message: `Matches the same logged entry as a row of ${other}; unmatch one of them.`,
            },
          ],
        };
      }
    }
    const savedDuplicates: DuplicateFinding[] = validations.flatMap(({ draftId, validation }) => {
      const draft = drafts.find((item) => item.id === draftId)!;
      const selected = draft.rows.filter((row) => row.selected);
      const duplicateResults = "duplicates" in validation ? validation.duplicates : [];
      return duplicateResults.flatMap((duplicate) => {
        const row = selected[duplicate.index];
        if (!row) return [];
        return duplicate.matches.map((match) => ({
          row: rowSummary(draft, row),
          match: {
            draftId: "",
            rowId: String(match.transaction.id),
            rowIndex: -1,
            filename: String(match.transaction.sourceFilename || "Saved transaction"),
            date: new Date(match.transaction.date).toISOString().slice(0, 10),
            description: String(match.transaction.description || ""),
            amountIn: match.transaction.amountIn == null ? null : Number(match.transaction.amountIn),
            amountOut: match.transaction.amountOut == null ? null : Number(match.transaction.amountOut),
            source: "saved" as const,
          },
          score: match.matchScore,
          reasons: match.matchReasons,
        }));
      });
    });

    return {
      valid: validations.every((item) => item.validation.valid),
      validations,
      // A row's content is only for comparing rows; it repeats the row itself.
      duplicates: [...savedDuplicates, ...stagedDuplicates].map(({ row, match, ...finding }) => ({
        ...finding,
        row: { ...row, content: undefined },
        match: { ...match, content: undefined },
      })),
    };
  }

  static async commitDraft(
    userId: string,
    draftId: string,
    confirmationToken: string,
    confirmed: boolean,
    actor: Actor,
  ) {
    const [result] = await this.commitDrafts(
      userId,
      [{ draftId, confirmationToken }],
      confirmed,
      actor,
    );
    return result;
  }

  /**
   * Commit several staged imports in one database transaction. Reimbursement
   * links between their rows become links between the new transactions, and
   * a failure anywhere commits nothing.
   */
  static async commitDrafts(
    userId: string,
    items: Array<{ draftId: string; confirmationToken: string }>,
    confirmed: boolean,
    actor: Actor,
  ) {
    if (!confirmed)
      throw Object.assign(new Error("Explicit user confirmation is required"), {
        status: 400,
      });
    const draftIds = items.map((item) => item.draftId);
    if (!draftIds.length || new Set(draftIds).size !== draftIds.length)
      throw Object.assign(new Error("Select each staged import once"), {
        status: 400,
      });
    try {
      return await runInTransaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM import_drafts WHERE user_id=${userId} AND id IN (${Prisma.join([...draftIds].sort())}) ORDER BY id FOR UPDATE`;
        const verified: Array<{
          draftId: string;
          draftVersion: number;
          validationHash: string;
          tokenHash: string;
          reconcile: ReconcilePlan | null;
        }> = [];
        for (const item of items) {
          const payload = verifyCommitToken(item.confirmationToken, commitSecret());
          if (!payload || payload.userId !== userId || payload.draftId !== item.draftId) {
            throw Object.assign(
              new Error("Commit confirmation token is invalid or expired"),
              { status: 401 },
            );
          }
          const draft = await this.getDraft(userId, item.draftId);
          const tokenHash = createHash("sha256")
            .update(item.confirmationToken)
            .digest("hex");
          if (
            draft.version !== payload.draftVersion ||
            draft.validationHash !== payload.validationHash ||
            draft.commitTokenHash !== tokenHash ||
            !draft.commitTokenExpiresAt ||
            draft.commitTokenExpiresAt <= new Date() ||
            draft.commitTokenUsedAt
          ) {
            throw Object.assign(
              new Error(`${draft.sourceFilename}: commit confirmation is stale or already used`),
              { status: 409 },
            );
          }
          // Entries logged or confirmed since validation change what the commit would do.
          if (
            payload.reconcileHash !== undefined &&
            payload.reconcileHash !== hashValue(reconcileSignature(draft.reconcile))
          ) {
            throw Object.assign(
              new Error(`${draft.sourceFilename}: logged entries changed since this import was checked. Review the matches and validate again.`),
              { status: 409 },
            );
          }
          verified.push({
            draftId: item.draftId,
            draftVersion: payload.draftVersion,
            validationHash: payload.validationHash,
            tokenHash,
            reconcile: draft.reconcile,
          });
        }
        for (const item of verified) {
          const fresh = await this.validateDraft(userId, item.draftId, draftIds);
          if (!fresh.valid) {
            const draft = await tx.importDraft.findFirst({
              where: { id: item.draftId, userId },
              select: { sourceFilename: true },
            });
            const first = fresh.errors[0]?.message;
            throw Object.assign(
              new Error(
                `${draft?.sourceFilename || "Draft"} is no longer valid${first ? `: ${first}` : ""}`,
              ),
              { status: 409, validation: fresh },
            );
          }
        }
        for (const item of verified) {
          const claimed = await tx.importDraft.updateMany({
            where: {
              id: item.draftId,
              userId,
              version: item.draftVersion,
              commitTokenHash: item.tokenHash,
              commitTokenUsedAt: null,
            },
            data: { commitTokenUsedAt: new Date() },
          });
          if (claimed.count !== 1)
            throw Object.assign(new Error("Commit confirmation is already in use"), {
              status: 409,
            });
        }

        const rowToTransaction = new Map<string, string>();
        const results: Array<Record<string, unknown>> = [];
        for (const item of verified) {
          const draft = await tx.importDraft.findFirstOrThrow({
            where: { id: item.draftId, userId },
            include: { rows: { orderBy: { rowIndex: "asc" } } },
          });
          const rows = draft.rows.map(
            (row) => storedPayloadFor(draft.mode, row.currentPayload as Record<string, any>) as Record<string, any>,
          );
          const selectedIndices = draft.rows.flatMap((row, index) =>
            row.selected ? [index] : [],
          );
          let result: Record<string, unknown>;
          if (draft.mode === "main") {
            const plan = item.reconcile;
            // Matched rows confirm their logged entries; only the rest are saved as new rows.
            const matchedRowIds = new Set((plan?.matched || []).map((match) => match.rowId));
            const createIndices = selectedIndices.filter(
              (index) => !matchedRowIds.has(draft.rows[index].id),
            );
            const committed = await TransactionService.commitImport(
              userId,
              // A transit statement's new journeys go to the card that paid.
              (await bookTransitRowsToCards(tx, userId, rows.map(materializeDraftTransaction))) as never[],
              createIndices,
              {
                filename: draft.sourceFilename,
                fileType:
                  path.extname(draft.sourceFilename).replace(".", "") || "unknown",
                parserId: draft.parserId || "unknown",
              },
              { linksFromPayload: false },
            );
            if (!committed.success)
              throw new Error(
                `${draft.sourceFilename}: ${committed.error || "Import commit failed"}`,
              );
            (committed.transactionIds || []).forEach((transactionId, position) =>
              rowToTransaction.set(draft.rows[createIndices[position]].id, transactionId),
            );
            let reconciled: Record<string, unknown> | undefined;
            const accountRows = await reconcileRows(tx, userId, draft);
            // The period the statement covers, per account, for its account's statement cycle.
            await recordStatementPeriods(
              tx,
              userId,
              accountRows.filter((row) => row.selected),
              {
                importBatchId: committed.batchId || null,
                draftId: draft.id,
                sourceFilename: draft.sourceFilename,
                parserId: draft.parserId,
              },
            );
            if (plan) {
              const accounts = new Map(accountRows.map((row) => [row.rowId, row.accountId]));
              const payloadById = new Map(draft.rows.map((row, index) => [row.id, rows[index]]));
              try {
                const applied = await applyReconcilePlan(tx, userId, plan, {
                  batchId: committed.batchId || null,
                  draft,
                  payloadOf: (rowId) => payloadById.get(rowId) || {},
                  accountOf: (rowId) => accounts.get(rowId) || null,
                });
                reconciled = applied;
              } catch (error) {
                if (error instanceof ReconcileError)
                  throw Object.assign(new Error(error.message), { status: error.status });
                throw error;
              }
              // The staged row's links move to the entry it confirms.
              for (const match of plan.matched) rowToTransaction.set(match.rowId, match.transactionId);
            }
            for (const index of selectedIndices) {
              const payload = rows[index];
              if (payload.reimbursable !== true) continue;
              const transactionId = rowToTransaction.get(draft.rows[index].id);
              if (!transactionId) throw new Error("Missing transaction for reimbursable row");
              // Several people, each with their own amount: their shares first, then their sum and names.
              const people = Array.isArray(payload.reimbursableShares)
                ? cleanShares(payload.reimbursableShares as ShareInput[], Number(payload.amountOut || 0))
                : null;
              if (people && !people.ok) throw Object.assign(new Error(people.error), { status: 400 });
              if (people?.ok) await writeShares(tx, userId, transactionId, people.shares);
              await tx.transaction.update({
                where: { id: transactionId, userId },
                data: {
                  reimbursable: true,
                  reimbursableAmount: people?.ok ? people.total : payload.reimbursableAmount ?? null,
                  reimbursableNote: payload.reimbursableNote?.trim() || null,
                  reimbursableOwedBy: people?.ok
                    ? people.owedBy
                    : payload.reimbursableOwedBy?.replace(/\s+/g, " ").trim().slice(0, 80) || null,
                },
              });
            }
            // An image the row was given (uploaded, removed or its merchant's logo).
            await applyDraftRowImages(
              tx,
              userId,
              selectedIndices.map((index) => ({
                payload: rows[index],
                transactionId: rowToTransaction.get(draft.rows[index].id),
              })),
            );
            const tripAssignments = await applyTripAssignments(
              tx,
              userId,
              selectedIndices.map((index) => rows[index]),
              selectedIndices.map((index) => rowToTransaction.get(draft.rows[index].id) || ""),
            );
            result = {
              ...(committed as unknown as Record<string, unknown>),
              tripAssignments,
              ...(reconciled ? { reconciled } : {}),
            };
          } else {
            if (!draft.targetTripId)
              throw new Error("Trip draft has no target trip");
            // Links to rows of the same statement name the row's draft position; the
            // importer only sees the selected rows, so positions are re-mapped and links
            // to rows left out are dropped.
            const positionOf = new Map(selectedIndices.map((rowIndex, position) => [rowIndex, position]));
            const selectedRows = rows
              .filter((_row, index) => selectedIndices.includes(index))
              .map((row) => {
                const linkage = row.linkage as Record<string, any> | null | undefined;
                if (!linkage || !Array.isArray(linkage.reimbursesAllocations)) return row;
                return {
                  ...row,
                  linkage: {
                    ...linkage,
                    reimbursesAllocations: linkage.reimbursesAllocations.flatMap((item: Record<string, any>) => {
                      if (typeof item.pendingBatchIndex !== "number") return [item];
                      const position = positionOf.get(item.pendingBatchIndex);
                      return position === undefined ? [] : [{ ...item, pendingBatchIndex: position }];
                    }),
                  },
                };
              });
            const walletIds = [
              ...new Set(selectedRows.map((row) => row.walletId).filter(Boolean)),
            ] as string[];
            if (walletIds.length > 1)
              throw new Error("A trip draft commit currently requires one wallet");
            result = (await TripService.importTripSpendings(
              userId,
              draft.targetTripId,
              walletIds[0] || null,
              draft.parserId,
              selectedRows as never[],
            )) as unknown as Record<string, unknown>;
          }
          const batchId =
            typeof result.batchId === "string" ? result.batchId : null;
          await tx.importDraft.update({
            where: { id: draft.id },
            data: {
              status: "committed",
              committedAt: new Date(),
              committedImportBatchId: batchId,
            },
          });
          await audit(tx, userId, actor, {
            toolName: "commit_import_draft",
            targetType: "import_draft",
            targetId: draft.id,
            metadata: {
              validationHash: item.validationHash,
              committedTogetherWith: draftIds.filter((id) => id !== draft.id),
              result: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue,
            },
          });
          results.push({ success: true, draftId: draft.id, ...result });
        }
        // Links between the committed rows (and to saved transactions) now point
        // at the new transactions; limits are re-checked under lock.
        await swapCommittedRows(tx, userId, rowToTransaction);
        // Rows split before commit: the saved row (or the entry it confirmed) becomes the
        // hidden original, and its parts the ledger (draft-split.ts).
        for (const item of verified) {
          const rows = await tx.importDraftRow.findMany({
            where: { draftId: item.draftId, selected: true, draft: { userId, mode: "main" } },
            select: { id: true, currentPayload: true },
            orderBy: { rowIndex: "asc" },
          });
          for (const row of rows) {
            const parts = draftSplitParts(row.currentPayload);
            if (!parts) continue;
            const transactionId = rowToTransaction.get(row.id);
            if (!transactionId) throw new Error("Missing transaction for a split row");
            try {
              await SplitService.split(userId, transactionId, parts, { markReviewed: true });
            } catch (error) {
              if (error instanceof SplitError) throw Object.assign(new Error(error.message), { status: error.status });
              throw error;
            }
          }
        }
        return results;
      });
    } catch (error) {
      if (error instanceof LinkError)
        throw Object.assign(new Error(error.message), { status: error.status });
      throw error;
    }
  }

  static async discardDraft(userId: string, draftId: string, actor: Actor) {
    const draft = await prisma.importDraft.findFirst({
      where: { id: draftId, userId },
    });
    if (!draft)
      throw Object.assign(new Error("Import draft not found"), { status: 404 });
    if (draft.status === "committed")
      throw Object.assign(new Error("Committed drafts cannot be discarded"), {
        status: 409,
      });
    // The statement file stays: it is only deleted from the Statements list.
    return runInTransaction(async (tx) => {
      await removeDraftLinks(tx, userId, draft.id);
      const next = await tx.importDraft.update({
        where: { id: draft.id },
        data: {
          status: "discarded",
          discardedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await audit(tx, userId, actor, {
        toolName: "discard_import_draft",
        targetType: "import_draft",
        targetId: draft.id,
      });
      return next;
    });
  }
}
