import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { withDatabase } from "../../../lib/database-context";
import prisma from "../../../lib/prisma";
import { buildSearchWhere } from "../../transactions/transaction-search";
import { money, toNumber } from "../../reimbursements/links.core";
import { owedByKey } from "../../reimbursements/reimbursables.core";
import { listRepaymentProposals, matchRepayment, overview } from "../../reimbursements/reimbursables.service";
import { narrowByReimbursement, unusedRepaymentsFrom } from "../../reimbursements/reimbursement-state.service";
import { ChatContext, idSchema } from "../contracts";
import { ToolDefinition } from "../providers/provider";

/**
 * What others owe the user, in the chat: get_reimbursements reads it, and two
 * proposal tools change it with the user's approval (reimbursement-actions.ts).
 * finance-mcp has the same abilities as one tool each (get_outstanding_reimbursements,
 * set_reimbursable, confirm_reimbursement_links…); here they are three tools,
 * since the chat pays for every definition on every turn.
 */

export const MARK_KIND = "mark_reimbursable";
export const REPAYMENT_CHANGE_KIND = "change_repayments";
export const MARK_ROWS_MAX = 500;
export const REPAYMENT_CHANGES_MAX = 50;

/** The proposal tools, by the kind of card each opens. */
export const reimbursementProposalKinds: Record<string, string> = {
  propose_reimbursable: MARK_KIND,
  propose_repayment_change: REPAYMENT_CHANGE_KIND,
};
export const reimbursementReadToolNames = ["get_reimbursements"];

const str = { type: "string" };
const ids = { type: "array", items: str, minItems: 1, maxItems: MARK_ROWS_MAX };
const person = { type: ["string", "null"], maxLength: 80 };
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });

export const reimbursementDefinitions: ToolDefinition[] = [
  {
    name: "get_reimbursements",
    description:
      "What people owe the user and the money they paid back; exact, from saved entries. view owed (default): per person what they owe, have repaid and have left on open items, items with no name, and unused money in. With person (null for items with no name) also each open item with its transactionId and shareId, their repayments with unused money, and expenses whose text names them but aren't marked as owed. view matches: money in that looks like a repayment with the items it would pay back; with transactionId, every item that one could pay back and the amounts the chosen order gives. Visible only to you.",
    inputSchema: obj({
      view: { enum: ["owed", "matches"] },
      person,
      transactionId: { ...str, description: "matches: one money in" },
      order: { enum: ["oldest_first", "date_range", "closest_total"], description: "matches with transactionId; date_range uses dateFrom/dateTo" },
      dateFrom: { ...str, description: "YYYY-MM-DD" },
      dateTo: { ...str, description: "YYYY-MM-DD" },
      scope: { enum: ["named", "all"], description: "matches with transactionId: items naming the payer (default when any do), or all" },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      offset: { type: "integer", minimum: 0 },
    }),
  },
  {
    name: "propose_reimbursable",
    description:
      "Mark saved expenses as owed back to the user, change who owes them, or unmark them: ONE approval card for the whole batch, by ids or by search (at most 500 rows). action mark: owed in full unless amount; owedBy is who owes it (reuse a name already in use), or shares for several people with their own amounts, applied to every row. Rows with a linked repayment or marked resolved are left out (includeRepaid adds the repaid ones), and so are rows already owed by someone else or for another amount (changeExisting replaces them, only when the user asked for that); the card and result list what was skipped and why. action change_person: owedBy (null clears it), amounts kept. action unmark: nothing is owed; linked repayments stay. When the result has unusedRepayments, tell the user that money may already cover some rows. Only the user can approve.",
    inputSchema: obj(
      {
        action: { enum: ["mark", "change_person", "unmark"] },
        ids,
        search: obj({
          query: { ...str, description: "Words in the description or label, or an amount" },
          dateFrom: { ...str, description: "YYYY-MM-DD, inclusive" },
          dateTo: { ...str, description: "YYYY-MM-DD, inclusive" },
          account: str,
          category: { ...str, description: "Id or name" },
        }),
        amount: { type: "number", description: "Owed on each row; leave out for the full amount" },
        owedBy: person,
        shares: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: obj({ name: str, amount: { type: "number" }, note: str }, ["name", "amount"]),
          description: "Instead of amount and owedBy",
        },
        note: { type: ["string", "null"], maxLength: 500 },
        includeRepaid: { type: "boolean" },
        changeExisting: { type: "boolean" },
      },
      ["action"],
    ),
  },
  {
    name: "propose_repayment_change",
    description:
      "Change saved repayments: ONE approval card for all changes. transactionId is the money in unless said otherwise. link: links it to the expenses it pays back (links; leave out for Fortuna's proposed match), added to its other links unless replace; categoryId says what an unlinked rest is. not_repayment: stop suggesting links (categoryId to file it). suggest_again undoes that. later: mark it a Reimbursement and match it another day. paid_back: someone paid their share and it isn't in Fortuna yet: records money in; transactionId is the expense, shareId from get_reimbursements, amount defaults to all that is left, date to today, account to PayLah (a screenshot, or one sum for many items, goes to record_repayments). unlink: remove all its links. set_rest: categoryId for the rest, null makes it unused again. resolve / reopen: transactionIds of expenses or repayments to close whatever their balance. undo_recorded: remove a batch recorded earlier (batchId). Only the user can approve.",
    inputSchema: obj(
      {
        changes: {
          type: "array",
          minItems: 1,
          maxItems: REPAYMENT_CHANGES_MAX,
          items: obj(
            {
              action: { enum: ["link", "not_repayment", "suggest_again", "later", "paid_back", "unlink", "set_rest", "resolve", "reopen", "undo_recorded"] },
              transactionId: str,
              transactionIds: ids,
              links: { type: "array", minItems: 1, maxItems: 100, items: obj({ transactionId: str, amount: { type: "number" } }, ["transactionId", "amount"]) },
              replace: { type: "boolean" },
              categoryId: { type: ["string", "null"] },
              shareId: str,
              amount: { type: "number" },
              date: { ...str, description: "YYYY-MM-DD" },
              account: str,
              batchId: str,
            },
            ["action"],
          ),
        },
      },
      ["changes"],
    ),
  },
];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD");
const readInput = z
  .object({
    view: z.enum(["owed", "matches"]).default("owed"),
    person: z.string().trim().min(1).max(80).nullable().optional(),
    transactionId: idSchema.optional(),
    order: z.enum(["oldest_first", "date_range", "closest_total"]).optional(),
    dateFrom: day.optional(),
    dateTo: day.optional(),
    scope: z.enum(["named", "all"]).optional(),
    limit: z.number().int().min(1).max(100).default(50),
    offset: z.number().int().min(0).default(0),
  })
  .strict()
  .refine((v) => v.view === "matches" || (!v.transactionId && !v.order && !v.scope && !v.dateFrom && !v.dateTo), "transactionId, order, scope and dates go with view matches")
  .refine((v) => v.view === "owed" || v.person === undefined, "person goes with view owed")
  .refine((v) => v.transactionId || (!v.order && !v.scope && !v.dateFrom && !v.dateTo), "order, scope and dates need transactionId");

type Total = { name: string | null; currency: string; items: number; owed: number; repaid: number; left: number };

/** A page of rows, saying how many there are and where the next one starts. */
const paged = <T>(rows: T[], limit: number, offset = 0) => ({
  total: rows.length,
  rows: rows.slice(offset, offset + limit),
  ...(offset + limit < rows.length ? { nextOffset: offset + limit } : {}),
});

async function owedView(userId: string, input: z.infer<typeof readInput>) {
  const { owed, unused, waiting } = await overview(userId, { suggestions: false, resolved: false });
  // A person who has paid their part of an item others still owe has nothing open on it.
  const open = owed.flatMap((item) =>
    item.shares
      .filter((share) => share.left > 0)
      .map((share) => ({
        name: share.name,
        transactionId: item.id,
        shareId: share.id,
        date: item.date,
        label: item.label,
        description: item.description,
        currency: item.currency,
        owed: share.owed,
        repaid: share.repaid,
        left: share.left,
      })),
  );
  const keyOf = (name: string | null) => (name ? owedByKey(name) : null);
  const totals = new Map<string, Total>();
  for (const share of open) {
    const key = JSON.stringify([keyOf(share.name), share.currency]);
    const total = totals.get(key) ?? { name: share.name, currency: share.currency, items: 0, owed: 0, repaid: 0, left: 0 };
    total.items += 1;
    total.owed = money(total.owed + share.owed);
    total.repaid = money(total.repaid + share.repaid);
    total.left = money(total.left + share.left);
    totals.set(key, total);
  }
  const people = [...totals.values()].sort((a, b) => b.left - a.left);
  const waitingForReview = waiting.count ? { ...waiting, note: "Marked entries still in To review, not counted here" } : undefined;
  if (input.person === undefined)
    return {
      people: people.filter((total) => total.name),
      unnamed: people.filter((total) => !total.name),
      unusedMoneyIn: paged(
        unused.map((row) => ({ transactionId: row.id, date: row.date, label: row.label, description: row.description, currency: row.currency, unused: row.outstanding })),
        input.limit,
        input.offset,
      ),
      waitingForReview,
    };
  const key = keyOf(input.person);
  const theirs = open.filter((share) => keyOf(share.name) === key).map(({ name: _name, ...share }) => share);
  const result = {
    person: input.person,
    totals: people.filter((total) => keyOf(total.name) === key),
    items: paged(theirs, input.limit, input.offset),
    waitingForReview,
  };
  if (input.person === null) return result;
  const where = await narrowByReimbursement(userId, { userId, amountOut: { gt: 0 }, AND: [buildSearchWhere(input.person)] }, { states: ["not_marked"] });
  const [unmarked, count, sums] = await Promise.all([
    prisma.transaction.findMany({
      where,
      orderBy: [{ date: "desc" }, { id: "desc" }],
      take: 20,
      select: { id: true, date: true, label: true, description: true, currency: true, amountOut: true },
    }),
    prisma.transaction.count({ where }),
    prisma.transaction.groupBy({ by: ["currency"], where, _sum: { amountOut: true } }),
  ]);
  return {
    ...result,
    repaymentsWithUnusedMoney: (await unusedRepaymentsFrom(userId, input.person)).map(({ id, setAside, ...row }) => ({
      transactionId: id,
      ...row,
      ...(setAside ? { note: "Its rest was given a category or it was resolved, so the Reimbursements tab doesn't list it" } : {}),
    })),
    notMarkedButNamingThem: {
      total: count,
      amounts: sums.map((sum) => ({ currency: sum.currency, amount: money(toNumber(sum._sum.amountOut)) })),
      newest: unmarked.map((row) => ({ transactionId: row.id, date: row.date.toISOString().slice(0, 10), label: row.label, description: row.description, currency: row.currency, amount: money(toNumber(row.amountOut)) })),
      note: "Expenses whose description or label has this name, with no one owing them and no repayment linked. More: find_transactions with search and reimbursement not_marked",
    },
  };
}

const linkForModel = (link: { transactionId: string; date: string; description: string; label: string | null; owedBy: string | null; outstanding: number; amount: number }) => ({
  transactionId: link.transactionId,
  date: link.date,
  label: link.label || link.description,
  owedBy: link.owedBy,
  left: link.outstanding,
  amount: link.amount,
});

async function matchesView(userId: string, input: z.infer<typeof readInput>) {
  if (!input.transactionId) {
    const { proposals } = await listRepaymentProposals(userId);
    return paged(
      proposals.map(({ repayment, available, match, links, total, unallocated }) => ({
        repayment: { ...repayment, transactionId: repayment.id, id: undefined },
        available,
        match,
        paysBack: links.map(linkForModel),
        total,
        unallocated,
      })),
      input.limit,
      input.offset,
    );
  }
  const { transactionId, order, dateFrom, dateTo, scope } = input;
  const match = await matchRepayment(userId, { transactionId, order, dateFrom, dateTo, scope });
  const [proposed] = (await listRepaymentProposals(userId, { transactionId })).proposals;
  return {
    repayment: match.repayment,
    available: match.available,
    order: match.order,
    scope: match.scope,
    total: match.total,
    unallocated: match.unallocated,
    items: paged(match.candidates.map((item) => ({ ...linkForModel(item), ...(item.shares.length > 1 ? { shares: item.shares.map(({ name, left }) => ({ name, left })) } : {}) })), input.limit, input.offset),
    fortunaProposes: proposed ? { match: proposed.match, paysBack: proposed.links.map(linkForModel), unallocated: proposed.unallocated } : null,
  };
}

export async function executeReimbursementRead(db: PrismaClient, context: ChatContext, raw: unknown) {
  const input = readInput.parse(raw);
  return withDatabase(db, async () => (input.view === "matches" ? matchesView(context.userId, input) : owedView(context.userId, input)));
}
