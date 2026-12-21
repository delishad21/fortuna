import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import prisma from "../../lib/prisma";
import { syncBusMrtRules } from "./bus-mrt";
import { simplygoStatus, SimplyGoServiceError, type Deps } from "./service";
import { writeJourneys } from "./writer";

/**
 * Linking the SimplyGo account's cards to Fortuna. Nothing is linked or made
 * without the user: Settings lists each card with a suggestion (the one
 * Fortuna card with the same last 4 digits) and the user picks a card or an
 * account, makes a new one, or excludes the card. An EZ-Link card is stored
 * value, so a new one is a wallet account (institution EZ-Link): its journeys
 * are spending, its top-ups transfers in. Linking writes the journeys kept
 * for the card (60 days), with no request to SimplyGo.
 */

export const LinkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link"), cardId: z.string().min(1) }).strict(),
  z.object({ action: z.literal("link_account"), accountId: z.string().min(1) }).strict(),
  z
    .object({
      action: z.literal("create"),
      name: z.string().trim().min(1).max(80).optional(),
      type: z.enum(["credit_card", "savings", "current", "other"]).optional(),
      institution: z.string().trim().min(1).max(80).optional(),
    })
    .strict(),
  z.object({ action: z.literal("exclude") }).strict(),
  z.object({ action: z.literal("include") }).strict(),
  z.object({ action: z.literal("unlink") }).strict(),
]);
export type LinkInput = z.infer<typeof LinkSchema>;

export const EZLINK_INSTITUTION = "EZ-Link";

export async function linkCard(userId: string, id: string, raw: unknown, deps: Deps = {}) {
  const db: PrismaClient = deps.db ?? prisma;
  const input = LinkSchema.parse(raw);
  const sgCard = await db.simplyGoCard.findFirst({ where: { id, userId } });
  if (!sgCard) throw new SimplyGoServiceError(404, "That SimplyGo card isn't on your account.");
  const now = deps.now ?? new Date();
  const label = sgCard.kind === "abt" ? `EZ-Link ••${sgCard.last4 ?? "????"}` : `Card ••${sgCard.last4 ?? "????"}`;

  /** The account's card with the SimplyGo card's last 4 digits, added when it has none. */
  const cardUnder = async (accountId: string) => {
    if (!sgCard.last4) return null;
    const existing = await db.card.findFirst({ where: { userId, accountId, last4: sgCard.last4 }, select: { id: true } });
    if (existing) return existing.id;
    const made = await db.card.create({
      data: { userId, accountId, last4: sgCard.last4, nickname: sgCard.kind === "abt" ? "EZ-Link" : null },
      select: { id: true },
    });
    return made.id;
  };

  let data: { accountId?: string | null; cardId?: string | null; excluded?: boolean; linkedAt?: Date | null } = {};
  if (input.action === "link") {
    const card = await db.card.findFirst({ where: { id: input.cardId, userId }, select: { id: true, accountId: true } });
    if (!card) throw new SimplyGoServiceError(404, "That Fortuna card wasn't found.");
    data = { cardId: card.id, accountId: card.accountId, excluded: false, linkedAt: now };
  } else if (input.action === "link_account") {
    const account = await db.financialAccount.findFirst({ where: { id: input.accountId, userId }, select: { id: true } });
    if (!account) throw new SimplyGoServiceError(404, "That account wasn't found.");
    data = { accountId: account.id, cardId: await cardUnder(account.id), excluded: false, linkedAt: now };
  } else if (input.action === "create") {
    const wallet = sgCard.kind === "abt";
    const account = await db.financialAccount.create({
      data: {
        userId,
        name: input.name ?? label,
        type: input.type ?? (wallet ? "other" : "credit_card"),
        institution: input.institution ?? (wallet ? EZLINK_INSTITUTION : null),
        color: wallet ? "#0f766e" : "#6366f1",
      },
      select: { id: true },
    });
    data = { accountId: account.id, cardId: await cardUnder(account.id), excluded: false, linkedAt: now };
  } else if (input.action === "exclude") {
    data = { excluded: true };
  } else if (input.action === "include") {
    data = { excluded: false };
  } else {
    data = { accountId: null, cardId: null, linkedAt: null };
  }
  await db.simplyGoCard.update({ where: { id: sgCard.id }, data });
  // The instruction pass doesn't hold up the answer.
  const written = await writeJourneys(userId, now, db, { request: deps.classify, background: true });
  await syncBusMrtRules(userId, db);
  return { written, status: await simplygoStatus(userId, deps) };
}
