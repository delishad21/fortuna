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

/** An alert's minute and the history's own clock may differ by this much (twee's MATCH_MINUTES). */
export const MATCH_MINUTES = 3;

/** A leg as an entry's metadata.assistant.simplygo.legs gives it: twee's (from alerts, perhaps without mode or card) or Fortuna's. */
export interface EntryLeg {
  ended?: unknown;
  fare?: unknown;
  mode?: unknown;
  line?: unknown;
  from?: unknown;
  to?: unknown;
  card?: unknown;
}

/** An entry already in Fortuna with SimplyGo legs: its day (Singapore) and legs. */
export interface EntryLegs {
  externalId: string;
  date: string;
  legs: EntryLeg[];
}

const text = (value: unknown) => (typeof value === "string" ? value : null);
const squash = (stop: string) => stop.toLowerCase().replace(/\s+/g, " ").trim();

/** Two names of one stop: "Redhill" and "Redhill Stn" share a word; "Blk 1" has none, so it's the same name. */
export function sameStop(a: string, b: string): boolean {
  return squash(a) === squash(b) || meets(a, b);
}

/** One bus service: the history names "145A" where the fare alert said "145". */
export function sameLine(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  const base = (line: string) => line.toLowerCase().replace(/[a-z]+$/, "");
  return base(a) === base(b);
}

/** The cards differ only when both name the same kind of number and it differs. */
function otherCard(a: Partial<Card> | null | undefined, b: Partial<Card> | null | undefined) {
  if (!a || !b) return false;
  return Boolean((a.can && b.can && a.can !== b.can) || (a.maskedPan && b.maskedPan && a.maskedPan.replace(/\D/g, "") !== b.maskedPan.replace(/\D/g, "")));
}

const sgtMinute = (date: string, hhmm: string) =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5))) - SGT;

/**
 * How far a history leg is from an entry's leg, in minutes, or null when they
 * can't be the same ride: the same fare, mode and card (when the entry names
 * them), a bus service of the same number, ending within MATCH_MINUTES of each
 * other (the entry's day, or the next for a leg ending past midnight), at a stop of
 * the same name at one end at least. Both ends meeting ranks first.
 */
export function legDistance(leg: Leg, date: string, e: EntryLeg): number | null {
  if (typeof e.fare !== "number" || Math.round(e.fare * 100) !== leg.fareCents) return null;
  if (text(e.mode) && e.mode !== leg.mode) return null;
  if (!sameLine(text(e.line), leg.line)) return null;
  if (otherCard(e.card as Partial<Card> | null, leg.card)) return null;
  const ended = text(e.ended);
  if (!ended || !/^\d{2}:\d{2}$/.test(ended) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const at = sgtMinute(date, ended);
  // A transfer past midnight is still on the day its journey began.
  const next = ended < "04:00" ? Math.abs(at + 86_400_000 - leg.time) : Infinity;
  const minutes = Math.min(Math.abs(at - leg.time), next) / MINUTE;
  if (minutes > MATCH_MINUTES) return null;
  const from = text(e.from);
  const to = text(e.to);
  if (!from && !to) return minutes + 1;
  const ends = (from && sameStop(from, leg.from) ? 1 : 0) + (to && sameStop(to, leg.to) ? 1 : 0);
  return ends ? minutes + (2 - ends) * 0.5 : null;
}

/** Where a journey's legs already are: the entries holding them, each with which of the journey's legs and how many legs it has. */
export interface Found {
  entries: Array<{ externalId: string; legs: number[]; of: number }>;
}

/**
 * Each journey's legs that entries already hold, paired one to one, nearest
 * first: two riders' identical legs pair with two entries' legs, and a leg in
 * one entry is never also counted in another. Pure and order-independent.
 */
export function findInEntries(journeys: Journey[], entries: EntryLegs[]): Map<Journey, Found> {
  const legs = journeys.flatMap((j, ji) => j.legs.map((leg, li) => ({ j: ji, l: li, leg })));
  const slots = entries.flatMap((entry, ei) => entry.legs.map((leg, li) => ({ e: ei, l: li, leg })));
  const pairs: Array<{ a: number; b: number; d: number }> = [];
  legs.forEach((x, a) =>
    slots.forEach((y, b) => {
      const d = legDistance(x.leg, entries[y.e].date, y.leg);
      if (d !== null) pairs.push({ a, b, d });
    }),
  );
  pairs.sort((x, y) => x.d - y.d || legs[x.a].leg.time - legs[y.a].leg.time || legs[x.a].leg.key.localeCompare(legs[y.a].leg.key) || entries[slots[x.b].e].externalId.localeCompare(entries[slots[y.b].e].externalId) || slots[x.b].l - slots[y.b].l);
  const takenA = new Set<number>();
  const takenB = new Set<number>();
  const out = new Map<Journey, Found>(journeys.map((j) => [j, { entries: [] }]));
  for (const p of pairs) {
    if (takenA.has(p.a) || takenB.has(p.b)) continue;
    takenA.add(p.a);
    takenB.add(p.b);
    const { j, l } = legs[p.a];
    const entry = entries[slots[p.b].e];
    const found = out.get(journeys[j])!;
    const into = found.entries.find((item) => item.externalId === entry.externalId);
    if (into) into.legs.push(l);
    else found.entries.push({ externalId: entry.externalId, legs: [l], of: entry.legs.length });
  }
  for (const found of out.values()) for (const item of found.entries) item.legs.sort((a, b) => a - b);
  return out;
}

/**
 * What to do with a journey whose legs entries already hold: write it under
 * that entry's id when one entry holds them all or some and nothing else
 * (the journey is that entry, perhaps with legs it missed); leave it alone
 * when its legs are in more than one entry, or the entry has legs this
 * journey hasn't (the entry knows more: a leg the history didn't return).
 * Never a new entry for a leg an entry already has.
 */
export function placeOf(found: Found | undefined): { externalId: string } | { skip: string } | null {
  if (!found || !found.entries.length) return null;
  if (found.entries.length > 1) return { skip: `its legs are already in ${found.entries.map((item) => item.externalId).join(", ")}` };
  const [entry] = found.entries;
  if (entry.legs.length < entry.of) return { skip: `${entry.externalId} already has its legs and more` };
  return { externalId: entry.externalId };
}
