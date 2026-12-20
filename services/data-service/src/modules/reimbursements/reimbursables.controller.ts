import type { PrismaClient } from "@prisma/client";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z, ZodError } from "zod";
import prisma from "../../lib/prisma";
import { withDatabase } from "../../lib/database-context";
import { authenticatedUserId, requireAccountAuth, requireAccountAuthAnyOf } from "../auth/auth.middleware";
import { EntryError, type EntryActor } from "../transactions/assistant-entries.service";
import { LinkError } from "./links.core";
import { MATCH_ORDERS } from "./reimbursables.core";
import {
  clearReimbursable,
  confirmRepayment,
  deferRepayment,
  dismissRepayment,
  listRepaymentProposals,
  matchRepayment,
  overview,
  owedByNames,
  renameOwedBy,
  resolveReimbursements,
  setOwedBy,
  setReimbursable,
  setRemainder,
  unlinkRepayment,
} from "./reimbursables.service";
import { PaidBackSchema, RecordSchema, paidBack, paidBackOptions, recordRepayments, undoRepayments } from "./repayments.service";
import { proposeFromAgent } from "../chat/external-proposals";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dates are YYYY-MM-DD");
const ids = z.array(z.string().min(1)).min(1).max(500);
const note = z.string().max(500).nullable().optional();
/** Who owes it: a name (optional); null or "" clears it. */
export const owedBy = z.string().max(80, "Owed by is a name of at most 80 characters").nullable();
const flag = (value: unknown) => value === true || value === "true";
/** Several people, each with what they owe: a name (optional when alone), an amount and a note. */
export const shares = z
  .array(
    z
      .object({
        name: z.string().max(80, "A name is at most 80 characters").nullable().optional(),
        amount: z.number().positive("Each person owes more than 0"),
        note,
      })
      .strict(),
  )
  .min(1)
  .max(30);

const SearchSchema = z
  .object({
    query: z.string().max(200).optional(),
    dateFrom: day.optional(),
    dateTo: day.optional(),
    account: z.string().max(120).optional(),
    category: z.string().max(120).optional(),
  })
  .strict();
const SetSchema = z
  .object({
    ids: ids.optional(),
    search: SearchSchema.optional(),
    amount: z.number().positive().nullable().optional(),
    note,
    owedBy: owedBy.optional(),
    shares: shares.optional(),
    preview: z.boolean().optional(),
  })
  .strict()
  .refine((value) => !!value.ids?.length !== !!value.search, "Pass ids or search, not both")
  .refine(
    (value) => !value.shares || ((value.amount === undefined || value.amount === null) && value.owedBy === undefined),
    "Pass shares, or amount and owedBy, not both",
  );
export { SetSchema };
const OwedBySchema = z.object({ ids, owedBy }).strict();
/** The name's length (at most 80 once spaces are tidied) is checked by renameOwedBy. */
const RenameSchema = z.object({ from: z.string().max(200), to: z.string().max(200), preview: z.boolean().optional() }).strict();
const LinksSchema = z.array(z.object({ transactionId: z.string().min(1), amount: z.number().positive() }).strict()).min(1).max(200);
const ConfirmSchema = z
  .object({
    transactionId: z.string().min(1),
    links: LinksSchema,
    markReviewed: z.boolean().optional(),
    replace: z.boolean().optional(),
    remainderCategoryId: z.string().min(1).nullable().optional(),
  })
  .strict();
const DismissSchema = z
  .object({ transactionId: z.string().min(1), dismissed: z.boolean().optional(), categoryId: z.string().min(1).nullable().optional() })
  .strict();
const RemainderSchema = z.object({ transactionId: z.string().min(1), categoryId: z.string().min(1).nullable() }).strict();
const MatchSchema = z
  .object({
    transactionId: z.string().min(1),
    order: z.enum(MATCH_ORDERS).optional(),
    dateFrom: day.optional(),
    dateTo: day.optional(),
    scope: z.enum(["named", "all"]).optional(),
  })
  .strict();
const IdSchema = z.object({ transactionId: z.string().min(1) }).strict();
const RepaymentsSchema = RecordSchema.extend({
  /** With doubts, also make the confirmation card in Fortuna (chat › Assistant proposals). */
  propose: z.boolean().optional(),
  idempotencyKey: z.string().min(1).max(120).optional(),
  assistant: z.string().min(1).max(60).optional(),
}).strict();
const ResolveSchema = z.object({ ids, resolved: z.boolean().optional() }).strict();

/**
 * Reimbursements, under /api/agent/reimbursables: the tab's two lists (owed
 * to me, unused money in), marking expenses reimbursable (by ids or a search;
 * owed by one person or several, each with their own amount), who owes them
 * (set on several at once, the names used so far, and renaming a person,
 * which merges them into someone already of that name),
 * Mark resolved (and undo), and suggested links: list, full matching in an
 * order the user picks, confirm (optionally with what the rest is), dismiss
 * ("Not a repayment") and later (leave it for the tab). Reading is open to
 * transactions:review or analytics:read; changes need transactions:review.
 * The apps call the same routes as the trusted frontend.
 */
export function createReimbursablesRouter(db: PrismaClient = prisma) {
  const router = Router();
  router.use((_request, _response, next) => void withDatabase(db, async () => next()));
  const read = requireAccountAuthAnyOf(["transactions:review", "analytics:read"]);
  const write = requireAccountAuth(["transactions:review"]);

  const actor = (request: Request): EntryActor => ({
    actorType: request.apiAuth?.actorType || "api_token",
    actorId: request.apiAuth?.tokenId,
    requestId: request.header("x-request-id") || undefined,
  });

  const handle =
    (work: (request: Request, response: Response) => Promise<unknown>) =>
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        response.setHeader("Cache-Control", "no-store");
        response.json(await work(request, response));
      } catch (error) {
        if (error instanceof ZodError)
          return response.status(400).json({ error: error.issues.map((issue) => issue.message).join("; ") });
        if (error instanceof EntryError)
          return response.status(error.status).json({ error: error.message, ...error.details });
        if (error instanceof LinkError) return response.status(error.status).json({ error: error.message });
        if (error instanceof Error && /not found$/i.test(error.message)) return response.status(404).json({ error: error.message });
        next(error);
      }
    };

  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

  router.get("/overview", read, handle(async (request) =>
    overview(authenticatedUserId(request), {
      resolved: request.query.resolved === undefined ? undefined : flag(request.query.resolved),
      suggestions: request.query.suggestions === undefined ? undefined : flag(request.query.suggestions),
    }),
  ));

  router.post("/set", write, handle(async (request) =>
    setReimbursable(authenticatedUserId(request), SetSchema.parse(request.body), actor(request)),
  ));
  router.get("/owed-by", read, handle(async (request) => owedByNames(authenticatedUserId(request))));
  router.post("/owed-by", write, handle(async (request) =>
    setOwedBy(authenticatedUserId(request), OwedBySchema.parse(request.body), actor(request)),
  ));
  router.post("/owed-by/rename", write, handle(async (request) =>
    renameOwedBy(authenticatedUserId(request), RenameSchema.parse(request.body), actor(request)),
  ));
  router.post("/clear", write, handle(async (request) =>
    clearReimbursable(authenticatedUserId(request), z.object({ ids }).strict().parse(request.body).ids, actor(request)),
  ));
  router.post("/resolve", write, handle(async (request) =>
    resolveReimbursements(authenticatedUserId(request), ResolveSchema.parse(request.body), actor(request)),
  ));

  router.get("/proposals", read, handle(async (request) => {
    const days = text(request.query.days);
    return listRepaymentProposals(authenticatedUserId(request), {
      transactionId: text(request.query.transactionId),
      days: days ? z.coerce.number().int().min(1).max(3650).parse(days) : undefined,
    });
  }));
  router.post("/proposals/confirm", write, handle(async (request) =>
    confirmRepayment(authenticatedUserId(request), ConfirmSchema.parse(request.body), actor(request)),
  ));
  router.get("/proposals/match", read, handle(async (request) =>
    matchRepayment(
      authenticatedUserId(request),
      MatchSchema.parse(Object.fromEntries(Object.entries(request.query).map(([key, value]) => [key, text(value)]).filter(([, value]) => value !== undefined))),
    ),
  ));
  router.post("/proposals/dismiss", write, handle(async (request) =>
    dismissRepayment(authenticatedUserId(request), DismissSchema.parse(request.body), actor(request)),
  ));
  router.post("/proposals/later", write, handle(async (request) =>
    deferRepayment(authenticatedUserId(request), IdSchema.parse(request.body).transactionId, actor(request)),
  ));
  router.post("/remainder", write, handle(async (request) =>
    setRemainder(authenticatedUserId(request), RemainderSchema.parse(request.body), actor(request)),
  ));
  // Repayments no email reports (PayLah transfers in): recorded from a screenshot's rows, or "Paid back" on a share.
  const record = requireAccountAuth(["transactions:write", "transactions:review"]);
  router.post("/repayments", record, handle(async (request) => {
    const { propose, idempotencyKey, assistant, ...input } = RepaymentsSchema.parse(request.body);
    const userId = authenticatedUserId(request);
    const result = await recordRepayments(userId, input, actor(request));
    if (result.status === "applied")
      return { ...result, undo: { route: "POST /api/agent/reimbursables/repayments/undo", batchId: result.batch.batchId } };
    if (result.status !== "needs_confirmation" || !propose) return result;
    const proposal = await proposeFromAgent(db, userId, {
      action: { kind: "record_repayments", payments: input.payments, ...(input.account ? { account: input.account } : {}) },
      idempotencyKey,
      assistant,
    });
    return { ...result, proposal };
  }));
  router.post("/repayments/undo", record, handle(async (request) =>
    undoRepayments(authenticatedUserId(request), z.object({ batchId: z.string().min(1).max(128) }).strict().parse(request.body).batchId, actor(request)),
  ));
  router.get("/paid-back/:transactionId", read, handle(async (request) =>
    paidBackOptions(authenticatedUserId(request), z.string().min(1).max(128).parse(request.params.transactionId)),
  ));
  router.post("/paid-back", record, handle(async (request) =>
    paidBack(authenticatedUserId(request), PaidBackSchema.parse(request.body), actor(request)),
  ));
  router.post("/unlink", write, handle(async (request) =>
    unlinkRepayment(authenticatedUserId(request), IdSchema.parse(request.body).transactionId, actor(request)),
  ));

  return router;
}
