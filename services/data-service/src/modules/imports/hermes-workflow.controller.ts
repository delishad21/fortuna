import { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { authenticatedUserId, requireAccountAuth } from "../auth/auth.middleware";
import { HermesWorkflowService } from "./hermes-workflow.service";
import { answerDraftAccountQuestion, DraftAccountAnswerSchema } from "./draft-account-questions";
import { paylahEmailGuide, paylahHint } from "./paylah-emails";
import { unlockStatement } from "./statement-unlock";
import { saveDraftRowImage, setDraftRowMerchantLogo } from "./draft-row-images";

export const hermesWorkflowRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 5 },
  fileFilter: (_request, file, callback) => {
    const allowed = new Set([
      "application/pdf",
      "text/csv",
      "text/plain",
      "application/csv",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/octet-stream",
    ]);
    if (allowed.has(file.mimetype)) callback(null, true);
    else callback(new Error("Unsupported statement content type"));
  },
});

const CreateDraftSchema = z.object({
  fileRef: z.string().min(1),
  mode: z.enum(["main", "trip"]),
  parserId: z.string().min(1).optional(),
  targetTripId: z.string().min(1).optional(),
}).strict();

const UpdateRowSchema = z.object({
  expectedVersion: z.number().int().positive(),
  currentPayload: z.record(z.unknown()).optional(),
  selected: z.boolean().optional(),
  reviewStatus: z.enum(["unresolved", "proposed", "auto_applied", "accepted", "edited", "rejected"]).optional(),
}).strict();

const ProposalSchema = z.object({
  draftRowId: z.string().min(1),
  inputRowVersion: z.number().int().positive(),
  proposedLabel: z.string().max(500).nullable().optional(),
  proposedCategoryId: z.string().nullable().optional(),
  proposedLinkage: z.record(z.unknown()).nullable().optional(),
  proposedTripId: z.string().nullable().optional(),
  proposedTripEntryType: z.enum(["spending", "reimbursement", "funding_in", "funding_out"]).nullable().optional(),
  proposedWalletId: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1),
  reason: z.string().min(1).max(2000),
  evidence: z.record(z.unknown()).optional(),
  idempotencyKey: z.string().min(8).max(200),
}).strict();

const SubmitProposalsSchema = z.object({
  inputVersion: z.number().int().positive(),
  jobId: z.string().optional(),
  model: z.string().min(1).max(100),
  effort: z.string().max(30).optional(),
  promptVersion: z.string().min(1).max(100),
  proposals: z.array(ProposalSchema).min(1).max(500),
}).strict();

function actor(request: Request) {
  return {
    actorType: request.apiAuth?.actorType || ("api_token" as const),
    actorId: request.apiAuth?.tokenId,
    requestId: request.header("x-request-id") || undefined,
  };
}

function sendError(response: Response, error: unknown) {
  const candidate = error as { status?: number; message?: string; issues?: unknown; code?: unknown };
  return response.status(candidate.status || (candidate.issues ? 400 : 500)).json({
    error: candidate.message || "Unexpected workflow error",
    ...(typeof candidate.code === "string" && candidate.code.startsWith("pdf_") ? { code: candidate.code } : {}),
  });
}

// Optional, for password-protected PDFs: used once to decrypt the upload, never stored or logged.
const StatementPasswordSchema = z.string().min(1).max(1000).optional();

hermesWorkflowRouter.post(
  "/statements",
  requireAccountAuth(["statements:write"]),
  (request, response, next) =>
    upload.single("file")(request, response, (error?: unknown) => {
      if (!error) return next();
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE")
        return response.status(413).json({ error: "Statements must be under 25 MB" });
      if (error instanceof multer.MulterError)
        return response.status(400).json({ error: `Send one statement in the "file" field (${error.message})` });
      return response.status(415).json({ error: "Upload a PDF, CSV, .xlsx or .xls file" });
    }),
  async (request, response) => {
    try {
      if (!request.file) return response.status(400).json({ error: "Statement file is required" });
      const password = StatementPasswordSchema.safeParse(request.body?.password || undefined);
      if (!password.success) return response.status(400).json({ error: "The PDF password must be 1 to 1000 characters" });
      const file = await unlockStatement(request.file, password.data);
      const statement = await HermesWorkflowService.registerStatement(authenticatedUserId(request), file, actor(request));
      return response.status(statement.duplicate ? 200 : 201).json({ statement });
    } catch (error) {
      return sendError(response, error);
    }
  },
);

hermesWorkflowRouter.get("/statements/:fileRef", requireAccountAuth(["drafts:read"]), async (request, response) => {
  try {
    const statement = await (await import("../../lib/prisma")).default.statementFile.findFirst({
      where: { id: request.params.fileRef, userId: authenticatedUserId(request), deletedAt: null },
      select: { id: true, filename: true, contentType: true, sha256: true, sizeBytes: true, status: true, createdAt: true },
    });
    if (!statement) return response.status(404).json({ error: "Statement file not found" });
    return response.json({ statement });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts", requireAccountAuth(["drafts:write"]), async (request, response) => {
  try {
    const input = CreateDraftSchema.parse(request.body);
    const draft = await HermesWorkflowService.createDraft(authenticatedUserId(request), input, actor(request));
    return response.status(draft.duplicate ? 200 : 201).json({ draft });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.get("/drafts", requireAccountAuth(["drafts:read"]), async (request, response) => {
  try {
    const drafts = await HermesWorkflowService.listDrafts(authenticatedUserId(request), request.query.status ? String(request.query.status) : undefined);
    return response.json({ drafts });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts/validate-selection", requireAccountAuth(["drafts:read"]), async (request, response) => {
  try {
    const { draftIds } = z.object({
      draftIds: z.array(z.string().min(1)).min(1).max(20).refine((ids) => new Set(ids).size === ids.length),
    }).strict().parse(request.body);
    return response.json(await HermesWorkflowService.prepareSelection(authenticatedUserId(request), draftIds, actor(request)));
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.get("/paylah-email-guide", requireAccountAuth(["drafts:read"]), (_request, response) =>
  response.json(paylahEmailGuide("mcp")),
);

hermesWorkflowRouter.get("/drafts/:draftId", requireAccountAuth(["drafts:read"]), async (request, response) => {
  try {
    const draft = await HermesWorkflowService.getDraft(authenticatedUserId(request), request.params.draftId);
    return response.json({ draft, ...paylahHint(draft.rows) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts/:draftId/parse", requireAccountAuth(["statements:write", "drafts:write"]), async (request, response) => {
  try {
    const { parserId } = z.object({ parserId: z.string().min(1) }).strict().parse(request.body);
    return response.json({ draft: await HermesWorkflowService.parseDraft(authenticatedUserId(request), request.params.draftId, parserId, actor(request)) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.patch("/drafts/:draftId/rows/:rowId", requireAccountAuth(["drafts:write"]), async (request, response) => {
  try {
    const input = UpdateRowSchema.parse(request.body);
    return response.json({ row: await HermesWorkflowService.updateRow(authenticatedUserId(request), request.params.draftId, request.params.rowId, input, actor(request)) });
  } catch (error) {
    return sendError(response, error);
  }
});

/**
 * PUT /api/agent/drafts/:draftId/rows/:rowId/image { base64 } | { url }: stores
 * an image for a staged row and returns its id, which the caller puts on the
 * row's payload (imageId, imageSource "manual"); the commit carries it over.
 */
hermesWorkflowRouter.put("/drafts/:draftId/rows/:rowId/image", requireAccountAuth(["drafts:write"]), async (request, response) => {
  try {
    const input = z
      .object({ base64: z.string().min(1).optional(), url: z.string().url().max(2000).optional() })
      .strict()
      .refine((v) => Boolean(v.base64) !== Boolean(v.url), "Send exactly one of base64 or url")
      .parse(request.body);
    return response.json(
      await saveDraftRowImage(authenticatedUserId(request), request.params.draftId, request.params.rowId, input, actor(request)),
    );
  } catch (error) {
    return sendError(response, error);
  }
});

/**
 * PUT /api/agent/drafts/:draftId/rows/:rowId/merchant-logo { domain }: the logo
 * of this staged row's merchant, for all of its entries with an automatic
 * logo. DELETE: no logo for this merchant.
 */
hermesWorkflowRouter.put("/drafts/:draftId/rows/:rowId/merchant-logo", requireAccountAuth(["drafts:write", "transactions:write"]), async (request, response) => {
  try {
    const { domain } = z.object({ domain: z.string().min(3).max(253) }).strict().parse(request.body);
    return response.json(
      await setDraftRowMerchantLogo(authenticatedUserId(request), request.params.draftId, request.params.rowId, domain, actor(request)),
    );
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.delete("/drafts/:draftId/rows/:rowId/merchant-logo", requireAccountAuth(["drafts:write", "transactions:write"]), async (request, response) => {
  try {
    return response.json(
      await setDraftRowMerchantLogo(authenticatedUserId(request), request.params.draftId, request.params.rowId, null, actor(request)),
    );
  } catch (error) {
    return sendError(response, error);
  }
});

const ReconcileSchema = z.object({
  expectedVersion: z.number().int().positive(),
  rows: z.array(z.object({
    rowId: z.string().min(1),
    /** An entry id, null for "no match", or "auto" to let Fortuna match it again. */
    transactionId: z.string().min(1).nullable(),
  }).strict()).max(500).optional(),
  entries: z.array(z.object({
    transactionId: z.string().min(1),
    action: z.enum(["keep", "delete", "move"]),
    accountId: z.string().min(1).nullable().optional(),
  }).strict()).max(500).optional(),
}).strict().refine((value) => value.rows?.length || value.entries?.length, "Send rows or entries to change");

hermesWorkflowRouter.patch("/drafts/:draftId/reconcile", requireAccountAuth(["drafts:write"]), async (request, response) => {
  try {
    const input = ReconcileSchema.parse(request.body);
    return response.json(await HermesWorkflowService.reconcileDraft(
      authenticatedUserId(request), request.params.draftId, input, actor(request),
    ));
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.patch("/drafts/:draftId/account", requireAccountAuth(["drafts:write", "accounts:read"]), async (request, response) => {
  try {
    const input = z.object({
      expectedVersion: z.number().int().positive(),
      accountIdentifier: z.string().trim().min(1).max(120),
      selectedOnly: z.boolean().default(true),
    }).strict().parse(request.body);
    return response.json(await HermesWorkflowService.assignDraftAccount(
      authenticatedUserId(request), request.params.draftId, input, actor(request),
    ));
  } catch (error) {
    return sendError(response, error);
  }
});

// The answer to a draft's accountQuestions (from validate): add the card,
// link the identifier, or create the account it belongs to.
hermesWorkflowRouter.post(
  "/drafts/:draftId/account-questions/answer",
  requireAccountAuth(["drafts:write", "accounts:write"]),
  async (request, response) => {
    try {
      const userId = authenticatedUserId(request);
      await HermesWorkflowService.getDraft(userId, request.params.draftId);
      const answered = await answerDraftAccountQuestion(userId, DraftAccountAnswerSchema.parse(request.body));
      return response.json({ answered });
    } catch (error) {
      return sendError(response, error);
    }
  },
);

hermesWorkflowRouter.post("/drafts/:draftId/proposals", requireAccountAuth(["classification:write"]), async (request, response) => {
  try {
    const input = SubmitProposalsSchema.parse(request.body);
    return response.status(201).json({ proposals: await HermesWorkflowService.submitProposals(authenticatedUserId(request), request.params.draftId, input, actor(request)) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/proposals/:proposalId/decision", requireAccountAuth(["drafts:write"]), async (request, response) => {
  try {
    const { decision } = z.object({ decision: z.enum(["accept", "reject"]) }).strict().parse(request.body);
    return response.json({ proposal: await HermesWorkflowService.decideProposal(authenticatedUserId(request), request.params.proposalId, decision, actor(request)) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts/:draftId/validate", requireAccountAuth(["drafts:read"]), async (request, response) => {
  try {
    return response.json(await HermesWorkflowService.prepareCommit(authenticatedUserId(request), request.params.draftId, actor(request)));
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts/:draftId/commit", requireAccountAuth(["imports:commit"]), async (request, response) => {
  try {
    const input = z.object({ confirmationToken: z.string().min(1), confirmed: z.literal(true) }).strict().parse(request.body);
    return response.json(await HermesWorkflowService.commitDraft(authenticatedUserId(request), request.params.draftId, input.confirmationToken, input.confirmed, actor(request)));
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts/commit-selection", requireAccountAuth(["imports:commit"]), async (request, response) => {
  try {
    const input = z.object({
      items: z.array(z.object({ draftId: z.string().min(1), confirmationToken: z.string().min(1) }).strict()).min(1).max(20),
      confirmed: z.literal(true),
    }).strict().parse(request.body);
    const results = await HermesWorkflowService.commitDrafts(authenticatedUserId(request), input.items, input.confirmed, actor(request));
    return response.json({ success: true, results });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.delete("/drafts/:draftId", requireAccountAuth(["drafts:write"]), async (request, response) => {
  try {
    return response.json({ draft: await HermesWorkflowService.discardDraft(authenticatedUserId(request), request.params.draftId, actor(request)) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/drafts/:draftId/jobs", requireAccountAuth(["classification:write"]), async (request, response) => {
  try {
    const { targetType } = z.object({ targetType: z.enum(["main_import", "trip_import", "parser_development", "existing_transactions"]) }).strict().parse(request.body);
    return response.status(201).json({ job: await HermesWorkflowService.createJob(authenticatedUserId(request), request.params.draftId, targetType, actor(request)) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/jobs/claim", requireAccountAuth(["classification:write"]), async (request, response) => {
  try {
    const input = z.object({ agentId: z.string().min(1).max(100), capabilities: z.array(z.string()).max(20).default([]), leaseSeconds: z.number().int().min(30).max(1800).default(300) }).strict().parse(request.body);
    return response.json({ job: await HermesWorkflowService.claimJob(authenticatedUserId(request), input.agentId, input.capabilities, input.leaseSeconds) });
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.get("/jobs/:jobId/context", requireAccountAuth(["classification:write", "drafts:read"]), async (request, response) => {
  try {
    const job = await prismaJobContext(authenticatedUserId(request), request.params.jobId);
    return response.json(job);
  } catch (error) {
    return sendError(response, error);
  }
});

hermesWorkflowRouter.post("/jobs/:jobId/finish", requireAccountAuth(["classification:write"]), async (request, response) => {
  try {
    const input = z.object({ agentId: z.string().min(1), success: z.boolean(), retryable: z.boolean().optional(), error: z.string().max(4000).optional() }).strict().parse(request.body);
    return response.json({ job: await HermesWorkflowService.finishJob(authenticatedUserId(request), request.params.jobId, input.agentId, input) });
  } catch (error) {
    return sendError(response, error);
  }
});

async function prismaJobContext(userId: string, jobId: string) {
  const job = await (await import("../../lib/prisma")).default.classificationJob.findFirst({
    where: { id: jobId, userId },
    include: { draft: { include: { rows: { orderBy: { rowIndex: "asc" } } } } },
  });
  if (!job) throw Object.assign(new Error("Classification job not found"), { status: 404 });
  return { job, draft: job.draft };
}
