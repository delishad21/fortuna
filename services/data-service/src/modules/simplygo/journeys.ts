import { createHash } from "node:crypto";
import type { Card, HistoryLeg, HistoryTopUp } from "./protocol";

/**
 * Legs as journeys, and journeys as Fortuna entries. Pure: no database, no
 * network. Ported from twee's server/src/simplygo-journeys.ts (fortu-ef11); the
 * phone's fare alerts are gone, so every leg is a history leg.
 *
 * SimplyGo's monthly statement (file-parser's simplygo_transit_parser) has one
 * row per journey, and month-end reconcile matches the daily entries against
 * those rows, so legs are grouped the way SimplyGo charged them. The fare says
 * it: a journey's first leg always pays at least the boarding fare, and a
 * transfer only what the distance adds, which stays below it because fares
 * are capped. Time and place pick which journey a transfer continues, since
 * one SimplyGo account can pay for two riders whose legs interleave.
 */

/**
 * The lowest fare a journey starts with: $1.28 on every one of October 2026's
 * 123 journeys, with transfers at most $1.21. Revisit after a fare review (each
 * December): a first leg below it would join the journey before it, a
 * transfer at or above it would start one.
 */
export const BOARDING_FARE_CENTS = 128;
/** Singapore's rules: a transfer within 45 minutes of tapping out, at most 5 of them within 2 hours. */
export const TRANSFER_MINUTES = 45;
export const JOURNEY_MINUTES = 120;
export const MAX_LEGS = 6;
/** A leg's time is when it ended, so a transfer may end this much after its start. October 2026's longest leg took 67 minutes. */
export const LONGEST_LEG_MINUTES = 75;
const MINUTE = 60_000;
const SGT = 8 * 3_600_000;

/** A history leg ready for grouping: `time` is the minute it ended (tapped out), else the minute it began, as twee's legs were. */
export interface Leg extends HistoryLeg {
  time: number;
  /** The SimplyGo card it was read from (its CAN or token): journeys never cross cards. */
  cardRef: string;
}

const minuteOf = (ms: number) => Math.floor(ms / MINUTE) * MINUTE;

export function legOf(h: HistoryLeg, cardRef: string): Leg {
  return { ...h, time: minuteOf((h.end ?? h.start)!), cardRef };
}

export interface Journey {
  legs: Leg[];
  /** A transfer's fare with no journey before it to continue: its first leg is missing from what was read. */
  startMissing: boolean;
}

// Words in stop names that don't tell two places apart, and the abbreviations the names use.
const NOISE = new Set(["opp", "aft", "bef", "bet", "stn", "station", "int", "exit", "boarding", "alighting", "berth", "blk", "blks", "ccl", "nsew", "ns", "ew", "dtl", "tel", "nel", "ne", "cc", "dt", "te", "lrt", "mrt", "&", "and"]);
const ALIASES: Record<string, string> = { "s'goon": "serangoon", sgoon: "serangoon", "j'ctn": "junction", jctn: "junction" };

/** A stop's distinctive words: "Opp S'goon Stn Exit F" and "Serangoon CCL" share "serangoon". */
export function stopWords(stop: string): Set<string> {
  return new Set(
    stop
      .toLowerCase()
      .split(/[\s/,()]+/)
      .map((w) => ALIASES[w] ?? w)
      .filter((w) => w.length > 1 && !NOISE.has(w) && !/^\d/.test(w)),
  );
}

const meets = (a: string, b: string) => {
  const words = stopWords(b);
  return [...stopWords(a)].some((w) => words.has(w));
};

/**
 * Groups legs into journeys as SimplyGo charged them. A leg starts a journey
 * when it pays the boarding fare; a cheaper one is a transfer, and continues a
 * journey whose last leg ended before it, close enough for the transfer window
 * (TRANSFER_MINUTES plus the leg's own ride), within the journey's two hours,
 * with fewer than MAX_LEGS legs. Of those it continues the one whose last stop
 * is where it starts, else the latest; never a train that ended at another
 * station, since train to train is the same station. Identical legs at the
 * same time (two riders on one card) each continue their own journey, as a
 * journey takes one leg at a time.
 *
 * Order-independent: the result depends on the set of legs, not the order read.
 */
export function groupJourneys(legs: Leg[]): Journey[] {
  const sorted = [...legs].sort((a, b) => a.time - b.time || a.key.localeCompare(b.key));
  const journeys: Journey[] = [];
  for (const leg of sorted) {
    if (leg.fareCents >= BOARDING_FARE_CENTS) {
      journeys.push({ legs: [leg], startMissing: false });
      continue;
    }
    const open = journeys.filter((j) => {
      const first = j.legs[0];
      const last = j.legs[j.legs.length - 1];
      return (
        j.legs.length < MAX_LEGS &&
        last.time < leg.time &&
        leg.time - last.time <= (TRANSFER_MINUTES + LONGEST_LEG_MINUTES) * MINUTE &&
        leg.time - first.time <= (JOURNEY_MINUTES + LONGEST_LEG_MINUTES) * MINUTE &&
        !(last.mode === "train" && leg.mode === "train" && !meets(last.to, leg.from))
      );
    });
    const joined = open.filter((j) => meets(j.legs[j.legs.length - 1].to, leg.from));
    const pool = joined.length ? joined : open;
    // The latest last leg; of equal ones the journey that began first.
    const into = pool.reduce<Journey | null>(
      (best, j) => (!best || j.legs[j.legs.length - 1].time > best.legs[best.legs.length - 1].time ? j : best),
      null,
    );
    if (into) into.legs.push(leg);
    else journeys.push({ legs: [leg], startMissing: true });
  }
  return journeys;
}

/** Journeys per card: legs on two cards are two riders, never one journey. */
export function groupByCard(legs: Leg[]): Journey[] {
  const byCard = new Map<string, Leg[]>();
  for (const leg of legs) byCard.set(leg.cardRef, [...(byCard.get(leg.cardRef) ?? []), leg]);
  return [...byCard.values()].flatMap(groupJourneys).sort((a, b) => a.legs[0].time - b.legs[0].time || a.legs[0].key.localeCompare(b.legs[0].key));
}

/** twee's id for a journey whose first leg came from the history; Fortuna keeps it, so twee's entries are the same entries. */
export const historyIdOf = (key: string) => `simplygo:history:${key}`;
export const topUpIdOf = (key: string) => `simplygo:topup:${key}`;
/** The notification ids twee used for journeys its phone alerts told of first. */
export const TWEE_NOTIF_PREFIX = "notif:sg.com.transitlink:";

/** A journey's externalId: its first leg's, as twee named a journey of history legs. */
export const externalIdOf = (j: Journey) => historyIdOf(j.legs[0].key);

export const clock = (ms: number) => new Date(ms + SGT).toISOString().slice(11, 16);
export const dayOf = (ms: number) => new Date(ms + SGT).toISOString().slice(0, 10);
const dollars = (cents: number) => Number((cents / 100).toFixed(2));

/** Who a card is, in an entry: an EZ-Link card's CAN, a bank card's masked number, and the last 4 digits. */
export type CardFacts = { kind: "abt" | "emv"; last4: string | null; can?: string; maskedPan?: string };

export interface LegFacts {
  started: string | null;
  ended: string;
  mode: Leg["mode"];
  line: string | null;
  from: string;
  to: string;
  fare: number;
  source: "history";
  card: Card;
}

/** Where an entry is booked: the linked Fortuna card (its account follows), or the account alone. */
export type Target = { cardId: string } | { accountId: string };

/** The create_transaction fields for a journey. */
export interface JourneyEntry {
  externalId: string;
  date: string;
  time: string;
  description: string;
  amountOut: number;
  currency: "SGD";
  account?: string;
  card?: { id: string };
  metadata: {
    simplygo: {
      from: string;
      to: string;
      fare: number;
      legs: LegFacts[];
      card: CardFacts;
      startMissing?: true;
      groupedBy: "fortuna";
    };
  };
}

const targetFields = (target: Target) => ("cardId" in target ? { card: { id: target.cardId } } : { account: target.accountId });

/**
 * A journey as Fortuna's entry: no category, as Fortuna's classification and
 * the user's instructions decide whose trip it was. The description reads as
 * the statement's rows do, so reconcile and learned patterns meet the same text.
 */
export function entryOf(j: Journey, target: Target, card: CardFacts, externalId = externalIdOf(j)): JourneyEntry {
  const first = j.legs[0];
  const last = j.legs[j.legs.length - 1];
  const cents = j.legs.reduce((n, l) => n + l.fareCents, 0);
  return {
    externalId,
    date: dayOf(first.time),
    time: clock(first.time),
    description: `SimplyGo: ${first.from} - ${last.to}`,
    amountOut: dollars(cents),
    currency: "SGD",
    ...targetFields(target),
    metadata: {
      simplygo: {
        from: first.from,
        to: last.to,
        fare: dollars(cents),
        legs: j.legs.map((l) => ({
          started: l.start === null ? null : clock(l.start),
          ended: clock(l.time),
          mode: l.mode,
          line: l.line,
          from: l.from,
          to: l.to,
          fare: dollars(l.fareCents),
          source: "history" as const,
          card: l.card,
        })),
        card,
        ...(j.startMissing ? { startMissing: true as const } : {}),
        groupedBy: "fortuna" as const,
      },
    },
  };
}

/** The create_transaction fields for an EZ-Link top-up: money into the card, a transfer from wherever it was paid. */
export function topUpEntryOf(t: HistoryTopUp, target: Target, card: CardFacts, externalId = topUpIdOf(t.key)) {
  return {
    externalId,
    date: dayOf(t.at),
    time: clock(t.at),
    description: `EZ-Link top-up${card.last4 ? ` ••${card.last4}` : ""}`,
    amountIn: dollars(t.amountCents),
    currency: "SGD" as const,
    ...targetFields(target),
    metadata: { simplygoTopUp: { label: t.label, amount: dollars(t.amountCents), card, from: "history" as const } },
    decision: { transactionType: "internal" as const, reason: "An EZ-Link top-up from SimplyGo's history: money moved into the card", confidence: 0.9 },
  };
}

/** What an entry says, hashed: where it's booked is part of it, so relinking a card moves its journeys. */
export function entryHash(entry: object): string {
  return createHash("sha256").update(JSON.stringify(entry)).digest("hex").slice(0, 32);
}

/** The cents of a journey's first leg, and its minute: what twee's notif: entries are matched by. */
export const firstLegFacts = (j: Journey) => ({ time: j.legs[0].time, fareCents: j.legs[0].fareCents, card: j.legs[0].card });

/** An alert's minute and the history's own clock may differ by this much (twee's MATCH_MINUTES). */
export const MATCH_MINUTES = 3;

/**
 * Whether an entry twee wrote under a notification id is this journey: the same
 * day, its first leg ending within MATCH_MINUTES and costing the same, and the
 * same card when twee's leg names one.
 */
export function sameJourney(
  facts: ReturnType<typeof firstLegFacts>,
  entry: { date: string; time: string | null; firstLeg: { ended?: string; fare?: number; card?: Partial<Card> | null } | null },
): boolean {
  const leg = entry.firstLeg;
  if (!leg || typeof leg.fare !== "number" || Math.round(leg.fare * 100) !== facts.fareCents) return false;
  const day = dayOf(facts.time);
  if (entry.date !== day) return false;
  const hhmm = leg.ended ?? entry.time;
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return false;
  const at = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))) - SGT;
  if (Math.abs(at - facts.time) > MATCH_MINUTES * MINUTE) return false;
  const card = leg.card;
  if (card && (card.can || card.maskedPan)) {
    if (card.can && facts.card.can && card.can !== facts.card.can) return false;
    if (card.maskedPan && facts.card.maskedPan && card.maskedPan !== facts.card.maskedPan) return false;
  }
  return true;
}
