import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { authenticatedUserId, requireAccountAuth, requireAccountAuthAnyOf } from "../auth/auth.middleware";
import { runEmailIngest } from "./poller";
import {
  emailStatus,
  newestEntries,
  rollbackTemplate,
  retireTemplate,
  setPaused,
  setSenderIgnored,
  skippedCharges,
} from "./status.service";

/**
 * /api/agent/email: Fortuna's own bank email reader, for the web and mobile
 * apps (trusted frontend) and API tokens. Reading the status and the newest
 * entries takes transactions:write, transactions:review or accounts:read (as
 * the sources do); changing it (pause, check now, templates, ignored senders)
 * takes accounts:write.
 */
export const emailIngestRouter = Router();

const read = requireAccountAuthAnyOf(["transactions:write", "transactions:review", "accounts:read"]);
const write = requireAccountAuth(["accounts:write"]);

type Handler = (request: Request, response: Response, userId: string) => Promise<unknown>;
const handle = (work: Handler) => async (request: Request, response: Response, next: NextFunction) => {
  try {
    response.setHeader("Cache-Control", "no-store");
    await work(request, response, authenticatedUserId(request));
  } catch (error) {
    if (error instanceof z.ZodError)
      return response.status(400).json({ error: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
    const status = (error as { status?: number }).status;
    if (typeof status === "number") return response.status(status).json({ error: (error as Error).message });
    next(error);
  }
};

emailIngestRouter.get(
  "/status",
  read,
  handle(async (_request, response, userId) => {
    response.json(await emailStatus(userId));
  }),
);

emailIngestRouter.get(
  "/entries",
  read,
  handle(async (request, response, userId) => {
    const query = z
      .object({
        since: z.string().datetime({ offset: true }).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
      })
      .parse(request.query);
    const options = { since: query.since ? new Date(query.since) : null, limit: query.limit };
    response.json({ entries: await newestEntries(userId, options), skippedCharges: await skippedCharges(userId, options) });
  }),
);

emailIngestRouter.post(
  "/pause",
  write,
  handle(async (request, response, userId) => {
    const { paused } = z.object({ paused: z.boolean() }).passthrough().parse(request.body);
    response.json(await setPaused(userId, paused));
  }),
);

emailIngestRouter.post(
  "/check",
  write,
  handle(async (_request, response, userId) => {
    response.json(await runEmailIngest(userId));
  }),
);

emailIngestRouter.post(
  "/templates/:templateId/rollback",
  write,
  handle(async (request, response, userId) => {
    response.json(await rollbackTemplate(userId, request.params.templateId));
  }),
);

emailIngestRouter.post(
  "/templates/:templateId/retire",
  write,
  handle(async (request, response, userId) => {
    response.json(await retireTemplate(userId, request.params.templateId));
  }),
);

emailIngestRouter.post(
  "/ignored-senders",
  write,
  handle(async (request, response, userId) => {
    const body = z
      .object({ sender: z.string().trim().toLowerCase().email().max(320), ignored: z.boolean().default(true) })
      .passthrough()
      .parse(request.body);
    response.json(await setSenderIgnored(userId, body.sender, body.ignored));
  }),
);
