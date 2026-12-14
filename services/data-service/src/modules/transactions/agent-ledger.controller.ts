import type { PrismaClient } from "@prisma/client";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticatedUserId, requireAccountAuth, requireAccountAuthAnyOf } from "../auth/auth.middleware";
import { proposeFromAgent } from "../chat/external-proposals";
import { checkStatementTotals } from "../chat/tools/statement-totals";
import { ReadTools } from "../chat/tools/read";
import { listDuplicatePairs } from "../duplicates/duplicate-pairs";

/**
 * /api/agent/ledger: the ledger questions Fortuna's chat answers, for other assistants:
 * searching transactions (as chat's find_transactions), possible duplicates (resolved
 * only by a proposal the user approves) and checking a staged import against the
 * statement's own totals (as chat's check_statement_totals).
 */
export function createAgentLedgerRouter(db: PrismaClient) {
const agentLedgerRouter = Router();

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const mask = (value: string | null) => (value ? `••••${value.replace(/\s/g, "").slice(-4)}` : null);

function fail(response: Response, error: unknown) {
  if (error instanceof z.ZodError) return response.status(400).json({ error: error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
  const status = (error as { status?: number }).status;
  return response.status(typeof status === "number" ? status : 500).json({ error: error instanceof Error ? error.message : "Ledger request failed" });
}
const handle = (work: (request: Request) => Promise<unknown>, status = 200) => async (request: Request, response: Response) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    return response.status(status).json(await work(request));
  } catch (error) {
    return fail(response, error);
  }
};

/**
 * POST /transactions/search { dateFrom, dateTo (ISO with offset; dateTo exclusive), search?, currency?,
 * accountIdentifier?, categoryId?, includeInternal?, transactionIds?, offset?, limit? }.
 */
agentLedgerRouter.post(
  "/transactions/search",
  requireAccountAuthAnyOf(["analytics:read", "transactions:review"]),
  handle(async (request) => {
    const { rows, total } = await new ReadTools(db).transactionPage(authenticatedUserId(request), request.body);
    const offset = Number(request.body?.offset ?? 0);
    return {
      total,
      offset,
      nextOffset: offset + rows.length < total ? offset + rows.length : null,
      rows: rows.map((row) => ({ ...row, accountIdentifier: mask(row.accountIdentifier) })),
    };
  }),
);

/** GET /duplicates?dateFrom&dateTo&accountIdentifier&limit: saved transactions that look recorded twice. */
agentLedgerRouter.get(
  "/duplicates",
  requireAccountAuth(["transactions:review"]),
  handle((request) => {
    const query = z
      .object({ dateFrom: day, dateTo: day, accountIdentifier: z.string().max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(request.query);
    return listDuplicatePairs(authenticatedUserId(request), query);
  }),
);

/** POST /duplicates/proposals { keepId, otherId, action, idempotencyKey? }: for the user to approve in Fortuna. */
agentLedgerRouter.post(
  "/duplicates/proposals",
  requireAccountAuth(["transactions:review"]),
  handle((request) => {
    const input = z
      .object({
        keepId: z.string().min(1).max(128),
        otherId: z.string().min(1).max(128),
        action: z.enum(["delete_other", "keep_both"]),
        idempotencyKey: z.string().min(8).max(120).optional(),
        summary: z.string().max(500).optional(),
      })
      .strict()
      .parse(request.body);
    const { idempotencyKey, summary, ...action } = input;
    return proposeFromAgent(db, authenticatedUserId(request), {
      action: { kind: "resolve_duplicate", ...action },
      idempotencyKey,
      summary,
      assistant: "Your assistant",
    });
  }, 201),
);

/** GET /drafts/:draftId/statement-totals: the staged import against the statement's printed balances and totals. */
agentLedgerRouter.get(
  "/drafts/:draftId/statement-totals",
  requireAccountAuth(["drafts:read"]),
  handle((request) =>
    checkStatementTotals(db, { userId: authenticatedUserId(request), runId: "agent-api", conversationId: "agent-api" }, { draftId: request.params.draftId }),
  ),
);

return agentLedgerRouter;
}
