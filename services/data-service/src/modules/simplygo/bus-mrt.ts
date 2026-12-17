import type { PrismaClient } from "@prisma/client";
import prisma from "../../lib/prisma";
import { TransactionService } from "../transactions/transactions.service";
import { ANY_REVIEW } from "../../lib/ledger-scope";

/**
 * "Mark BUS/MRT charges from linked cards as Internal?" With the add-on on,
 * each ride is its own entry (a journey), so the bank's daily BUS/MRT lump
 * for the same rides would count them twice. Yes makes one import rule per
 * account a SimplyGo bank card is linked to: description contains BUS/MRT,
 * Internal. Rules apply by account whatever the source, so the email reader,
 * statement imports and assistant entries all follow it, and reconcile still
 * matches the statement's BUS/MRT lines (it pairs by amount and date, not by
 * category). The rules follow the links: a card linked later gets one, an
 * account no linked card is on any more loses it.
 */

export const BUS_MRT_REASON_PREFIX = "SimplyGo add-on:";
const MATCH = "BUS/MRT";
/** Before the default "BUS/MRT transactions are Transportation" rule (50). */
const SORT_ORDER = 5;

type Db = PrismaClient;

/** The accounts SimplyGo bank cards are linked to (EZ-Link cards are wallets: their top-ups aren't BUS/MRT lines). */
export async function busMrtAccounts(userId: string, db: Db = prisma) {
  const cards = await db.simplyGoCard.findMany({ where: { userId, kind: "emv", excluded: false }, select: { accountId: true, cardId: true } });
  const viaCards = cards.flatMap((card) => (card.cardId ? [card.cardId] : []));
  const fromCards = viaCards.length ? await db.card.findMany({ where: { userId, id: { in: viaCards } }, select: { accountId: true } }) : [];
  const ids = new Set([...cards.flatMap((card) => (!card.cardId && card.accountId ? [card.accountId] : [])), ...fromCards.map((card) => card.accountId)]);
  return db.financialAccount.findMany({ where: { userId, id: { in: [...ids] } }, select: { id: true, name: true } });
}

/** Makes the rules match the answer and the links. */
export async function syncBusMrtRules(userId: string, db: Db = prisma) {
  const connection = await db.simplyGoConnection.findUnique({ where: { userId }, select: { busMrtInternal: true, enabled: true } });
  const wanted = connection?.busMrtInternal && connection.enabled ? await busMrtAccounts(userId, db) : [];
  const existing = await db.importRule.findMany({ where: { userId, reason: { startsWith: BUS_MRT_REASON_PREFIX } } });
  for (const rule of existing) if (!wanted.some((account) => account.id === rule.accountId)) await db.importRule.delete({ where: { id: rule.id } });
  for (const account of wanted) {
    if (existing.some((rule) => rule.accountId === account.id)) continue;
    await db.importRule.create({
      data: {
        userId,
        name: `SimplyGo: BUS/MRT on ${account.name} is Internal (${account.id.slice(-6)})`,
        matchType: "description_contains",
        matchValue: MATCH,
        caseSensitive: false,
        markInternal: true,
        accountId: account.id,
        sortOrder: SORT_ORDER,
        origin: "user",
        reason: `${BUS_MRT_REASON_PREFIX} SimplyGo's journeys are the entries, so the bank's BUS/MRT charge is Internal and isn't counted twice.`,
        acknowledgedAt: new Date(),
      },
    });
  }
  return wanted;
}

/** The answer to the BUS/MRT question (asked when the add-on is switched on, and changeable in Settings). */
export async function setBusMrtInternal(userId: string, internal: boolean, db: Db = prisma) {
  await db.simplyGoConnection.update({ where: { userId }, data: { busMrtPrompted: true, busMrtInternal: internal } });
  const accounts = await syncBusMrtRules(userId, db);
  return { internal, accounts, past: internal ? await pastBusMrt(userId, db) : null };
}

/**
 * The add-on's date range: from the first SimplyGo journey in the ledger
 * (twee's included), else from when the add-on was switched on, to today.
 */
async function addOnFrom(userId: string, db: Db) {
  const first = await db.transaction.findFirst({
    where: { userId, ...ANY_REVIEW, OR: [{ externalId: { startsWith: "simplygo:history:" } }, { externalId: { startsWith: "notif:sg.com.transitlink:" } }] },
    orderBy: { date: "asc" },
    select: { date: true },
  });
  if (first) return first.date;
  const connection = await db.simplyGoConnection.findUnique({ where: { userId }, select: { enabledAt: true } });
  const at = connection?.enabledAt ?? new Date();
  return new Date(`${new Date(at.getTime() - 2 * 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`);
}

async function pastCandidates(userId: string, db: Db) {
  const accounts = await busMrtAccounts(userId, db);
  if (!accounts.length) return { from: null, rows: [] as Array<{ id: string; linkage: unknown }> };
  const from = await addOnFrom(userId, db);
  const rows = await db.transaction.findMany({
    where: {
      userId,
      // Card charges waiting for review are matched to journeys too.
      ...ANY_REVIEW,
      accountId: { in: accounts.map((account) => account.id) },
      date: { gte: from },
      amountOut: { not: null },
      description: { contains: MATCH, mode: "insensitive" },
    },
    select: { id: true, linkage: true },
  });
  const open = rows.filter((row) => {
    const type = (row.linkage as { type?: string } | null)?.type;
    return type !== "internal" && type !== "reimbursement" && type !== "reimbursed";
  });
  return { from, rows: open };
}

/** What "apply to past ones" would change: how many BUS/MRT charges on linked accounts since the add-on's first journey. */
export async function pastBusMrt(userId: string, db: Db = prisma) {
  const { from, rows } = await pastCandidates(userId, db);
  return { from: from ? from.toISOString().slice(0, 10) : null, count: rows.length };
}

/** Marks those past BUS/MRT charges Internal, as the rule would have. */
export async function applyBusMrtToPast(userId: string, db: Db = prisma) {
  const { from, rows } = await pastCandidates(userId, db);
  if (!rows.length) return { from: from ? from.toISOString().slice(0, 10) : null, updated: 0 };
  const { internal } = await TransactionService.ensureReservedCategories(userId);
  await db.transaction.updateMany({
    where: { userId, id: { in: rows.map((row) => row.id) } },
    data: {
      categoryId: internal.id,
      linkage: { type: "internal", autoDetected: true, detectionReason: "SimplyGo add-on: BUS/MRT is Internal (journeys are the entries)" },
    },
  });
  return { from: from ? from.toISOString().slice(0, 10) : null, updated: rows.length };
}
