import { test } from "node:test";
import assert from "node:assert/strict";
import { entryHash, entryOf, externalIdOf, groupByCard, groupJourneys, legOf, sameJourney, firstLegFacts, stopWords, type Leg } from "./journeys";
import { JITTER, nextSlot, SLOTS, daysOf } from "./schedule";
import type { Card } from "./protocol";

// Ported from twee's server/test/simplygo-journeys.test.ts (fortu-ef11): the same rides, as history legs. Made up.
const SGT = 8 * 3_600_000;
const at = (hhmm: string, day = 25, month = 10) => Date.UTC(2026, month, day, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3))) - SGT;
const CARD: Card = { can: null, maskedPan: "5500 XXXX XXXX 4591" };
let n = 0;
/** A leg that ended at hh:mm: "Bus 145 A - B" or "A - B" (a train), as twee's fare alerts read. */
const leg = (amount: string, route: string, time: string, o: { card?: string; day?: number } = {}): Leg => {
  const bus = /^Bus (\S+) (.+)$/.exec(route);
  const [from, to] = (bus ? bus[2] : route).split(" - ");
  const end = at(time, o.day);
  return legOf(
    { key: `k${String(++n).padStart(4, "0")}`, start: end - 8 * 60_000, end, mode: bus ? "bus" : "train", line: bus ? bus[1] : null, from, to, fareCents: Math.round(Number(amount) * 100), card: CARD },
    o.card ?? "lta-tok-1",
  );
};
const routes = (legs: Leg[]) => groupJourneys(legs).map((j) => j.legs.map((l) => `${l.from}>${l.to}`).join(" "));

test("transfers join the journey: train, bus, and the evening's three legs", () => {
  const day = [
    leg("1.98", "Lakeside - Redhill", "08:42"),
    leg("0.09", "Bus 145 Redhill Stn - Blk 1", "08:57"),
    leg("1.28", "Bus 145 Opp Blk 1 - Opp Redhill Stn", "17:44"),
    leg("0.66", "Redhill - Jurong East", "18:10"),
    leg("0.21", "Bus 98 Jurong East Int Berth 3 & 4 - Blk 457", "18:44"),
  ];
  const journeys = groupJourneys(day);
  assert.deepEqual(journeys.map((j) => j.legs.reduce((s, l) => s + l.fareCents, 0)), [207, 215]);
  const entry = entryOf(journeys[1], { cardId: "card-1" }, { kind: "emv", last4: "4591", maskedPan: CARD.maskedPan! });
  assert.equal(entry.description, "SimplyGo: Opp Blk 1 - Blk 457");
  assert.equal(entry.amountOut, 2.15);
  assert.deepEqual([entry.date, entry.time], ["2026-11-25", "17:44"]);
  assert.equal(entry.externalId, `simplygo:history:${day[2].key}`);
  assert.deepEqual(entry.card, { id: "card-1" });
  assert.deepEqual(
    entry.metadata.simplygo.legs.map((l) => [l.started, l.ended, l.mode, l.line, l.fare]),
    [["17:36", "17:44", "bus", "145", 1.28], ["18:02", "18:10", "train", null, 0.66], ["18:36", "18:44", "bus", "98", 0.21]],
  );
  assert.equal(entry.metadata.simplygo.groupedBy, "fortuna");
  assert.equal("suggestedCategory" in entry, false);
  assert.equal("account" in entry, false);
  // Where it's booked is part of what's written: relinking a card writes its journeys again.
  assert.notEqual(entryHash(entry), entryHash(entryOf(journeys[1], { accountId: "acc-1" }, { kind: "emv", last4: "4591" })));
});

test("a leg that pays the boarding fare starts a journey, however soon", () => {
  assert.equal(routes([leg("1.28", "Bus 9 Blk 233 - Bedok Mkt Pl", "13:18"), leg("1.38", "Bus 10 Opp Bedok Mkt Pl - Tampines Int", "13:40")]).length, 2);
});

test("the window's edge: 2 hours after the last leg ended, not a minute more", () => {
  const first = leg("1.28", "Bus 98 Blk 457 - Lakeside Stn", "08:00");
  assert.equal(groupJourneys([first, leg("0.79", "Lakeside - Redhill", "10:00")]).length, 1);
  const split = groupJourneys([first, leg("0.79", "Lakeside - Redhill", "10:01")]);
  assert.equal(split.length, 2);
  assert.equal(split[1].startMissing, true);
  assert.equal(entryOf(split[1], { accountId: "a" }, { kind: "emv", last4: null }).metadata.simplygo.startMissing, true);
});

test("the journey's span: no transfer more than 3 hours 15 after its first leg ended, and at most 6 legs", () => {
  const legs = [leg("1.28", "Bus 1 A - B", "08:00"), leg("0.10", "Bus 2 B - C", "09:00"), leg("0.10", "Bus 3 C - D", "10:00"), leg("0.10", "Bus 4 D - E", "11:16")];
  assert.deepEqual(groupJourneys(legs).map((j) => j.legs.length), [3, 1]);
  const six = ["08:00", "08:10", "08:20", "08:30", "08:40", "08:50", "09:00"].map((t, i) => leg(i ? "0.05" : "1.28", `Bus ${i} S${i} - S${i + 1}`, t));
  assert.deepEqual(groupJourneys(six).map((j) => j.legs.length), [6, 1]);
});

test("two riders on one card: identical legs at the same time stay two journeys, each with its own transfer", () => {
  const legs = [
    leg("1.98", "Lakeside - Redhill", "08:42"),
    leg("1.98", "Lakeside - Redhill", "08:42"),
    leg("0.09", "Bus 145 Redhill Stn - Blk 1", "08:57"),
    leg("0.09", "Bus 145 Redhill Stn - Blk 1", "08:57"),
  ];
  const journeys = groupJourneys(legs);
  assert.deepEqual(journeys.map((j) => j.legs.map((l) => l.fareCents)), [[198, 9], [198, 9]]);
  assert.notEqual(externalIdOf(journeys[0]), externalIdOf(journeys[1]));
  assert.deepEqual(groupJourneys([...legs].reverse()).map((j) => j.legs.length), [2, 2]);
});

test("two riders apart: a transfer continues the journey that ended where it starts", () => {
  // As on 27 Oct 2026's statement: one rider from Ang Mo Kio to Simei, the other from Blk 1 to Blk 441.
  const legs = [
    leg("1.28", "Bus 58 Aft Ang Mo Kio Ave 10 - S'goon Stn Exit F", "17:24"),
    leg("1.28", "Bus 145 Opp Blk 1 - Opp Redhill Stn", "17:54"),
    leg("0.83", "Serangoon CCL - Simei", "17:54"),
    leg("0.79", "Redhill - Lakeside", "18:20"),
    leg("0.04", "Bus 98 Opp Lakeside Stn - Blk 441", "18:32"),
  ];
  assert.deepEqual(routes(legs), [
    "Aft Ang Mo Kio Ave 10>S'goon Stn Exit F Serangoon CCL>Simei",
    "Opp Blk 1>Opp Redhill Stn Redhill>Lakeside Opp Lakeside Stn>Blk 441",
  ]);
});

test("two cards are two riders: a transfer never continues another card's journey", () => {
  const legs = [leg("1.28", "Bus 58 A - Redhill Stn", "17:24", { card: "ezlink-1" }), leg("0.49", "Redhill - Outram Park", "17:40", { card: "lta-tok-1" })];
  const journeys = groupByCard(legs);
  assert.deepEqual(journeys.map((j) => [j.legs.length, j.startMissing]), [[1, false], [1, true]]);
});

test("train to train is the same station: a train elsewhere isn't continued", () => {
  const legs = [
    leg("1.28", "Bus 98 Blk 457 - Lakeside Stn", "16:56"),
    leg("1.28", "Bus 156 Opp Golden Hill Est - Opp Blk 217", "17:30"),
    leg("0.92", "Lakeside - Orchard TEL", "17:40"),
    leg("0.47", "Bishan NSEW - Orchard NSEW", "17:45"),
  ];
  assert.deepEqual(routes(legs), ["Blk 457>Lakeside Stn Lakeside>Orchard TEL", "Opp Golden Hill Est>Opp Blk 217 Bishan NSEW>Orchard NSEW"]);
});

test("stop names meet through their distinctive words", () => {
  const meet = (a: string, b: string) => [...stopWords(a)].some((w) => stopWords(b).has(w));
  assert.ok(meet("Opp S'goon Stn Exit F", "Serangoon CCL"));
  assert.ok(meet("Redhill", "Redhill Stn"));
  assert.ok(meet("Queenstown Stn Exit A/D", "Queenstown"));
  assert.ok(!meet("Blk 233", "Blk 457"));
  assert.ok(!meet("Orchard TEL", "Bishan NSEW"));
});

test("twee's notification entries are the same journey by first leg's minute (±3), fare and card", () => {
  const journey = groupJourneys([leg("1.28", "Bus 145 Opp Blk 1 - Opp Redhill Stn", "17:44"), leg("0.66", "Redhill - Jurong East", "18:10")])[0];
  const facts = firstLegFacts(journey);
  const twee = (ended: string, fare = 1.28, card: Partial<Card> | null = null) => ({ date: "2026-11-25", time: ended, firstLeg: { ended, fare, card } });
  assert.ok(sameJourney(facts, twee("17:44")));
  assert.ok(sameJourney(facts, twee("17:46")));
  assert.ok(!sameJourney(facts, twee("17:48")));
  assert.ok(!sameJourney(facts, twee("17:44", 1.38)));
  assert.ok(!sameJourney(facts, { ...twee("17:44"), date: "2026-11-24" }));
  assert.ok(sameJourney(facts, twee("17:44", 1.28, CARD)));
  assert.ok(!sameJourney(facts, twee("17:44", 1.28, { can: null, maskedPan: "4111 XXXX XXXX 1111" })));
});

test("the schedule: every 1–2 hours from 06:00 to 23:59, the 06:15 pass reading yesterday too, each jittered", () => {
  const day = (hhmm: string, d = 15) => at(hhmm, d, 11);
  const minutes = (ms: number) => {
    const t = new Date(ms + SGT);
    return t.getUTCHours() * 60 + t.getUTCMinutes();
  };
  // Never before 06:00 or after 23:59.
  for (const random of [() => 0, () => 0.5, () => 0.999]) {
    let t = day("00:00");
    for (let i = 0; i < 30; i++) {
      t = nextSlot(t, random);
      assert.ok(minutes(t) >= 6 * 60 && minutes(t) <= 23 * 60 + 59, `slot at ${minutes(t)}`);
    }
  }
  const gaps = SLOTS.slice(1).map((slot, i) => slot - SLOTS[i]);
  assert.ok(gaps.every((gap) => gap >= 60 && gap <= 120), `gaps ${gaps}`);
  // Jitter: the first slot after midnight is 06:15 ± 15.
  assert.equal(nextSlot(day("00:00"), () => 0), day("06:15") - JITTER * 60_000);
  assert.equal(nextSlot(day("00:00"), () => 0.5), day("06:15"));
  // After the last slot, the next morning.
  assert.equal(minutes(nextSlot(day("23:58"), () => 0.5)), 6 * 60 + 15);
  // The morning pass reads yesterday and today.
  assert.deepEqual(daysOf(day("06:15")).days, ["2026-12-14", "2026-12-15"]);
  assert.deepEqual(daysOf(day("06:15")).from, "20261214");
});
