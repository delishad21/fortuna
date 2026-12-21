import { Prisma, type PrismaClient } from "@prisma/client";
import prisma from "../../lib/prisma";

/**
 * SimplyGo journeys labelled MRT/Bus. Every journey is named after its stops
 * ("SimplyGo: Simei - Blk 560A"), so the default BUS/MRT rule (the bank's
 * daily lump) never matches one. While the add-on is on it keeps one import
 * rule: description contains "SimplyGo:" (case-sensitive; EZ-Link top-ups are
 * "EZ-Link top-up ••1234"), label MRT/Bus, category Transportation. It's an
 * ordinary rule, so the Rules page shows it and it can be edited or switched
 * off there; journeys come in through AssistantEntries.upsert, which applies
 * the rules, and a rule never overwrites a label or category already set.
 * It yields to the user's instructions: when a scoped one covers a journey,
 * its label and category are only a fallback and the journey stays flagged
 * instruction_pending (entry-decision.ts) until the instruction pass after the
 * sync (instruction-pass.ts), the assistant or the user decides whose ride it
 * was.
 *
 * The connection remembers the rule it made (journeyRuleId): it's made once
 * and never rewritten, so an edit stays, and one the user deleted isn't made
 * again while the add-on stays on. Switching the add-on off deletes it.
 * Journeys from before the rule were labelled once by the
 * 20261220000200_simplygo_journey_rule migration.
 */

export const JOURNEY_RULE = {
  name: "SimplyGo journeys are MRT/Bus",
  matchValue: "SimplyGo:",
  label: "MRT/Bus",
  category: "Transportation",
  /** After the BUS/MRT Internal rules (5), before the default "BUS/MRT transactions are Transportation" rule (50). */
  sortOrder: 6,
} as const;

type Db = PrismaClient;

/** Makes the rule follow the add-on switch. Returns the rule's id while it's there. */
export async function syncJourneyRule(userId: string, db: Db = prisma) {
  const connection = await db.simplyGoConnection.findUnique({ where: { userId }, select: { enabled: true, journeyRuleId: true } });
  if (!connection) return null;
  if (!connection.enabled) {
    if (connection.journeyRuleId) {
      await db.importRule.deleteMany({ where: { userId, id: connection.journeyRuleId } });
      await db.simplyGoConnection.update({ where: { userId }, data: { journeyRuleId: null } });
    }
    return null;
  }
  // Made before: left as the user has it (edited, switched off or deleted).
  if (connection.journeyRuleId) return connection.journeyRuleId;
  // A rule the user named the same way is theirs; the add-on doesn't add a second one.
  const taken = await db.importRule.findFirst({ where: { userId, name: JOURNEY_RULE.name }, select: { id: true } });
  if (taken) return null;
  // Not "SimplyGo add-on:…" in the reason: syncBusMrtRules owns those (by account).
  const rule = await db.importRule.create({
    data: {
      userId,
      name: JOURNEY_RULE.name,
      matchType: "description_contains",
      matchValue: JOURNEY_RULE.matchValue,
      caseSensitive: true,
      setLabel: JOURNEY_RULE.label,
      setCategoryName: JOURNEY_RULE.category,
      sortOrder: JOURNEY_RULE.sortOrder,
      origin: "user",
      reason: "SimplyGo journeys: each journey is its own entry, labelled MRT/Bus as Transportation. A classification instruction covering a journey decides whose ride it was; a label already set is kept.",
      acknowledgedAt: new Date(),
    },
    select: { id: true },
  }).catch((error) => {
    // Made at the same moment by another sync (the switch and a run).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  });
  if (!rule) return null;
  await db.simplyGoConnection.update({ where: { userId }, data: { journeyRuleId: rule.id } });
  return rule.id;
}
