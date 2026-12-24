import type { PrismaClient } from "@prisma/client";
import { ALL_ROWS, MOVEMENT_ROWS } from "../../lib/ledger-scope";
import prisma from "../../lib/prisma";
import { InstructionService } from "../instructions/instructions.service";
import { AssistantEntries, type EntryActor } from "../transactions/assistant-entries.service";
import { UpdateEntrySchema } from "../transactions/assistant-entries";
import { ownership, userEditedFields } from "../transactions/resend-guard";
import { setReimbursable, usedOwedBy } from "../reimbursements/reimbursables.service";
import { historyIdOf, TWEE_NOTIF_PREFIX } from "./journeys";
import { MAX_PASS_ENTRIES, parseDecisions, type PassEntry, type PassRequest } from "./instruction-pass.core";

/**
 * The user's classification instructions, applied to SimplyGo journeys right
 * after a sync. Journeys are written in code with no decision; when an
 * enabled scoped instruction covers one (its account, card, entry source or
 * merchant pattern, the matching entry-decision.ts uses), the sync asks the
 * user's chat connection once, at the model and effort chosen in Settings ›
 * Rules & AI, to decide the new journeys by it. That day's other journeys go
 * with them, so a duplicate pair (two riders on one card) is seen together.
 *
 * Each decision goes through update_transaction's path (AssistantEntries.update
 * with decision.instructionIds), so it's recorded as decided by the
 * instruction and the entry stays in To review (assistant_category) for the
 * user to confirm; set_reimbursable follows when the instruction says the
 * journey is paid back. When the instruction puts a person's name in the note
 * and says nothing of who owes it, a note that is exactly a name already used
 * in Owed by sets that too. An entry the user owns or has reviewed is never
 * touched. A failed call (no connection, the model not on the account, a
 * timeout) is logged, and the journeys stay flagged instruction_pending.
 *
 * Once, the journeys from 15 Dec 2026 that the 20261220000200 backfill labelled
 * plain "MRT/Bus" (and whose label the user didn't set) go through the same
 * pass, reviewed or not (relabelCandidates).
 */

const TIMEOUT_MS = 150_000;

export const PASS_ACTOR: EntryActor = { actorType: "system", actorId: "simplygo-instruction-pass" };

export class PassUnavailable extends Error {}

/** The model call: the chat worker's reply text. */
export type PassCall = (userId: string, input: PassRequest) => Promise<{ reply: string }>;

/** Data-service side: asks the chat worker, where the user's Codex sign-in or OpenRouter key is used. */
export const requestPass: PassCall = async (userId, input) => {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  if (!token) throw new PassUnavailable("The chat worker isn't configured");
  let response: Response;
  try {
    response = await fetch(`${process.env.CHAT_WORKER_URL || "http://chat-worker:4003"}/journey-classify`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-service-token": token, "x-authenticated-user-id": userId },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PassUnavailable("The chat worker didn't answer");
  }
  const body = (await response.json().catch(() => null)) as { reply?: unknown; reason?: unknown } | null;
  if (response.status === 409) throw new PassUnavailable("No AI connection is set up in Settings › Rules & AI");
  if (!response.ok)
    throw new PassUnavailable(`The AI call failed (HTTP ${response.status}${typeof body?.reason === "string" ? `: ${body.reason}` : ""})`);
  if (typeof body?.reply !== "string") throw new PassUnavailable("The AI call gave no answer");
  return { reply: body.reply };
};

export type PassResult =
  | { status: "none" | "not_covered" }
  | { status: "failed"; reason: string; asked: number }
  | { status: "ok"; asked: number; decided: number; reimbursable: number; left: number };

type Row = {
  id: string;
  date: Date;
  description: string;
  label: string | null;
  amountOut: unknown;
  accountId: string | null;
  cardId: string | null;
  entrySource: string;
  externalId: string | null;
  reviewStatus: string;
  reimbursable: boolean;
  metadata: unknown;
  category: { name: string } | null;
};

const select = {
  id: true,
  date: true,
  description: true,
  label: true,
  amountOut: true,
  accountId: true,
  cardId: true,
  entrySource: true,
  externalId: true,
  reviewStatus: true,
  reimbursable: true,
  metadata: true,
  category: { select: { name: true } },
} as const;

const record = (value: unknown): Record<string, any> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, any>) : {};
const dateText = (value: Date) => value.toISOString().slice(0, 10);
const amountOf = (value: unknown) => (value == null ? null : Number(value));
const JOURNEY_IDS = [historyIdOf(""), TWEE_NOTIF_PREFIX];

/** A SimplyGo journey (not an EZ-Link top-up). */
export const isJourney = (row: Pick<Row, "externalId" | "description">) =>
  !!row.externalId && JOURNEY_IDS.some((prefix) => row.externalId!.startsWith(prefix)) && row.description.startsWith("SimplyGo:");

/**
 * May the pass decide it: an assistant entry nobody has looked at. The one-off
 * relabel also takes reviewed ones whose label the user didn't set, and
 * never a split one or one a review corrected.
 */
export function mayDecide(row: Pick<Row, "entrySource" | "reviewStatus" | "metadata">, relabel = false) {
  if (row.entrySource !== "assistant") return false;
  const owner = ownership(row);
  if (!owner) return true;
  if (!relabel || owner === "split") return false;
  return record(record(row.metadata).classification).decidedBy !== "correction" && !userEditedFields(row.metadata).includes("label");
}

function entryOfRow(row: Row, decide: boolean): PassEntry {
  const metadata = record(row.metadata);
  const legs = record(record(metadata.assistant).simplygo).legs;
  return {
    id: row.id,
    date: dateText(row.date),
    time: typeof metadata.time === "string" ? metadata.time : null,
    description: row.description.slice(0, 300),
    amount: amountOf(row.amountOut),
    legs: (Array.isArray(legs) ? legs : []).slice(0, 10).map((leg) => {
      const l = record(leg);
      const s = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : null);
      return { mode: s(l.mode, 20), line: s(l.line, 40), from: s(l.from, 120), to: s(l.to, 120), started: s(l.started, 10), ended: s(l.ended, 10) };
    }),
    label: row.label,
    decide,
    reviewed: row.reviewStatus === "reviewed",
    reimbursable: row.reimbursable,
    sameAs: null,
  };
}

/** Exact duplicates (date, time, route and fare) share a sameAs group. */
function markDuplicates(entries: PassEntry[]) {
  const groups = new Map<string, PassEntry[]>();
  for (const entry of entries) {
    const key = [entry.date, entry.time, entry.description, entry.amount].join("|");
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  let n = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    n++;
    for (const entry of group) entry.sameAs = `d${n}`;
  }
  return entries;
}

/**
 * One pass over these journeys (ids of transactions): those the pass may
 * decide and a scoped instruction covers are sent with their days' other
 * journeys, and what comes back is applied. Never throws.
 */
export async function classifyJourneys(
  userId: string,
  ids: string[],
  deps: { request?: PassCall; db?: PrismaClient; relabel?: Set<string> } = {},
): Promise<PassResult> {
  try {
    return await pass(userId, ids, deps);
  } catch (error) {
    const reason = (error instanceof Error ? error.message : "failed").slice(0, 300);
    console.warn("SimplyGo instruction pass failed:", reason);
    return { status: "failed", reason, asked: 0 };
  }
}

async function pass(userId: string, ids: string[], deps: { request?: PassCall; db?: PrismaClient; relabel?: Set<string> }): Promise<PassResult> {
  const db = deps.db ?? prisma;
  const relabel = deps.relabel ?? new Set<string>();
  if (!ids.length) return { status: "none" };
  const rows: Row[] = await db.transaction.findMany({ where: { userId, ...ALL_ROWS, id: { in: [...new Set(ids)] } }, select });
  const candidates = rows.filter((row) => isJourney(row) && mayDecide(row, relabel.has(row.id)));
  if (!candidates.length) return { status: "none" };

  // The scoped instructions that cover each (an unscoped one is general guidance and never triggers a pass).
  const { instructions, idsByEntry } = await new InstructionService(db).applicable(
    userId,
    candidates.map((row) => ({ accountId: row.accountId, cardId: row.cardId, entrySource: row.entrySource, description: row.description })),
  );
  const scoped = new Map(instructions.filter((item) => item.scope).map((item) => [item.id, item]));
  const coveredBy = new Map<string, string[]>();
  candidates.forEach((row, index) => {
    const covering = (idsByEntry[index] ?? []).filter((id) => scoped.has(id));
    if (covering.length) coveredBy.set(row.id, covering);
  });
  const deciding = candidates.filter((row) => coveredBy.has(row.id)).slice(0, MAX_PASS_ENTRIES);
  if (!deciding.length) return { status: "not_covered" };

  // That day's other journeys, as context (two riders' identical journeys are decided together).
  const days = [...new Set(deciding.map((row) => dateText(row.date)))];
  const others: Row[] = await db.transaction.findMany({
    where: {
      userId,
      ...MOVEMENT_ROWS,
      id: { notIn: deciding.map((row) => row.id) },
      date: { in: days.map((day) => new Date(`${day}T00:00:00.000Z`)) },
      OR: JOURNEY_IDS.map((prefix) => ({ externalId: { startsWith: prefix } })),
    },
    select,
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const context = others.filter(isJourney).slice(0, MAX_PASS_ENTRIES - deciding.length);
  const used = new Set([...coveredBy.values()].flat());
  const request: PassRequest = {
    instructions: [...used].map((id) => ({ id, text: scoped.get(id)!.text })),
    entries: markDuplicates([...deciding.map((row) => entryOfRow(row, true)), ...context.map((row) => entryOfRow(row, false))]),
  };

  let reply: string;
  try {
    reply = (await (deps.request ?? requestPass)(userId, request)).reply;
  } catch (error) {
    const reason = (error instanceof Error ? error.message : "failed").slice(0, 300);
    console.warn("SimplyGo instruction pass: the model call failed; the journeys stay flagged instruction_pending:", reason);
    return { status: "failed", reason, asked: deciding.length };
  }

  const byId = new Map(deciding.map((row) => [row.id, row]));
  const done = new Set<string>();
  let decided = 0;
  let reimbursable = 0;
  for (const decision of parseDecisions(reply)) {
    const row = byId.get(decision.id);
    if (!row || done.has(row.id)) continue;
    const followed = decision.instructionIds.filter((id) => coveredBy.get(row.id)!.includes(id));
    if (!followed.length) continue;
    done.add(row.id);
    // The user may have reviewed or edited it while the model was thinking.
    const now = await db.transaction.findFirst({ where: { userId, ...ALL_ROWS, id: row.id }, select });
    if (!now || !mayDecide(now, relabel.has(row.id))) continue;
    // A category the user set by hand stays.
    const category = userEditedFields(now.metadata).includes("category") ? now.category?.name : decision.category;
    try {
      await AssistantEntries.update(
        userId,
        { id: row.id },
        UpdateEntrySchema.parse({
          decision: {
            label: decision.label,
            ...(category ? { category } : {}),
            reason: decision.reason || "Decided by the user's classification instruction after the SimplyGo sync",
            ...(decision.confidence != null ? { confidence: decision.confidence } : {}),
            instructionIds: followed,
          },
        }),
        PASS_ACTOR,
      );
      decided++;
    } catch (error) {
      console.warn("SimplyGo instruction pass: a decision wasn't recorded:", (error as Error)?.message?.slice(0, 200));
      continue;
    }
    if (decision.reimbursable && !now.reimbursable) {
      try {
        const { amount, note } = decision.reimbursable;
        const owedBy = decision.reimbursable.owedBy ?? (await usedOwedBy(userId, note));
        await setReimbursable(
          userId,
          {
            ids: [row.id],
            ...(amount ? { amount } : {}),
            ...(note ? { note } : {}),
            ...(owedBy ? { owedBy } : {}),
          },
          PASS_ACTOR,
        );
        reimbursable++;
      } catch (error) {
        console.warn("SimplyGo instruction pass: reimbursable wasn't set:", (error as Error)?.message?.slice(0, 200));
      }
    }
  }
  console.info("SimplyGo instruction pass:", { asked: deciding.length, decided, reimbursable });
  return { status: "ok", asked: deciding.length, decided, reimbursable, left: deciding.length - decided };
}

/** The one-off relabel covers journeys from this day on. */
export const RELABEL_FROM = "2026-12-15";

/**
 * The journeys the 20261220000200 backfill labelled plain "MRT/Bus" (from
 * RELABEL_FROM), whose label the user didn't set: decided once more by the
 * instruction, reviewed or not.
 */
export async function relabelCandidates(userId: string, db: PrismaClient = prisma) {
  const rows: Row[] = await db.transaction.findMany({
    where: {
      userId,
      ...MOVEMENT_ROWS,
      label: "MRT/Bus",
      date: { gte: new Date(`${RELABEL_FROM}T00:00:00.000Z`) },
      OR: JOURNEY_IDS.map((prefix) => ({ externalId: { startsWith: prefix } })),
    },
    select,
  });
  return rows.filter((row) => isJourney(row) && mayDecide(row, true)).map((row) => row.id);
}
