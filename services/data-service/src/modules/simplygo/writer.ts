import { Prisma, type PrismaClient, type SimplyGoCard, type SimplyGoLeg } from "@prisma/client";
import prisma from "../../lib/prisma";
import { AssistantEntries, type EntryActor } from "../transactions/assistant-entries.service";
import { CreateEntrySchema } from "../transactions/assistant-entries";
import { ownership } from "../transactions/resend-guard";
import {
  dayOf,
  entryHash,
  entryOf,
  firstLegFacts,
  groupByCard,
  historyIdOf,
  legOf,
  sameJourney,
  topUpEntryOf,
  topUpIdOf,
  TWEE_NOTIF_PREFIX,
  type CardFacts,
  type Journey,
  type Leg,
  type Target,
} from "./journeys";
import { last4Of, type Card, type HistoryTopUp } from "./protocol";
import { DAY, KEEP_DAYS } from "./schedule";

/**
 * Journeys into the ledger. Every run groups the legs kept (60 days) afresh,
 * per card, and writes one entry per journey through the same path assistant
 * entries take (AssistantEntries.upsert: classification, the review queue,
 * questions; a reviewed or hand-edited entry isn't overwritten, fortu-2711).
 * What was written is remembered per journey (simplygo_entries: its first
 * leg's key, the externalId and a hash), so an entry is written again only
 * when it would change.
 *
 * The externalId is twee's: simplygo:history:<first leg's key>, so the
 * journeys twee wrote from the same history are the same entries. A journey
 * twee wrote under a phone notification's id (notif:sg.com.transitlink:…) is
 * found by its card, its first leg's time and fare (sameJourney), and keeps
 * that id. A card that isn't linked yet waits; its legs are kept, so linking
 * it later writes them.
 */

export const SIMPLYGO_ACTOR: EntryActor = { actorType: "simplygo" };

export type WriteCounts = {
  journeys: number;
  written: number;
  unchanged: number;
  adopted: number;
  kept: number;
  asked: number;
  removed: number;
  waiting: number;
  refused: number;
  topUps: number;
};

type Db = PrismaClient;

const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {};

export function cardFacts(card: Pick<SimplyGoCard, "kind" | "maskedPan" | "ref" | "last4">): CardFacts {
  const kind = card.kind === "abt" ? "abt" : "emv";
  return {
    kind,
    last4: card.last4 ?? last4Of({ kind, maskedPan: card.maskedPan, can: kind === "abt" ? card.ref : null, ref: card.ref }),
    ...(kind === "abt" ? { can: card.ref } : {}),
    ...(card.maskedPan ? { maskedPan: card.maskedPan } : {}),
  };
}

export const targetOf = (card: Pick<SimplyGoCard, "cardId" | "accountId" | "excluded">): Target | null =>
  card.excluded ? null : card.cardId ? { cardId: card.cardId } : card.accountId ? { accountId: card.accountId } : null;

export function legFromRow(row: SimplyGoLeg): Leg {
  return legOf(
    {
      key: row.key,
      start: row.start ? row.start.getTime() : null,
      end: row.end ? row.end.getTime() : null,
      mode: row.mode === "bus" ? "bus" : "train",
      line: row.line,
      from: row.fromStop,
      to: row.toStop,
      fareCents: row.fareCents,
      card: record(row.card) as Card,
    },
    row.cardRef,
  );
}

export function topUpFromRow(row: SimplyGoLeg): HistoryTopUp {
  return { key: row.key, at: (row.end ?? row.start ?? row.createdAt).getTime(), amountCents: row.fareCents, label: row.fromStop, card: record(row.card) as Card };
}

/** The account an entry to `target` lands on. */
async function accountOfTarget(db: Db, userId: string, target: Target) {
  if ("accountId" in target) return target.accountId;
  const card = await db.card.findFirst({ where: { id: target.cardId, userId }, select: { accountId: true } });
  return card?.accountId ?? null;
}

const money = (value: Prisma.Decimal | null) => (value == null ? null : Number(value));
const dateText = (value: Date) => value.toISOString().slice(0, 10);

/**
 * The id to write a journey under, the first time it's seen: twee's history id
 * when twee wrote it, else twee's notification id for the same journey, else
 * the history id. `taken` keeps one entry from being claimed by two journeys.
 */
async function idFor(db: Db, userId: string, j: Journey, taken: Set<string>) {
  const own = historyIdOf(j.legs[0].key);
  const existing = await db.transaction.findFirst({ where: { userId, externalId: own }, select: { id: true } });
  if (existing) return { externalId: own, adopted: true };
  const facts = firstLegFacts(j);
  const day = dayOf(facts.time);
  const candidates = await db.transaction.findMany({
    where: { userId, externalId: { startsWith: TWEE_NOTIF_PREFIX }, date: new Date(`${day}T00:00:00.000Z`) },
    select: { externalId: true, metadata: true, date: true },
    orderBy: { createdAt: "asc" },
  });
  for (const row of candidates) {
    if (!row.externalId || taken.has(row.externalId)) continue;
    const metadata = record(row.metadata);
    const simplygo = record(record(metadata.assistant).simplygo);
    const legs = Array.isArray(simplygo.legs) ? simplygo.legs : [];
    const firstLeg = legs.length ? record(legs[0]) : null;
    if (sameJourney(facts, { date: dateText(row.date), time: typeof metadata.time === "string" ? metadata.time : null, firstLeg })) {
      return { externalId: row.externalId, adopted: true };
    }
  }
  return { externalId: own, adopted: false };
}

/**
 * An entry already in Fortuna (twee's) that says what the journey says: the
 * same date, amount, description and account. It's taken as it is, so a
 * decision made on it since isn't redone.
 */
async function alreadySays(db: Db, userId: string, externalId: string, entry: ReturnType<typeof entryOf>, accountId: string | null) {
  const row = await db.transaction.findFirst({
    where: { userId, externalId },
    select: { id: true, date: true, amountOut: true, description: true, accountId: true, metadata: true },
  });
  if (!row) return null;
  const legs = record(record(record(row.metadata).assistant).simplygo).legs;
  const same =
    dateText(row.date) === entry.date &&
    money(row.amountOut) === entry.amountOut &&
    row.description === entry.description &&
    row.accountId === accountId &&
    Array.isArray(legs) &&
    legs.length === entry.metadata.simplygo.legs.length;
  return same ? row.id : null;
}

type Written = { status: string; transactionId: string | null; kept?: boolean; asked?: boolean; refused?: string };

async function upsert(userId: string, input: unknown): Promise<Written> {
  try {
    const result = await AssistantEntries.upsert(userId, CreateEntrySchema.parse(input), SIMPLYGO_ACTOR);
    const kept = result.status === "unchanged";
    return {
      status: result.status,
      transactionId: result.transaction?.id ?? null,
      ...(kept ? { kept: true } : {}),
      ...(kept && "conflict" in result && result.conflict ? { asked: true } : {}),
    };
  } catch (error) {
    return { status: "refused", transactionId: null, refused: (error instanceof Error ? error.message : "refused").slice(0, 300) };
  }
}

async function remember(db: Db, userId: string, firstLegKey: string, data: { externalId: string; transactionId: string | null; kind: string; hash: string; day: string; status: string }) {
  await db.simplyGoEntry.upsert({
    where: { userId_firstLegKey: { userId, firstLegKey } },
    create: { userId, firstLegKey, ...data },
    update: data,
  });
}

/** Writes what changed. Never throws for one journey: a refusal is kept and the rest go on. */
export async function writeJourneys(userId: string, now: Date, db: Db = prisma): Promise<WriteCounts> {
  const counts: WriteCounts = { journeys: 0, written: 0, unchanged: 0, adopted: 0, kept: 0, asked: 0, removed: 0, waiting: 0, refused: 0, topUps: 0 };
  const cutoff = dayOf(now.getTime() - KEEP_DAYS * DAY);
  const [cards, rows, sent] = await Promise.all([
    db.simplyGoCard.findMany({ where: { userId } }),
    db.simplyGoLeg.findMany({ where: { userId, day: { gte: cutoff } } }),
    db.simplyGoEntry.findMany({ where: { userId } }),
  ]);
  const cardOf = new Map(cards.map((card) => [card.ref, card]));
  const sentOf = new Map(sent.map((row) => [row.firstLegKey, row]));
  const taken = new Set(sent.map((row) => row.externalId));
  const journeys = groupByCard(rows.filter((row) => row.kind === "leg").map(legFromRow));
  counts.journeys = journeys.length;

  for (const j of journeys) {
    const first = j.legs[0];
    const card = cardOf.get(first.cardRef);
    const target = card ? targetOf(card) : null;
    if (!card || !target) {
      if (!card?.excluded) counts.waiting++;
      continue;
    }
    if (!j.legs.some((leg) => leg.fareCents > 0)) continue;
    const prior = sentOf.get(first.key);
    const chosen = prior ? { externalId: prior.externalId, adopted: false } : await idFor(db, userId, j, taken);
    taken.add(chosen.externalId);
    const entry = entryOf(j, target, cardFacts(card), chosen.externalId);
    const hash = entryHash(entry);
    if (prior?.hash === hash) {
      counts.unchanged++;
      continue;
    }
    const remembered = { externalId: chosen.externalId, kind: "journey", hash, day: entry.date };
    if (chosen.adopted) {
      const accountId = await accountOfTarget(db, userId, target);
      const same = await alreadySays(db, userId, chosen.externalId, entry, accountId);
      if (same) {
        await remember(db, userId, first.key, { ...remembered, transactionId: same, status: "adopted" });
        counts.adopted++;
        continue;
      }
    }
    const written = await upsert(userId, entry);
    if (written.refused) {
      counts.refused++;
      await remember(db, userId, first.key, { ...remembered, transactionId: null, status: "refused" });
      continue;
    }
    await remember(db, userId, first.key, { ...remembered, transactionId: written.transactionId, status: written.status });
    if (chosen.adopted) counts.adopted++;
    counts.written++;
    if (written.kept) counts.kept++;
    if (written.asked) counts.asked++;
  }

  counts.removed = await removeMerged(db, userId, journeys, rows, sent);
  counts.topUps = await writeTopUps(db, userId, rows, cardOf, sentOf, now);
  // Past the 60 days (and a margin), what was written is forgotten.
  await db.simplyGoEntry.deleteMany({ where: { userId, day: { lt: dayOf(now.getTime() - (KEEP_DAYS + 10) * DAY) } } });
  return counts;
}

/**
 * A journey that is now part of an earlier one (its first leg was read late,
 * or relinking moved it): its entry goes, unless the user owns it (then it's
 * left and forgotten here; reconcile shows it).
 */
async function removeMerged(db: Db, userId: string, journeys: Journey[], rows: SimplyGoLeg[], sent: Array<{ firstLegKey: string; externalId: string; kind: string; transactionId: string | null }>) {
  const firsts = new Set(journeys.map((j) => j.legs[0].key));
  const present = new Set(rows.filter((row) => row.kind === "leg").map((row) => row.key));
  let removed = 0;
  for (const row of sent) {
    if (row.kind !== "journey" || firsts.has(row.firstLegKey) || !present.has(row.firstLegKey)) continue;
    const entry = await db.transaction.findFirst({
      where: { userId, externalId: row.externalId },
      select: { id: true, entrySource: true, reviewStatus: true, metadata: true },
    });
    if (entry && entry.entrySource === "assistant" && !ownership(entry)) {
      await AssistantEntries.remove(userId, { externalId: row.externalId }, SIMPLYGO_ACTOR).catch(() => undefined);
      removed++;
    }
    await db.simplyGoEntry.deleteMany({ where: { userId, firstLegKey: row.firstLegKey } });
  }
  return removed;
}

/**
 * EZ-Link top-ups the history lists, into the card's wallet account. One
 * already made from the bank's charge (simplygo:topup:bank:…) for the same
 * amount within 2 days is the same top-up, and keeps its id.
 */
async function writeTopUps(
  db: Db,
  userId: string,
  rows: SimplyGoLeg[],
  cardOf: Map<string, SimplyGoCard>,
  sentOf: Map<string, { hash: string; externalId: string }>,
  now: Date,
) {
  let written = 0;
  for (const row of rows.filter((item) => item.kind === "topup")) {
    const card = cardOf.get(row.cardRef);
    const target = card && card.kind === "abt" ? targetOf(card) : null;
    if (!card || !target) continue;
    const topUp = topUpFromRow(row);
    const prior = sentOf.get(topUp.key);
    let externalId = prior?.externalId ?? topUpIdOf(topUp.key);
    if (!prior) {
      const accountId = await accountOfTarget(db, userId, target);
      const fromBank = accountId
        ? await db.transaction.findFirst({
            where: {
              userId,
              accountId,
              externalId: { startsWith: "simplygo:topup:bank:" },
              amountIn: topUp.amountCents / 100,
              date: { gte: new Date(topUp.at - 2 * DAY), lte: new Date(topUp.at + 2 * DAY) },
            },
            select: { externalId: true },
          })
        : null;
      if (fromBank?.externalId) externalId = fromBank.externalId;
    }
    const entry = topUpEntryOf(topUp, target, cardFacts(card), externalId);
    const hash = entryHash(entry);
    if (prior?.hash === hash) continue;
    const result = await upsert(userId, entry);
    await remember(db, userId, topUp.key, {
      externalId,
      transactionId: result.transactionId,
      kind: "topup",
      hash,
      day: entry.date,
      status: result.refused ? "refused" : result.status,
    });
    if (!result.refused) written++;
  }
  written += await topUpsFromBank(db, userId, cardOf, now);
  return written;
}

/**
 * A bank or PayLah charge structural detection took for an EZ-Link top-up,
 * with no top-up in the wallet to pair with: the wallet's side is written
 * from it (when exactly one EZ-Link card is linked to a wallet), so the
 * journeys paid from the card have their money in.
 */
async function topUpsFromBank(db: Db, userId: string, cardOf: Map<string, SimplyGoCard>, now: Date) {
  const wallets = [...cardOf.values()].filter((card) => card.kind === "abt" && targetOf(card));
  if (wallets.length !== 1) return 0;
  const card = wallets[0];
  const target = targetOf(card)!;
  const walletId = await accountOfTarget(db, userId, target);
  if (!walletId) return 0;
  const charges = await db.transaction.findMany({
    where: {
      userId,
      accountId: { not: walletId },
      amountOut: { not: null },
      date: { gte: new Date(now.getTime() - KEEP_DAYS * DAY) },
      metadata: { path: ["classification", "structural", "kind"], equals: "ezlink_topup" },
    },
    select: { id: true, date: true, amountOut: true, metadata: true },
  });
  let written = 0;
  for (const charge of charges) {
    const structural = record(record(record(charge.metadata).classification).structural);
    if (structural.counterpartId) continue;
    const externalId = `simplygo:topup:bank:${charge.id}`;
    const amount = money(charge.amountOut)!;
    const already = await db.transaction.findFirst({
      where: {
        userId,
        OR: [
          { externalId },
          { accountId: walletId, amountIn: amount, date: { gte: new Date(charge.date.getTime() - 2 * DAY), lte: new Date(charge.date.getTime() + 2 * DAY) } },
        ],
      },
      select: { id: true },
    });
    if (already) continue;
    const facts = cardFacts(card);
    const result = await upsert(userId, {
      externalId,
      date: dateText(charge.date),
      description: `EZ-Link top-up${facts.last4 ? ` ••${facts.last4}` : ""}`,
      amountIn: amount,
      currency: "SGD",
      ...("cardId" in target ? { card: { id: target.cardId } } : { account: target.accountId }),
      metadata: { simplygoTopUp: { amount, card: facts, from: "bank", chargeId: charge.id } },
      decision: { transactionType: "internal", reason: "An EZ-Link top-up paid by a bank or PayLah charge: money moved into the card", confidence: 0.9 },
    });
    if (!result.refused) written++;
  }
  return written;
}
