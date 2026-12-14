import { Prisma } from "@prisma/client";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../../lib/prisma";
import { authenticatedUserId, requireAccountAuth } from "../auth/auth.middleware";
import { clearMerchantLogo, listMerchantLogos, retryMerchantLogo, setMerchantLogo } from "./merchant-logos.service";
import { runForUser } from "./scheduler";

const sendError = (response: Response, next: NextFunction, error: unknown) => {
  if (error instanceof z.ZodError)
    return response.status(400).json({ error: error.issues.map((i) => i.message).join("; ") });
  const status = (error as { status?: number }).status;
  if (typeof status === "number") return response.status(status).json({ error: (error as Error).message });
  next(error);
};

const MerchantLogoInput = z
  .object({
    domain: z.string().min(3).max(253).optional(),
    url: z.string().url().max(2000).optional(),
    base64: z.string().min(1).optional(),
  })
  .refine((v) => [v.domain, v.url, v.base64].filter(Boolean).length === 1, "Send one of domain, url or base64");

async function audit(tx: Prisma.TransactionClient, request: Request, userId: string, toolName: string, afterValue: Prisma.InputJsonValue) {
  await tx.agentAuditEvent.create({
    data: {
      userId,
      actorType: request.apiAuth?.actorType || "api_token",
      actorId: request.apiAuth?.tokenId,
      requestId: request.header("x-request-id") || undefined,
      toolName,
      targetType: "transaction",
      targetId: request.params.id,
      afterValue,
    },
  });
}

/**
 * PUT /api/agent/transactions/:id/merchant-logo { domain } | { url } | { base64 }:
 * the logo of this entry's merchant, for all of its entries with an automatic
 * logo. DELETE: no logo for this merchant.
 */
export const transactionMerchantLogoRouter = Router();

transactionMerchantLogoRouter.put("/:id/merchant-logo", requireAccountAuth(["transactions:write"]), async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const input = MerchantLogoInput.parse(request.body);
    const result = await prisma.$transaction(
      async (tx) => {
        const saved = await setMerchantLogo(tx, userId, request.params.id, input);
        await audit(tx, request, userId, "set_merchant_logo", {
          merchantKey: saved.merchantKey,
          imageId: saved.imageId,
          source: input.domain ? "domain" : input.url ? "url" : "upload",
          transactions: saved.transactions,
        });
        return saved;
      },
      { timeout: 60000 },
    );
    response.json(result);
  } catch (error) {
    sendError(response, next, error);
  }
});

transactionMerchantLogoRouter.delete("/:id/merchant-logo", requireAccountAuth(["transactions:write"]), async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const result = await prisma.$transaction(async (tx) => {
      const saved = await clearMerchantLogo(tx, userId, request.params.id);
      await audit(tx, request, userId, "clear_merchant_logo", { merchantKey: saved.merchantKey, transactions: saved.transactions });
      return saved;
    });
    response.json(result);
  } catch (error) {
    sendError(response, next, error);
  }
});

/** GET /api/agent/merchant-logos: every merchant and what was found. POST /run: a pass now (the backfill). */
export const merchantLogosRouter = Router();

merchantLogosRouter.get("/", requireAccountAuth(["transactions:review"]), async (request, response, next) => {
  try {
    const search = z.string().max(120).optional().parse(request.query.search || undefined);
    response.json({ merchants: await listMerchantLogos(prisma, authenticatedUserId(request), search) });
  } catch (error) {
    sendError(response, next, error);
  }
});

/** POST /api/agent/merchant-logos/:merchantKey/retry: look one merchant up again now (not one the user set). */
merchantLogosRouter.post("/:merchantKey/retry", requireAccountAuth(["transactions:write"]), async (request, response, next) => {
  try {
    const userId = authenticatedUserId(request);
    const retried = await retryMerchantLogo(prisma, userId, request.params.merchantKey);
    const stats = await runForUser(userId);
    const [merchant] = await listMerchantLogos(prisma, userId, request.params.merchantKey);
    response.json({ ...retried, pass: stats, merchant: merchant ?? null });
  } catch (error) {
    sendError(response, next, error);
  }
});

merchantLogosRouter.post("/run", requireAccountAuth(["transactions:write"]), async (request, response, next) => {
  try {
    const stats = await runForUser(authenticatedUserId(request));
    if (!stats) return response.status(503).json({ error: "The logo job isn't available" });
    response.json(stats);
  } catch (error) {
    sendError(response, next, error);
  }
});
