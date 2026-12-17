import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { isTransitRow } from "./reconcile-plan";

type Db = Prisma.TransactionClient | typeof prisma;
type Row = Record<string, any>;

/** The card a SimplyGo Transit Statement row says paid (file-parser reads it off the letterhead). */
export const transitCardLast4 = (row: Row) => {
  const value = String(row.metadata?.cardLast4 ?? "").trim();
  return /^\d{4}$/.test(value) ? value : null;
};

/**
 * Where a SimplyGo Transit Statement's journeys are booked when no logged
 * entry matches them: the card that paid, so every journey sits on that
 * card's account like the add-on's own. The card is the SimplyGo card with
 * the statement's last 4 linked in Settings, else the one Fortuna card with
 * them. A statement that names no card, or one that is excluded, unlinked or
 * ambiguous, stays on the statement's own account (its "SimplyGo" identifier).
 * Rows of other statements are returned as they are.
 */
export async function bookTransitRowsToCards<T extends Row>(db: Db, userId: string, rows: T[]): Promise<T[]> {
  const wanted = [...new Set(rows.filter(isTransitRow).map(transitCardLast4).filter((last4): last4 is string => !!last4))];
  if (!wanted.length) return rows;
  const [linked, cards] = await Promise.all([
    db.simplyGoCard.findMany({
      where: { userId, last4: { in: wanted }, excluded: false, accountId: { not: null } },
      select: { last4: true, accountId: true, cardId: true },
    }),
    db.card.findMany({ where: { userId, last4: { in: wanted } }, select: { id: true, last4: true, accountId: true } }),
  ]);
  const targets = new Map<string, { accountId: string; cardId: string | null }>();
  for (const last4 of wanted) {
    const viaSimplyGo = linked.filter((card) => card.last4 === last4);
    const viaCards = cards.filter((card) => card.last4 === last4);
    if (viaSimplyGo.length === 1)
      targets.set(last4, { accountId: viaSimplyGo[0].accountId!, cardId: viaSimplyGo[0].cardId });
    else if (!viaSimplyGo.length && viaCards.length === 1)
      targets.set(last4, { accountId: viaCards[0].accountId, cardId: viaCards[0].id });
  }
  return rows.map((row) => {
    const last4 = isTransitRow(row) ? transitCardLast4(row) : null;
    const target = last4 ? targets.get(last4) : undefined;
    return target ? { ...row, accountId: target.accountId, ...(target.cardId ? { cardId: target.cardId } : {}) } : row;
  });
}
