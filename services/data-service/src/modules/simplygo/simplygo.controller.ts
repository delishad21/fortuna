import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../../lib/prisma";
import { authenticatedUserId, requireAccountAuth, requireAccountAuthAnyOf } from "../auth/auth.middleware";
import { applyBusMrtToPast, pastBusMrt, setBusMrtInternal } from "./bus-mrt";
import { linkCard } from "./cards";
import { checkNow, refreshCheck, resendCode, setEnabled, setStopped, signIn, signOut, simplygoCards, simplygoStatus, submitCode } from "./service";
import { ANY_REVIEW } from "../../lib/ledger-scope";

/**
 * /api/agent/simplygo: the SimplyGo add-on, for the web and mobile apps
 * (trusted frontend) and API tokens (twee, Hermes). Reading the status, the
 * cards and the recent journeys takes transactions:write, transactions:review
 * or accounts:read; changing anything (the switches, signing in, the code,
 * linking cards, BUS/MRT) takes accounts:write. The password and the code
 * travel in the body, which nothing logs; no answer carries them, the
 * session or the account's client id.
 */
export const simplygoRouter = Router();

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

const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {};

/** The newest journeys in the ledger (Fortuna's and twee's), with their legs and card. */
export async function recentJourneys(userId: string, options: { days: number; limit: number }, now = new Date()) {
  const since = new Date(now.getTime() - options.days * 86_400_000);
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      // The journeys Fortuna wrote, waiting for review or not.
      ...ANY_REVIEW,
      date: { gte: new Date(`${since.toISOString().slice(0, 10)}T00:00:00.000Z`) },
      OR: [{ externalId: { startsWith: "simplygo:" } }, { externalId: { startsWith: "notif:sg.com.transitlink:" } }],
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: options.limit,
    select: {
      id: true,
      externalId: true,
      date: true,
      description: true,
      label: true,
      amountIn: true,
      amountOut: true,
      reviewStatus: true,
      metadata: true,
      account: { select: { id: true, name: true } },
      category: { select: { name: true } },
    },
  });
  return rows.map((row) => {
    const metadata = record(row.metadata);
    const simplygo = record(record(metadata.assistant).simplygo);
    const topUp = record(record(metadata.assistant).simplygoTopUp);
    return {
      id: row.id,
      kind: Object.keys(topUp).length ? ("topup" as const) : ("journey" as const),
      writtenBy: row.externalId?.startsWith("notif:") || simplygo.groupedBy === "twee" ? "twee" : "fortuna",
      date: row.date.toISOString().slice(0, 10),
      time: typeof metadata.time === "string" ? metadata.time : null,
      description: row.description,
      label: row.label,
      amount: row.amountOut != null ? -Number(row.amountOut) : Number(row.amountIn ?? 0),
      account: row.account,
      category: row.category?.name ?? null,
      reviewStatus: row.reviewStatus,
      legs: Array.isArray(simplygo.legs) ? simplygo.legs : [],
      card: simplygo.card ?? topUp.card ?? null,
    };
  });
}

simplygoRouter.get(
  "/status",
  read,
  handle(async (_request, response, userId) => response.json(await simplygoStatus(userId))),
);

simplygoRouter.get(
  "/cards",
  read,
  handle(async (_request, response, userId) => {
    const cards = await simplygoCards(userId);
    response.json({ cards: cards.map(({ ref: _ref, ...card }) => card) });
  }),
);

simplygoRouter.get(
  "/journeys",
  read,
  handle(async (request, response, userId) => {
    const query = z
      .object({ days: z.coerce.number().int().min(1).max(60).default(3), limit: z.coerce.number().int().min(1).max(200).default(50) })
      .parse(request.query);
    response.json({ journeys: await recentJourneys(userId, query) });
  }),
);

simplygoRouter.post(
  "/enabled",
  write,
  handle(async (request, response, userId) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body);
    response.json(await setEnabled(userId, enabled));
  }),
);

/** The kill switch. */
simplygoRouter.post(
  "/stopped",
  write,
  handle(async (request, response, userId) => {
    const { stopped } = z.object({ stopped: z.boolean() }).parse(request.body);
    response.json(await setStopped(userId, stopped));
  }),
);

simplygoRouter.post(
  "/sign-in",
  write,
  handle(async (request, response, userId) => response.json(await signIn(userId, request.body))),
);

simplygoRouter.post(
  "/code",
  write,
  handle(async (request, response, userId) => response.json(await submitCode(userId, record(request.body).code))),
);

simplygoRouter.post(
  "/code/resend",
  write,
  handle(async (_request, response, userId) => response.json(await resendCode(userId))),
);

simplygoRouter.post(
  "/sign-out",
  write,
  handle(async (_request, response, userId) => response.json(await signOut(userId))),
);

simplygoRouter.post(
  "/check",
  write,
  handle(async (_request, response, userId) => response.json(await checkNow(userId))),
);

/** Pull-to-refresh: skips quietly when paused, stopped, backing off or checked in the last 10 minutes; never clears a pause. */
simplygoRouter.post(
  "/refresh",
  write,
  handle(async (_request, response, userId) => response.json(await refreshCheck(userId))),
);

simplygoRouter.post(
  "/cards/:id",
  write,
  handle(async (request, response, userId) => response.json(await linkCard(userId, request.params.id, request.body))),
);

simplygoRouter.post(
  "/bus-mrt",
  write,
  handle(async (request, response, userId) => {
    const { internal } = z.object({ internal: z.boolean() }).parse(request.body);
    response.json(await setBusMrtInternal(userId, internal));
  }),
);

simplygoRouter.get(
  "/bus-mrt/past",
  read,
  handle(async (_request, response, userId) => response.json(await pastBusMrt(userId))),
);

simplygoRouter.post(
  "/bus-mrt/apply-past",
  write,
  handle(async (_request, response, userId) => response.json(await applyBusMrtToPast(userId))),
);
