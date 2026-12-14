import type { PrismaClient } from "@prisma/client";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticatedUserId, requireAccountAuth, requireAccountAuthAnyOf } from "../auth/auth.middleware";
import { agentProposal, proposeFromAgent } from "../chat/external-proposals";
import {
  analyseTripSheet,
  findTripTransactions,
  readSpreadsheetPage,
  stageTripSheet,
  stageTripSheetSchema,
  tripGapReport,
  tripSheetMappingSchema,
} from "./trip-sheet.service";

/**
 * /api/agent/trips: the trip-from-spreadsheet workflow for other assistants (finance-mcp),
 * the same as Fortuna's chat tools. Reading needs trips:read; staging a sheet and making
 * proposals need trips:write. Proposals wait for the user's approval in Fortuna.
 */
export function createAgentTripsRouter(db: PrismaClient) {
const agentTripsRouter = Router();

const read = requireAccountAuth(["trips:read"]);
const write = requireAccountAuth(["trips:write"]);
const fileRef = z.string().min(1).max(128);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function fail(response: Response, error: unknown) {
  if (error instanceof z.ZodError) return response.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
  const status = (error as { status?: number }).status;
  return response.status(typeof status === "number" ? status : 500).json({ error: error instanceof Error ? error.message : "Trip request failed" });
}
const actor = (request: Request) => ({ actorType: request.apiAuth?.actorType || ("api_token" as const), actorId: request.apiAuth?.tokenId });
const handle = (work: (request: Request) => Promise<unknown>, status = 200) => async (request: Request, response: Response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.status(status).json(await work(request));
  } catch (error) {
    return fail(response, error);
  }
};

/** GET /spreadsheets/:fileRef?sheet&fromRow&limit: a registered .xlsx, .xls or CSV file's rows by sheet. */
agentTripsRouter.get(
  "/spreadsheets/:fileRef",
  requireAccountAuthAnyOf(["trips:read", "drafts:read"]),
  handle((request) => {
    const query = z
      .object({ sheet: z.string().max(120).optional(), fromRow: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(400).optional() })
      .parse(request.query);
    return readSpreadsheetPage(authenticatedUserId(request), fileRef.parse(request.params.fileRef), query);
  }),
);

/** POST /sheets/analyse { fileRef, mapping? }: how the sheet reads and which trip it belongs to. Reads only. */
agentTripsRouter.post(
  "/sheets/analyse",
  read,
  handle((request) => {
    const input = z.object({ fileRef, mapping: tripSheetMappingSchema.optional() }).strict().parse(request.body);
    return analyseTripSheet(authenticatedUserId(request), { fileId: input.fileRef, mapping: input.mapping });
  }),
);

/** GET /:tripId/ledger-candidates?dateFrom&dateTo: main-ledger spending, inputs and outputs for the trip. */
agentTripsRouter.get(
  "/:tripId/ledger-candidates",
  read,
  handle((request) => {
    const query = z.object({ dateFrom: day.optional(), dateTo: day.optional() }).parse(request.query);
    return findTripTransactions(authenticatedUserId(request), request.params.tripId, query);
  }),
);

/** POST /:tripId/gap-report { fileRef, mapping? }: the sheet against the ledger and the trip. Reads only. */
agentTripsRouter.post(
  "/:tripId/gap-report",
  read,
  handle((request) => {
    const input = z.object({ fileRef, mapping: tripSheetMappingSchema.optional() }).strict().parse(request.body);
    return tripGapReport(authenticatedUserId(request), { tripId: request.params.tripId, fileId: input.fileRef, mapping: input.mapping });
  }),
);

/** POST /:tripId/stage-sheet { fileRef, ... }: stage the sheet's cash rows as a trip import for review. */
agentTripsRouter.post(
  "/:tripId/stage-sheet",
  write,
  handle((request) => {
    const input = stageTripSheetSchema.omit({ tripId: true }).extend({ fileRef }).strict().parse(request.body);
    const { fileRef: fileId, ...rest } = input;
    return stageTripSheet(authenticatedUserId(request), { ...rest, tripId: request.params.tripId, fileId }, actor(request));
  }),
);

const ProposalSchema = z
  .object({
    action: z.object({ kind: z.enum(["create_trip", "trip_links", "trip_fundings", "trip_splits", "commit_drafts"]) }).passthrough(),
    idempotencyKey: z.string().min(8).max(120).optional(),
    summary: z.string().max(500).optional(),
  })
  .strict();

/**
 * POST /proposals { action: { kind, ... }, idempotencyKey?, summary? }: a change for the user
 * to approve in Fortuna (Chat → Assistant proposals). commit_drafts only commits trip imports.
 */
agentTripsRouter.post(
  "/proposals",
  write,
  handle(async (request) => {
    const userId = authenticatedUserId(request);
    const input = ProposalSchema.parse(request.body);
    if (input.action.kind === "commit_drafts") {
      const ids = z.object({ draftIds: z.array(z.string().min(1).max(128)).min(1).max(20) }).passthrough().parse(input.action).draftIds;
      const drafts = await db.importDraft.count({ where: { userId, id: { in: ids }, mode: "trip" } });
      if (drafts !== ids.length) throw Object.assign(new Error("trips:write commits only trip imports"), { status: 403 });
    }
    return proposeFromAgent(db, userId, {
      action: input.action as { kind: string },
      idempotencyKey: input.idempotencyKey,
      summary: input.summary,
      assistant: "Your assistant",
    });
  }, 201),
);

/** GET /proposals/:id: whether the user approved, rejected or hasn't decided yet, and what was applied. */
agentTripsRouter.get(
  "/proposals/:proposalId",
  requireAccountAuthAnyOf(["trips:read", "trips:write", "transactions:review"]),
  handle((request) => agentProposal(db, authenticatedUserId(request), request.params.proposalId)),
);

return agentTripsRouter;
}
