import { Rules } from "../rules/rules.service";
import { parseStatementFilter, statementFilterWhere } from "../statements/statement-filter";
import { Router, Request, Response } from "express";
import { TransactionService } from "./transactions.service";
import { MAX_SPLIT_PARTS, SPLIT_PART_TYPES, SplitError, SplitService } from "./split.service";
import { LinkError } from "../reimbursements/links.core";
import { z } from "zod";
import { parseEntryFilters } from "./assistant-entries";
import { parseListFilters } from "./transaction-filters";
import { parseReviewFilter, ReviewStatusSchema } from "./entry-review";
import { TransactionReview } from "./transaction-review.service";
import { editedFieldsOf, withUserEdits, type UserEditField } from "./resend-guard";
import prisma from "../../lib/prisma";

/**
 * Records what the user changed by hand (these routes serve the web and phone
 * apps), so an assistant entry's message sent again leaves those entries alone
 * (resend-guard.ts).
 */
async function markUserEdits(userId: string, ids: string[], fields: UserEditField[]) {
  if (!fields.length || !ids.length) return;
  const rows = await prisma.transaction.findMany({
    where: { userId, id: { in: ids }, entrySource: "assistant" },
    select: { id: true, metadata: true },
  });
  const now = new Date();
  for (const row of rows)
    await prisma.transaction.update({
      where: { id: row.id },
      data: { metadata: withUserEdits(row.metadata, fields, now) as never },
    });
}

export const transactionRouter = Router();

// Validation schemas
const TransactionLinkageSchema = z.object({
  type: z.enum(["internal", "reimbursement", "reimbursed"]),
  reimbursesAllocations: z
    .array(
      z.object({
        transactionId: z.string().optional(),
        pendingBatchIndex: z.number().optional(),
        stagedDraftId: z.string().optional(),
        stagedRowId: z.string().optional(),
        targetDescription: z.string().optional(),
        targetDate: z.string().optional(),
        amount: z.number(),
      }),
    )
    .optional(),
  reimbursedByAllocations: z
    .array(
      z.object({
        transactionId: z.string(),
        amount: z.number(),
      }),
    )
    .optional(),
  // Retired leftover fields: accepted from older apps, dropped when saved.
  leftoverAmount: z.number().optional(),
  leftoverCategoryId: z.string().nullable().optional(),
  autoDetected: z.boolean().optional(),
  detectionReason: z.string().optional(),
}).nullish();

const ImportTransactionSchema = z.object({
  date: z.string().transform((str: string) => new Date(str)),
  description: z.string(),
  label: z.string().optional(),
  categoryId: z.string().nullish(),
  amountIn: z.number().nullish(),
  amountOut: z.number().nullish(),
  balance: z.number().nullish(),
  currency: z.string().nullish(),
  accountIdentifier: z.string().nullish(),
  source: z.string().nullish(),
  metadata: z.any().optional(),
  linkage: TransactionLinkageSchema,
});

const ImportRuleSchema = z.object({
  name: z.string().min(1),
  parserId: z.string().nullable().optional(),
  accountIdentifier: z.string().max(120).nullable().optional(),
  matchType: z.enum(["always", "description_contains"]).optional(),
  matchValue: z.string().nullable().optional(),
  caseSensitive: z.boolean().optional(),
  enabled: z.boolean().optional(),
  setLabel: z.string().nullable().optional(),
  setCategoryName: z.string().nullable().optional(),
  markInternal: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  accountId: z.string().max(64).nullable().optional(),
  cardId: z.string().max(64).nullable().optional(),
  amountMin: z.number().finite().nonnegative().nullable().optional(),
  amountMax: z.number().finite().nonnegative().nullable().optional(),
  reason: z.string().max(1000).nullable().optional(),
});

const ClassificationPatternUpdateSchema = z.object({
  status: z.enum(["auto_apply", "disabled", "unresolved"]).optional(),
  label: z.string().nullable().optional(),
  categoryId: z.string().nullable().optional(),
  markInternal: z.boolean().optional(),
});

const CheckImportSchema = z.object({
  userId: z.string(),
  transactions: z.array(ImportTransactionSchema),
});

const CommitImportSchema = z.object({
  userId: z.string(),
  transactions: z.array(ImportTransactionSchema),
  selectedIndices: z.array(z.number()),
  batchInfo: z
    .object({
      filename: z.string(),
      fileType: z.string(),
      parserId: z.string(),
    })
    .optional(),
});

const SplitTransactionChildSchema = z
  .object({
    description: z.string().min(1),
    label: z.string().nullish(),
    categoryId: z.string().nullable().optional(),
    amountIn: z.number().nullable().optional(),
    amountOut: z.number().nullable().optional(),
    type: z.enum(SPLIT_PART_TYPES).nullish(),
    repays: z
      .array(z.object({ transactionId: z.string().min(1), amount: z.number().positive() }))
      .max(50)
      .nullish(),
    reimbursable: z.boolean().nullish(),
    reimbursableAmount: z.number().positive().nullish(),
    reimbursableNote: z.string().max(500).nullish(),
    reimbursableOwedBy: z.string().max(80).nullish(),
  })
  .refine(
    (value) => {
      const amountIn = Number(value.amountIn || 0);
      const amountOut = Number(value.amountOut || 0);
      return (amountIn > 0 || amountOut > 0) && !(amountIn > 0 && amountOut > 0);
    },
    {
      message: "Each part needs an amount in or an amount out",
    },
  );

const SplitTransactionSchema = z.object({
  userId: z.string(),
  children: z.array(SplitTransactionChildSchema).min(2).max(MAX_SPLIT_PARTS),
  /** Split from To review: the parts are reviewed. */
  markReviewed: z.boolean().optional(),
});

const GetTransactionsSchema = z.object({
  userId: z.string(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  categoryIds: z.string().optional(),
  search: z.string().optional(),
  accountIdentifier: z.string().optional(),
  minAmount: z.number().optional(),
  maxAmount: z.number().optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
});

const parseFilters = async (userId: string, input: any) => {
  if (!input) return {};
  const statement = parseStatementFilter(input.statement);

  const rawCategoryIds = input.categoryIds;
  const categoryIds = Array.isArray(rawCategoryIds)
    ? rawCategoryIds
    : typeof rawCategoryIds === "string"
      ? rawCategoryIds
          .split(",")
          .map((id) => id.trim())
          .filter(Boolean)
      : undefined;

  return {
    dateFrom: input.dateFrom ? new Date(input.dateFrom) : undefined,
    dateTo: input.dateTo ? new Date(input.dateTo) : undefined,
    categoryIds: categoryIds && categoryIds.length > 0 ? categoryIds : undefined,
    search: input.search ? String(input.search) : undefined,
    transactionType: input.transactionType as
      | "income"
      | "expense"
      | undefined,
    accountIdentifier: input.accountIdentifier
      ? String(input.accountIdentifier).trim()
      : input.accountNumber
        ? String(input.accountNumber).trim()
        : undefined,
    minAmount:
      input.minAmount !== undefined && input.minAmount !== ""
        ? Number(input.minAmount)
        : undefined,
    maxAmount:
      input.maxAmount !== undefined && input.maxAmount !== ""
        ? Number(input.maxAmount)
        : undefined,
    dateOrder: input.dateOrder as "asc" | "desc" | undefined,
    ...parseEntryFilters(input),
    ...parseReviewFilter(input),
    ...parseListFilters(input),
    ...(statement ? { statementWhere: await statementFilterWhere(userId, statement) } : {}),
  };
};

const parseUpdates = (updates: any) => {
  if (!updates || typeof updates !== "object") return {};
  const next: Record<string, any> = { ...updates };
  if (next.date && String(next.date).length > 0) {
    next.date = new Date(next.date);
  } else {
    delete next.date;
  }
  if (typeof next.currency === "string") {
    next.currency = next.currency.trim().toUpperCase();
    if (!next.currency) {
      delete next.currency;
    }
  } else if (next.currency === null) {
    delete next.currency;
  }
  return next;
};

const escapeCsv = (value: string) => {
  if (value.includes(",") || value.includes('"') || value.includes("\n")) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
};

const toCsv = (rows: Array<Record<string, string>>) => {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const headerLine = headers.map(escapeCsv).join(",");
  const dataLines = rows.map((row) =>
    headers.map((key) => escapeCsv(row[key] ?? "")).join(","),
  );
  return [headerLine, ...dataLines].join("\n");
};

const formatCsvDate = (value: Date) => {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  const year = value.getFullYear();
  return `${month}/${day}/${year}`;
};

/**
 * POST /api/transactions/check-import
 * Check for duplicates without committing
 */
transactionRouter.post("/check-import", async (req: Request, res: Response) => {
  try {
    const { userId, transactions } = CheckImportSchema.parse(req.body);

    const result = await TransactionService.checkImport(userId, transactions);

    res.json(result);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/commit-import
 * Commit selected transactions to database
 */
transactionRouter.post(
  "/commit-import",
  async (req: Request, res: Response) => {
    try {
      const { userId, transactions, selectedIndices, batchInfo } =
        CommitImportSchema.parse(req.body);

      const result = await TransactionService.commitImport(
        userId,
        transactions,
        selectedIndices,
        batchInfo,
      );

      if (!result.success) {
        return res.status(500).json({ error: result.error });
      }

      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * GET /api/transactions/classification-patterns
 * Get learned classification patterns for dashboard and import matching
 */
transactionRouter.get(
  "/classification-patterns",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.query.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const patterns = await TransactionService.getClassificationPatterns(userId, {
        status: req.query.status as any,
        patternType: req.query.patternType as any,
      });
      res.json({ patterns });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * POST /api/transactions/classification-patterns/rebuild
 * Rebuild learned classification patterns from committed transactions
 */
transactionRouter.post(
  "/classification-patterns/rebuild",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.body?.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const result = await TransactionService.rebuildClassificationPatterns(userId);
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * GET /api/transactions/classification-patterns/applied-summary
 * Get aggregate history of fixed and learned rule applications
 */
transactionRouter.get(
  "/classification-patterns/applied-summary",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.query.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const summary = await TransactionService.getAppliedClassificationSummary(userId);
      res.json({ summary });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * PATCH /api/transactions/classification-patterns/:id
 * Update learned classification pattern dashboard controls
 */
transactionRouter.patch(
  "/classification-patterns/:id",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.body?.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const payload = ClassificationPatternUpdateSchema.parse(req.body?.pattern || req.body);
      const pattern = await TransactionService.updateClassificationPattern(
        userId,
        req.params.id,
        payload,
      );
      res.json({ pattern });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * DELETE /api/transactions/classification-patterns/:id
 * Delete a learned classification pattern
 */
transactionRouter.delete(
  "/classification-patterns/:id",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.query.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const result = await TransactionService.deleteClassificationPattern(
        userId,
        req.params.id,
      );
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * POST /api/transactions/import-rules/bootstrap
 * Seed default import rules for a user (idempotent)
 */
transactionRouter.post(
  "/import-rules/bootstrap",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.body?.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }
      await TransactionService.bootstrapDefaultImportRules(userId);
      res.json({ success: true });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * GET /api/transactions/import-rules/paylah-internal-preference
 * Get PayLah internal auto-marking preference and prompt state
 */
transactionRouter.get(
  "/import-rules/paylah-internal-preference",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.query.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }
      const state = await TransactionService.getPaylahInternalPreferenceState(
        userId,
      );
      res.json(state);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * POST /api/transactions/import-rules/paylah-internal-preference
 * Save PayLah internal auto-marking preference
 */
transactionRouter.post(
  "/import-rules/paylah-internal-preference",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.body?.userId || "");
      const enabled = Boolean(req.body?.enabled);
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }
      const result = await TransactionService.setPaylahInternalPreference(
        userId,
        enabled,
      );
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * GET /api/transactions/import-rules
 * Get import rules
 */
transactionRouter.get("/import-rules", async (req: Request, res: Response) => {
  try {
    const userId = String(req.query.userId || "");
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }
    // With origin, reason, examples, scope and hit stats for the rules screens.
    const { rules } = await Rules.list(userId);
    res.json({ rules });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/import-rules
 * Create import rule
 */
transactionRouter.post("/import-rules", async (req: Request, res: Response) => {
  try {
    const userId = String(req.body?.userId || "");
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }
    const payload = ImportRuleSchema.parse(req.body?.rule || req.body);
    const rule = await TransactionService.createImportRule(userId, payload);
    res.json({ rule });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * PATCH /api/transactions/import-rules/:id
 * Update import rule
 */
transactionRouter.patch(
  "/import-rules/:id",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.body?.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }
      const payload = ImportRuleSchema.partial().parse(req.body?.rule || req.body);
      const rule = await TransactionService.updateImportRule(
        userId,
        req.params.id,
        payload,
      );
      res.json({ rule });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * DELETE /api/transactions/import-rules/:id
 * Delete import rule
 */
transactionRouter.delete(
  "/import-rules/:id",
  async (req: Request, res: Response) => {
    try {
      const userId = String(req.query.userId || "");
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }
      await TransactionService.deleteImportRule(userId, req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/** The list's filters from a query string (GET /api/transactions and its entry position). */
function listQueryFilters(query: Request["query"]) {
  return {
      dateFrom: query.dateFrom
        ? new Date(query.dateFrom as string)
        : undefined,
      dateTo: query.dateTo
        ? new Date(query.dateTo as string)
        : undefined,
      categoryIds: query.categoryIds
        ? String(query.categoryIds)
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean)
        : undefined,
      accountIdentifier: query.accountIdentifier
        ? String(query.accountIdentifier).trim()
        : query.accountNumber
          ? String(query.accountNumber).trim()
          : undefined,
      search: query.search as string | undefined,
      transactionType: query.transactionType as
        | "income"
        | "expense"
        | undefined,
      dateOrder: query.dateOrder as "asc" | "desc" | undefined,
      minAmount: query.minAmount
        ? parseFloat(query.minAmount as string)
        : undefined,
      maxAmount: query.maxAmount
        ? parseFloat(query.maxAmount as string)
        : undefined,
      ...parseEntryFilters(query),
      ...parseReviewFilter(query),
      ...parseListFilters(query as Record<string, unknown>),
      statement: parseStatementFilter(query.statement),
  };
}

/**
 * GET /api/transactions
 * Get transactions with filters. Besides the columns: accountId, cardId
 * ("none": no card), type (expense | income | internal | reimbursement) and
 * origin (statement | assistant | email | simplygo | manual | mobile).
 * includeSummary=true adds `summary`: { count, totalIn, totalOut, ownSpending }
 * over every page, internal transfers left out of the money unless
 * type=internal; ownSpending is the user's own spending, as the dashboard counts it.
 */
transactionRouter.get("/", async (req: Request, res: Response) => {
  try {
    const filters = {
      userId: req.query.userId as string,
      ...listQueryFilters(req.query),
      includeSummary: req.query.includeSummary === "true",
      limit: req.query.limit ? parseInt(req.query.limit as string) : undefined,
      offset: req.query.offset
        ? parseInt(req.query.offset as string)
        : undefined,
    };

    const result = await TransactionService.getTransactions(
      filters.userId,
      filters,
    );

    res.json(result);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * GET /api/transactions/years
 * Get distinct transaction years for a user
 */
transactionRouter.get("/years", async (req: Request, res: Response) => {
  try {
    const userId = req.query.userId as string;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const years = await TransactionService.getTransactionYears(userId);
    res.json({ years });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/bulk-delete
 * Delete multiple transactions
 */
transactionRouter.post("/bulk-delete", async (req: Request, res: Response) => {
  try {
    const { userId, ids } = req.body;

    if (!userId || !ids || !Array.isArray(ids)) {
      return res
        .status(400)
        .json({ error: "userId and ids array are required" });
    }

    await TransactionService.deleteTransactions(ids, userId);

    res.json({ success: true, deletedCount: ids.length });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/review-status
 * Mark transactions reviewed (or back to review) from the web and phone apps.
 */
transactionRouter.post("/review-status", async (req: Request, res: Response) => {
  try {
    const { userId, ...body } = req.body ?? {};
    if (!userId) return res.status(400).json({ error: "userId is required" });
    const input = ReviewStatusSchema.parse(body);
    res.json(
      await TransactionReview.setStatus(userId, input.ids, input.status, {
        actorType: "user",
        actorId: userId,
      }),
    );
  } catch (error: any) {
    res.status(error?.status === 404 ? 404 : 400).json({ error: error.message });
  }
});

/**
 * PATCH /api/transactions/bulk
 * Update multiple transactions by IDs
 */
transactionRouter.patch("/bulk", async (req: Request, res: Response) => {
  try {
    const { userId, ids, updates } = req.body;

    if (!userId || !ids || !Array.isArray(ids)) {
      return res
        .status(400)
        .json({ error: "userId and ids array are required" });
    }

    const result = await TransactionService.bulkUpdateByIds(
      userId,
      ids,
      parseUpdates(updates),
    );
    await markUserEdits(userId, ids, editedFieldsOf(updates));

    res.json({ success: true, updatedCount: result.count });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * PATCH /api/transactions/bulk-by-filter
 * Update multiple transactions by filters
 */
transactionRouter.patch(
  "/bulk-by-filter",
  async (req: Request, res: Response) => {
    try {
      const { userId, filters, excludeIds, updates } = req.body;

      if (!userId || !filters) {
        return res.status(400).json({ error: "userId and filters required" });
      }

      const parsedFilters = await parseFilters(userId, filters);
      const result = await TransactionService.bulkUpdateByFilter(
        userId,
        parsedFilters,
        excludeIds,
        parseUpdates(updates),
      );

      res.json({ success: true, updatedCount: result.count });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * DELETE /api/transactions/bulk
 * Delete multiple transactions by IDs
 */
transactionRouter.delete("/bulk", async (req: Request, res: Response) => {
  try {
    const { userId, ids } = req.body;

    if (!userId || !ids || !Array.isArray(ids)) {
      return res
        .status(400)
        .json({ error: "userId and ids array are required" });
    }

    const result = await TransactionService.deleteTransactions(ids, userId);

    res.json({ success: true, deletedCount: result.count });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * DELETE /api/transactions/bulk-by-filter
 * Delete multiple transactions by filters
 */
transactionRouter.delete(
  "/bulk-by-filter",
  async (req: Request, res: Response) => {
    try {
      const { userId, filters, excludeIds } = req.body;

      if (!userId || !filters) {
        return res.status(400).json({ error: "userId and filters required" });
      }

      const parsedFilters = await parseFilters(userId, filters);
      const result = await TransactionService.bulkDeleteByFilter(
        userId,
        parsedFilters,
        excludeIds,
      );

      res.json({ success: true, deletedCount: result.count });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * POST /api/transactions/export
 * Export transactions as CSV
 */
transactionRouter.post("/export", async (req: Request, res: Response) => {
  try {
    const { userId, ids, filters, excludeIds } = req.body;

    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const transactions =
      ids && Array.isArray(ids) && ids.length > 0
        ? await TransactionService.exportByIds(userId, ids)
        : await TransactionService.exportByFilter(
            userId,
            await parseFilters(userId, filters),
            excludeIds,
          );

    const rows = transactions.map((transaction: any) => ({
      Date: formatCsvDate(transaction.date),
      Description: transaction.description ?? "",
      Label: transaction.label ?? "",
      Category: transaction.category?.name ?? "",
      Credit: transaction.amountIn !== null ? String(transaction.amountIn) : "",
      Debit: transaction.amountOut !== null ? String(transaction.amountOut) : "",
      Balance: transaction.balance !== null ? String(transaction.balance) : "",
      Currency: transaction.currency ?? "",
      "Account Identifier": transaction.accountIdentifier ?? "",
      Source: transaction.source ?? "",
    }));

    const csv = toCsv(rows);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      "attachment; filename=transactions.csv",
    );
    res.send(csv);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * GET /api/transactions/search-reimbursement
 * Search transactions for reimbursement linking
 * NOTE: This must be before /:id routes to avoid route conflicts
 */
transactionRouter.get(
  "/search-reimbursement",
  async (req: Request, res: Response) => {
    try {
      const userId = req.query.userId as string;
      const query = req.query.query ? String(req.query.query) : undefined;
      const limit = req.query.limit
        ? parseInt(req.query.limit as string)
        : 20;
      const offset = req.query.offset
        ? parseInt(req.query.offset as string)
        : 0;
      const transactionType = req.query.transactionType
        ? String(req.query.transactionType)
        : undefined;
      const categoryId = req.query.categoryId
        ? String(req.query.categoryId)
        : undefined;
      const dateFrom = req.query.dateFrom
        ? new Date(String(req.query.dateFrom))
        : undefined;
      const dateTo = req.query.dateTo
        ? new Date(String(req.query.dateTo))
        : undefined;
      const amountEquals = req.query.amountEquals
        ? Number(req.query.amountEquals)
        : undefined;

      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const results = await TransactionService.searchForReimbursement(
        userId,
        query,
        limit,
        offset,
        {
          transactionType:
            transactionType === "in" || transactionType === "out"
              ? transactionType
              : undefined,
          categoryId,
          dateFrom:
            dateFrom && !Number.isNaN(dateFrom.getTime()) ? dateFrom : undefined,
          dateTo: dateTo && !Number.isNaN(dateTo.getTime()) ? dateTo : undefined,
          amountEquals:
            typeof amountEquals === "number" && Number.isFinite(amountEquals)
              ? amountEquals
              : undefined,
        },
      );

      res.json(results);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * GET /api/transactions/:id/position
 * Where an entry sits in the list under the same filters as GET /api/transactions:
 * { id, date, reviewStatus, split, matches, offset }. offset is its place from
 * the top (null when the filters leave it out); 404 when there's no such entry.
 */
transactionRouter.get("/:id/position", async (req: Request, res: Response) => {
  try {
    const userId = String(req.query.userId || "");
    if (!userId) return res.status(400).json({ error: "userId is required" });
    const position = await TransactionService.getTransactionPosition(userId, req.params.id, listQueryFilters(req.query));
    if (!position) return res.status(404).json({ error: "Transaction not found" });
    res.json(position);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * GET /api/transactions/:id
 * Get single transaction
 */
transactionRouter.get("/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.query.userId as string;

    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const transaction = await TransactionService.getTransaction(id, userId);

    if (!transaction) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    res.json(transaction);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * PUT /api/transactions/:id
 * Update transaction
 */
transactionRouter.put("/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.body.userId as string;

    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const transaction = await TransactionService.updateTransaction(
      id,
      userId,
      req.body,
    );
    await markUserEdits(userId, [id], editedFieldsOf(req.body));

    res.json(transaction);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/:id/split
 * Replace one transaction with two child transactions
 */
transactionRouter.post("/:id/split", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const parsed = SplitTransactionSchema.parse(req.body);
    const result = await SplitService.split(parsed.userId, id, parsed.children, {
      markReviewed: parsed.markReviewed,
    });
    res.json(result);
  } catch (error: any) {
    res.status(error instanceof SplitError || error instanceof LinkError ? error.status : 400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/:id/unsplit
 * Undo a split, given the original or any part: the parts go, the original comes back.
 */
transactionRouter.post("/:id/unsplit", async (req: Request, res: Response) => {
  try {
    const userId = z.object({ userId: z.string() }).parse(req.body).userId;
    res.json(await SplitService.undo(userId, req.params.id));
  } catch (error: any) {
    res.status(error instanceof SplitError || error instanceof LinkError ? error.status : 400).json({ error: error.message });
  }
});

/**
 * GET /api/transactions/:id/split
 * The original a part was split from, and all its parts.
 */
transactionRouter.get("/:id/split", async (req: Request, res: Response) => {
  try {
    const userId = z.string().parse(req.query.userId);
    const split = await SplitService.splitOf(userId, req.params.id);
    if (!split) return res.status(404).json({ error: "This transaction isn't split" });
    res.json(split);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * DELETE /api/transactions/:id
 * Delete single transaction
 */
transactionRouter.delete("/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.query.userId as string;

    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    await TransactionService.deleteTransaction(id, userId);

    res.json({ success: true });
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});

/**
 * POST /api/transactions/:id/mark-internal
 * Mark transaction as internal
 */
transactionRouter.post(
  "/:id/mark-internal",
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { userId, autoDetected, detectionReason } = req.body;

      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const result = await TransactionService.markAsInternal(
        id,
        userId,
        autoDetected || false,
        detectionReason,
      );
      if (!autoDetected) await markUserEdits(userId, [id], ["linkage"]);

      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * POST /api/transactions/:id/link-reimbursement
 * Create reimbursement link
 */
transactionRouter.post(
  "/:id/link-reimbursement",
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { userId, reimbursedAllocations } = req.body;

      if (
        !userId ||
        !Array.isArray(reimbursedAllocations)
      ) {
        return res
          .status(400)
          .json({
            error: "userId and reimbursedAllocations are required",
          });
      }

      const normalizedAllocations = reimbursedAllocations
        .map((item: any) => ({
          transactionId: String(item.transactionId || ""),
          amount: Number(item.amount || 0),
        }))
        .filter((item: any) => item.transactionId && item.amount > 0);

      const result = await TransactionService.createReimbursementLink(
        id,
        normalizedAllocations,
        userId,
      );
      await markUserEdits(userId, [id], ["linkage"]);

      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * DELETE /api/transactions/:id/linkage
 * Clear linkage from transaction
 */
transactionRouter.delete(
  "/:id/linkage",
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const userId = req.query.userId as string;

      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const result = await TransactionService.clearLinkage(id, userId);
      await markUserEdits(userId, [id], ["linkage"]);

      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * POST /api/transactions/repair-linkages
 * Repair invalid linkage states (e.g. self-reimbursed transactions)
 */
transactionRouter.post(
  "/repair-linkages",
  async (req: Request, res: Response) => {
    try {
      const { userId } = req.body;
      if (!userId) {
        return res.status(400).json({ error: "userId is required" });
      }

      const result = await TransactionService.repairInvalidLinkages(userId);
      res.json({ success: true, ...result });
    } catch (error: any) {
      res.status(400).json({ error: error.message });
    }
  },
);

/**
 * GET /api/transactions/:id/linked
 * Get linked transactions for display
 */
transactionRouter.get("/:id/linked", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.query.userId as string;

    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }

    const linked = await TransactionService.getLinkedTransactions(id, userId);

    res.json(linked);
  } catch (error: any) {
    res.status(400).json({ error: error.message });
  }
});
