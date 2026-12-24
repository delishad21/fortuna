import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { withDatabase, withTransactionClient } from "../../../lib/database-context";
import prisma from "../../../lib/prisma";
import { userToday } from "../../../lib/user-timezone";
import type { EntryActor } from "../../transactions/assistant-entries.service";
import { money, toNumber } from "../../reimbursements/links.core";
import { owedByKey } from "../../reimbursements/reimbursables.core";
import {
  clearReimbursable,
  confirmRepayment,
  deferRepayment,
  dismissRepayment,
  listRepaymentProposals,
  previewClear,
  previewOwedBy,
  reimbursableTargets,
  resolveReimbursements,
  savedLinks,
  setOwedBy,
  setReimbursable,
  setRemainder,
  unlinkRepayment,
} from "../../reimbursements/reimbursables.service";
import { type ExpenseState, expenseStates, repaymentsThatMayCover } from "../../reimbursements/reimbursement-state.service";
import { SHARES_IN_ORDER } from "../../reimbursements/shares.core";
import { openShares, paidBack, repaymentAccount, undoRepayments, type RepaymentBatch } from "../../reimbursements/repayments.service";
import { ChatError, idSchema } from "../contracts";
import { markRepaymentsUndone } from "../repayments-undo";
import { repaymentsBlock } from "./repayment-tools";
import { MARK_KIND, MARK_ROWS_MAX, REPAYMENT_CHANGES_MAX, REPAYMENT_CHANGE_KIND } from "./reimbursement-tools";
import { ActionHandler, PreparedAction, StaleAction, json, stateHash } from "./transactions";

/**
 * The approval cards of propose_reimbursable and propose_repayment_change.
 * What each change does is decided by the reimbursement services; this file
 * only plans a batch, says what is left out and why, and refuses a card whose
 * entries changed since.
 */

const byUser = (userId: string): EntryActor => ({ actorType: "user", actorId: userId });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const amountText = (currency: string, amount: number) => `${currency} ${amount.toFixed(2)}`;
const nameKey = (name: string | null) => (name ? owedByKey(name) : "");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD");
const positive = z.number().finite().positive().max(9_999_999.99);
const personName = z.string().trim().min(1).max(80);

/** Refuses ids that aren't the user's, naming them so the assistant can correct itself. */
async function requireOwn(userId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = await prisma.transaction.findMany({ where: { userId, id: { in: unique } }, select: { id: true } });
  const found = new Set(rows.map((row) => row.id));
  const missing = unique.filter((id) => !found.has(id));
  if (missing.length)
    throw new ChatError(404, `No such transactions: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` and ${missing.length - 5} more` : ""}. Take ids from find_transactions or get_reimbursements, or pass a search.`);
}

/** Locks these entries in one order, so an edit elsewhere waits for the approval (or the other way round). */
const lockRows = (tx: Prisma.TransactionClient, userId: string, ids: string[]) =>
  tx.$queryRaw`SELECT id FROM transactions WHERE user_id=${userId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;

// ---------------------------------------------------------------- marking expenses

const markInput = z
  .object({
    kind: z.literal(MARK_KIND),
    action: z.enum(["mark", "change_person", "unmark"]),
    ids: z.array(idSchema).min(1).max(MARK_ROWS_MAX).optional(),
    search: z
      .object({ query: z.string().trim().max(200).optional(), dateFrom: day.optional(), dateTo: day.optional(), account: z.string().max(128).optional(), category: z.string().max(128).optional() })
      .strict()
      .optional(),
    amount: positive.optional(),
    owedBy: personName.nullable().optional(),
    shares: z.array(z.object({ name: personName, amount: positive, note: z.string().trim().max(500).optional() }).strict()).min(1).max(30).optional(),
    note: z.string().trim().max(500).nullable().optional(),
    includeRepaid: z.boolean().optional(),
    changeExisting: z.boolean().optional(),
    /** Kept with the proposal, so refreshing the card lists the left-out rows again. */
    skippedIds: z.array(idSchema).max(MARK_ROWS_MAX).optional(),
  })
  .strict()
  .refine((v) => !!v.ids !== !!v.search, "Pass ids or search, one of them")
  .refine((v) => !v.shares || (v.amount === undefined && v.owedBy === undefined), "Pass shares, or amount and owedBy, not both")
  .refine((v) => v.action === "mark" || (v.amount === undefined && !v.shares && v.note === undefined), "amount, shares and note go with action mark")
  .refine((v) => v.action !== "change_person" || v.owedBy !== undefined, "change_person needs owedBy (null for no one)")
  .refine((v) => v.action !== "unmark" || v.owedBy === undefined, "unmark takes no owedBy");
type MarkInput = z.infer<typeof markInput>;

type Owes = { name: string | null; owed: number; note: string | null };
type MarkedRow = {
  id: string;
  date: string;
  title: string;
  description: string;
  currency: string;
  amountOut: number;
  owed: number;
  shares: Owes[];
  /** What was owed before, when the row was already marked; the card says what it replaces. */
  before: { owed: number; shares: Owes[]; note: string | null } | null;
  /** What linked repayments already paid; they stay linked. */
  repaid: number;
  toReview: boolean;
};
type SkippedRow = { id: string; date: string; description: string; reason: string };

const samePeople = (a: Owes[], b: Owes[]) =>
  a.length === b.length && a.every((share, index) => nameKey(share.name) === nameKey(b[index].name) && share.owed === b[index].owed);
const owesText = (state: ExpenseState) =>
  state.shares.length > 1
    ? state.shares.map((share) => `${share.name} ${share.owed.toFixed(2)}`).join(", ")
    : `${state.shares[0]?.name ?? "no one named"}, ${amountText(state.currency, state.owed)}`;

/** Why marking leaves a row alone, or null when it goes on the card. */
function leaveOut(input: MarkInput, state: ExpenseState, owed: number, shares: Owes[]): string | null {
  if (state.state === "resolved") return "Marked resolved";
  if (state.repaid > 0 && !input.includeRepaid) return state.marked && state.left > 0 ? "Partly repaid already" : "Repaid already";
  if (!state.marked) return null;
  const noteChanges = input.note !== undefined && (input.note || null) !== state.note;
  if (state.owed === owed && samePeople(state.shares, shares)) return noteChanges || shares.some((share, index) => (share.note ?? null) !== (state.shares[index].note ?? null)) ? null : "Marked like this already";
  // Naming who owes an amount that had no name replaces nobody.
  const onlyNames = state.owed === owed && state.shares.every((share) => !share.name) && shares.length === 1;
  return onlyNames || input.changeExisting ? null : `Already owed by ${owesText(state)}`;
}

async function planMark(userId: string, input: MarkInput, ids: string[]) {
  const states = await expenseStates(userId, ids);
  const plan =
    input.action === "unmark"
      ? await previewClear(userId, ids)
      : input.action === "change_person"
        ? await previewOwedBy(userId, { ids, owedBy: input.owedBy ?? null })
        : await setReimbursable(userId, { ids, amount: input.amount, owedBy: input.owedBy, shares: input.shares, note: input.note, preview: true }, byUser(userId));
  const skipped: SkippedRow[] = [...(plan.skipped ?? [])];
  const rows: MarkedRow[] = [];
  const before: unknown[] = [];
  for (const row of "matched" in plan ? plan.matched : []) {
    const state = states.get(row.id) as ExpenseState;
    const title = row.label || row.description;
    const reason =
      input.action === "mark"
        ? leaveOut(input, state, row.owed, row.shares)
        : input.action === "change_person" && samePeople(state.shares, row.shares)
          ? "Marked like this already"
          : null;
    if (reason) {
      skipped.push({ id: row.id, date: row.date, description: title, reason });
      continue;
    }
    rows.push({
      id: row.id,
      date: row.date,
      title,
      description: row.description,
      currency: state.currency,
      amountOut: row.amountOut,
      owed: row.owed,
      shares: row.shares,
      before: state.marked ? { owed: state.owed, shares: state.shares.map(({ name, owed, note }) => ({ name, owed, note })), note: state.note } : null,
      repaid: state.repaid,
      toReview: state.toReview,
    });
    before.push([row.id, state.currency, state.amountOut, state.marked, state.owed, state.note, state.repaid, state.state === "resolved", state.shares.map(({ name, owed, note }) => [name, owed, note])]);
  }
  const order = (a: { date: string; id: string }, b: { date: string; id: string }) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
  rows.sort(order);
  skipped.sort(order);
  // The same entries as they were, and the same result: anything else needs a fresh card.
  const hash = stateHash({ before: before.sort((a, b) => String((a as string[])[0]).localeCompare(String((b as string[])[0]))), after: [...rows].sort((a, b) => a.id.localeCompare(b.id)).map((row) => [row.id, row.owed, row.shares]) });
  return { rows, skipped, hash };
}

const sumBy = <T>(rows: T[], key: (row: T) => string, amount: (row: T) => number) => {
  const sums = new Map<string, { amount: number; items: number }>();
  for (const row of rows) {
    const sum = sums.get(key(row)) ?? { amount: 0, items: 0 };
    sums.set(key(row), { amount: money(sum.amount + amount(row)), items: sum.items + 1 });
  }
  return sums;
};

function markTitle(input: MarkInput, rows: MarkedRow[], names: string[]) {
  const count = plural(rows.length, "expense");
  if (input.action === "unmark") return `Unmark ${count} as reimbursable`;
  const people = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} others` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  if (input.action === "change_person") return people ? `Change who owes ${count} to ${people}` : `Remove who owes ${count}`;
  return people && rows.every((row) => row.shares.some((share) => share.name)) ? `Mark ${count} as owed by ${people}` : `Mark ${count} as reimbursable`;
}

async function markPreview(userId: string, input: MarkInput, rows: MarkedRow[], skipped: SkippedRow[]) {
  const unmark = input.action === "unmark";
  const totals = [...sumBy(rows, (row) => row.currency, (row) => (unmark ? row.before?.owed ?? 0 : row.owed))].map(([currency, { amount }]) => ({ currency, amount }));
  const shares = rows.flatMap((row) => row.shares.map((share) => ({ ...share, currency: row.currency })));
  const spelled = new Map<string, string>();
  for (const share of shares) if (share.name) spelled.set(nameKey(share.name), share.name);
  const people = [...sumBy(shares, (share) => JSON.stringify([nameKey(share.name), share.currency]), (share) => share.owed)].map(([key, { amount, items }]) => {
    const [name, currency] = JSON.parse(key) as [string, string];
    return { name: spelled.get(name) ?? null, currency, owed: amount, items };
  });
  const owed = totals.map((total) => amountText(total.currency, total.amount)).join(" + ");
  return {
    title: markTitle(input, rows, [...spelled.values()]),
    detail: [`${owed} ${unmark ? "no longer owed" : "owed"}`, ...(skipped.length ? [`${skipped.length} skipped`] : [])].join(" · "),
    action: input.action,
    totals,
    people,
    ...(input.note !== undefined ? { note: input.note || null } : {}),
    rows,
    skipped,
    unusedRepayments: unmark ? [] : await repaymentsThatMayCover(userId, rows),
  };
}
export type MarkPreview = Awaited<ReturnType<typeof markPreview>>;

/** Skipped rows as reasons with counts: enough for the assistant to explain them. */
const skippedReasons = (skipped: SkippedRow[]) =>
  [...sumBy(skipped, (row) => row.reason, () => 0)]
    .sort((a, b) => b[1].items - a[1].items)
    .slice(0, 12)
    .map(([reason, { items }]) => ({
      reason,
      count: items,
      examples: skipped.filter((row) => row.reason === reason).slice(0, 3).map((row) => ({ transactionId: row.id, date: row.date, title: row.description })),
    }));

/** propose_reimbursable's card: a batch marked, given to someone else, or unmarked. */
export class MarkReimbursableActions implements ActionHandler {
  constructor(private db: PrismaClient) {}
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = markInput.parse(raw);
    return withDatabase(this.db, async () => {
      let ids: string[];
      if (input.skippedIds) {
        // A refreshed card: entries deleted since are simply gone.
        const known = await prisma.transaction.findMany({ where: { userId, id: { in: [...(input.ids ?? []), ...input.skippedIds] } }, select: { id: true } });
        ids = known.map((row) => row.id);
      } else {
        if (input.ids) await requireOwn(userId, input.ids);
        ids = await reimbursableTargets(userId, input);
      }
      if (!ids.length) throw new ChatError(400, "No expenses match. Check the search with find_transactions.");
      const { rows, skipped, hash } = await planMark(userId, input, ids);
      if (!rows.length)
        throw new ChatError(
          400,
          `Nothing to change: all ${skipped.length} left out. ${skippedReasons(skipped).map(({ reason, count, examples }) => `${reason}: ${count} (${examples.map((row) => `${row.date} ${row.title}`).join("; ")})`).join(". ")}`,
        );
      const { search: _search, ...rest } = input;
      return {
        kind: MARK_KIND,
        arguments: json({ ...rest, ids: rows.map((row) => row.id), skippedIds: skipped.map((row) => row.id) }),
        preview: json(await markPreview(userId, input, rows, skipped)),
        stateHash: hash,
      };
    });
  }
  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string): Promise<Prisma.InputJsonValue> {
    const input = markInput.parse(raw);
    const ids = input.ids as string[];
    await lockRows(tx, userId, ids);
    if ((await prisma.transaction.count({ where: { userId, id: { in: ids } } })) !== ids.length) throw new StaleAction("An entry was deleted since the preview");
    const { rows, skipped, hash } = await planMark(userId, input, ids);
    if (skipped.length || hash !== expectedHash) throw new StaleAction("Entries changed since the preview");
    const actor = byUser(userId);
    if (input.action === "unmark") await clearReimbursable(userId, ids, actor);
    else if (input.action === "change_person") await setOwedBy(userId, { ids, owedBy: input.owedBy ?? null }, actor);
    else await setReimbursable(userId, { ids, amount: input.amount, owedBy: input.owedBy, shares: input.shares, note: input.note }, actor);
    return json({
      action: input.action,
      transactions: rows.length,
      ...(input.action === "unmark" ? {} : { owed: [...sumBy(rows, (row) => row.currency, (row) => row.owed)].map(([currency, { amount }]) => ({ currency, amount })) }),
    });
  }
}

/** What the assistant needs of the card: the counts, totals and reasons, not every row. */
export function markPreviewForModel(preview: MarkPreview) {
  const { rows, skipped, unusedRepayments, ...rest } = preview;
  const replaced = rows.filter((row) => row.before && (row.before.shares.some((share) => share.name) || row.before.owed !== row.owed));
  return {
    ...rest,
    rowCount: rows.length,
    firstRows: rows.slice(0, 15).map((row) => ({ transactionId: row.id, date: row.date, title: row.title, currency: row.currency, amountOut: row.amountOut, owed: row.owed, ...(row.toReview ? { toReview: true } : {}) })),
    ...(preview.action === "mark" && replaced.length ? { replacesExisting: `${replaced.length} of these rows were already owed; the card shows what each was` } : {}),
    skipped: { count: skipped.length, reasons: skippedReasons(skipped) },
    ...(unusedRepayments.length
      ? {
          unusedRepayments: unusedRepayments.map(({ id, name, date, label, description, currency, amountIn, unused, rows: covers, total }) => ({ transactionId: id, from: name, date, label, description, currency, amountIn, unused, earlierRows: covers, earlierRowsTotal: total })),
          unusedRepaymentsNote: "Tell the user: this money came in on or after some of these rows and nothing is linked to it, so it may have paid for them already. Once they are marked it can be linked with propose_repayment_change.",
        }
      : {}),
  };
}

// ---------------------------------------------------------------- repayments

const transactionId = idSchema;
const changeSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("link"),
      transactionId,
      links: z.array(z.object({ transactionId, amount: positive }).strict()).min(1).max(100).optional(),
      replace: z.boolean().optional(),
      categoryId: idSchema.nullable().optional(),
    })
    .strict(),
  z.object({ action: z.literal("not_repayment"), transactionId, categoryId: idSchema.nullable().optional() }).strict(),
  z.object({ action: z.literal("suggest_again"), transactionId }).strict(),
  z.object({ action: z.literal("later"), transactionId }).strict(),
  z.object({ action: z.literal("paid_back"), transactionId, shareId: idSchema, amount: positive.optional(), date: day.optional(), account: z.string().trim().min(1).max(120).optional() }).strict(),
  z.object({ action: z.literal("unlink"), transactionId }).strict(),
  z.object({ action: z.literal("set_rest"), transactionId, categoryId: idSchema.nullable() }).strict(),
  z.object({ action: z.literal("resolve"), transactionIds: z.array(transactionId).min(1).max(MARK_ROWS_MAX) }).strict(),
  z.object({ action: z.literal("reopen"), transactionIds: z.array(transactionId).min(1).max(MARK_ROWS_MAX) }).strict(),
  z.object({ action: z.literal("undo_recorded"), batchId: idSchema }).strict(),
]);
const changesInput = z.object({ kind: z.literal(REPAYMENT_CHANGE_KIND), changes: z.array(changeSchema).min(1).max(REPAYMENT_CHANGES_MAX) }).strict();
type RepaymentChange = z.infer<typeof changeSchema>;

const rowSelect = {
  id: true,
  date: true,
  description: true,
  label: true,
  currency: true,
  amountIn: true,
  amountOut: true,
  linkage: true,
  categoryId: true,
  reviewStatus: true,
  reconciled: true,
  splitAt: true,
  reimbursable: true,
  reimbursementResolvedAt: true,
  reimbursementRemainderCategoryId: true,
  repaymentSuggestionDismissedAt: true,
  reimbursableShares: SHARES_IN_ORDER,
} satisfies Prisma.TransactionSelect;
type ChangeRow = Prisma.TransactionGetPayload<{ select: typeof rowSelect }>;
type Links = Awaited<ReturnType<typeof savedLinks>>;
type Snapshot = { rows: Map<string, ChangeRow>; links: Links };

/** The entries a recorded batch made. */
async function batchIds(userId: string, batchId: string) {
  const batch = await prisma.agentAuditEvent.findFirst({ where: { userId, toolName: "record_repayments", targetType: "repayment_batch", targetId: batchId } });
  if (!batch) throw new ChatError(404, "No recorded batch has that id; it comes from an earlier record_repayments or paid_back");
  const ids = (batch.afterValue as { transactionIds?: unknown } | null)?.transactionIds;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

async function idsOf(userId: string, change: RepaymentChange): Promise<string[]> {
  if (change.action === "undo_recorded") return batchIds(userId, change.batchId);
  if (change.action === "resolve" || change.action === "reopen") return change.transactionIds;
  if (change.action === "link") return [change.transactionId, ...(change.links ?? []).map((link) => link.transactionId)];
  return [change.transactionId];
}

/** These entries, what they are linked to and the entries at the other end. */
async function snapshot(userId: string, ids: string[]): Promise<Snapshot> {
  const links = await savedLinks(userId, ids);
  const all = [...new Set([...ids, ...links.flatMap((link) => [link.reimbursementId, link.expenseId])])];
  const rows = await prisma.transaction.findMany({ where: { userId, id: { in: all } }, select: rowSelect });
  return { rows: new Map(rows.map((row) => [row.id, row])), links };
}

const snapshotHash = ({ rows, links }: Snapshot) =>
  stateHash({
    rows: [...rows.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ date, description: _description, label: _label, reimbursementResolvedAt, repaymentSuggestionDismissedAt, reimbursableShares, ...row }) => ({
        ...row,
        date,
        resolved: !!reimbursementResolvedAt,
        dismissed: !!repaymentSuggestionDismissedAt,
        shares: reimbursableShares.map((share) => [share.id, share.name, toNumber(share.amount)]),
      })),
    links: links.map((link) => [link.reimbursementId, link.expenseId, link.amount].join(" ")).sort(),
  });

/** Fills in what the assistant left to Fortuna, so the card and the approval do the same thing. */
async function settle(userId: string, change: RepaymentChange): Promise<RepaymentChange> {
  if (change.action === "link" && !change.links) {
    const [proposal] = (await listRepaymentProposals(userId, { transactionId: change.transactionId })).proposals;
    if (!proposal) throw new ChatError(400, "Fortuna has no proposed match for this repayment. Get its items with get_reimbursements (view matches, transactionId) and pass links.");
    return { ...change, links: proposal.links.map(({ transactionId, amount }) => ({ transactionId, amount })) };
  }
  if (change.action === "paid_back") {
    const share = (await openShares(userId)).find((item) => item.shareId === change.shareId);
    return {
      ...change,
      // With nothing left, paidBack says so.
      amount: change.amount ?? share?.left ?? 0.01,
      date: change.date ?? (await userToday(userId)),
      account: change.account ?? (await repaymentAccount(userId)).accountId,
    };
  }
  return change;
}

async function apply(userId: string, change: RepaymentChange): Promise<RepaymentBatch | null> {
  const actor = byUser(userId);
  switch (change.action) {
    case "link":
      await confirmRepayment(userId, { transactionId: change.transactionId, links: change.links ?? [], replace: change.replace, remainderCategoryId: change.categoryId }, actor);
      return null;
    case "not_repayment":
      await dismissRepayment(userId, { transactionId: change.transactionId, categoryId: change.categoryId }, actor);
      return null;
    case "suggest_again":
      await dismissRepayment(userId, { transactionId: change.transactionId, dismissed: false }, actor);
      return null;
    case "later":
      await deferRepayment(userId, change.transactionId, actor);
      return null;
    case "paid_back":
      return paidBack(userId, { transactionId: change.transactionId, shareId: change.shareId, amount: change.amount as number, date: change.date, account: change.account }, actor);
    case "unlink":
      await unlinkRepayment(userId, change.transactionId, actor);
      return null;
    case "set_rest":
      await setRemainder(userId, { transactionId: change.transactionId, categoryId: change.categoryId }, actor);
      return null;
    case "resolve":
    case "reopen":
      await resolveReimbursements(userId, { ids: change.transactionIds, resolved: change.action === "resolve" }, actor);
      return null;
    case "undo_recorded":
      await undoRepayments(userId, change.batchId, actor);
      return null;
  }
}

const HEADINGS: Record<RepaymentChange["action"], string> = {
  link: "Link a repayment",
  not_repayment: "Not a repayment",
  suggest_again: "Suggest matches again",
  later: "Leave a repayment for later",
  paid_back: "Record a payment back",
  unlink: "Remove a repayment's links",
  set_rest: "Set the rest of a repayment",
  resolve: "Mark resolved",
  reopen: "Reopen",
  undo_recorded: "Undo recorded repayments",
};

type CardLine = { id: string; date: string; title: string; currency: string; amount: number; note?: string };
type CardItem = { action: RepaymentChange["action"]; heading: string; subject: (CardLine & { direction: "in" | "out" }) | null; lines: CardLine[]; notes: string[] };

const cardLine = (row: ChangeRow, amount?: number, note?: string): CardLine => ({
  id: row.id,
  date: row.date.toISOString().slice(0, 10),
  title: row.label || row.description,
  currency: row.currency,
  amount: amount ?? money(toNumber(row.amountIn) || toNumber(row.amountOut)),
  ...(note ? { note } : {}),
});
const linksOf = (state: Snapshot, repaymentId: string) => state.links.filter((link) => link.reimbursementId === repaymentId);

/** One change as the card shows it, from the entries before and after it. */
async function describe(userId: string, change: RepaymentChange, before: Snapshot, after: Snapshot, batch: RepaymentBatch | null): Promise<CardItem> {
  const item: CardItem = { action: change.action, heading: HEADINGS[change.action], subject: null, lines: [], notes: [] };
  const categoryName = async (id: string) => (await prisma.category.findFirst({ where: { userId, id }, select: { name: true } }))?.name ?? "another category";
  if (change.action === "resolve" || change.action === "reopen") {
    const wanted = change.action === "resolve";
    item.lines = change.transactionIds.map((id) => before.rows.get(id) as ChangeRow).filter((row) => !!row.reimbursementResolvedAt !== wanted).map((row) => cardLine(row));
    item.notes.push(wanted ? "Taken off the Reimbursements tab whatever is left; links stay" : "Back on the Reimbursements tab with what is left");
    return item;
  }
  if (change.action === "undo_recorded") {
    item.lines = (await batchIds(userId, change.batchId)).flatMap((id) => {
      const row = before.rows.get(id);
      return row && !after.rows.has(id) ? [cardLine(row)] : [];
    });
    item.notes.push("These entries are deleted and what they paid back is owed again");
    return item;
  }
  const row = before.rows.get(change.transactionId) as ChangeRow;
  const now = after.rows.get(change.transactionId) as ChangeRow;
  item.subject = { ...cardLine(row), direction: toNumber(row.amountIn) > 0 ? "in" : "out" };
  if (change.action === "paid_back") {
    const entry = batch?.entries[0];
    item.heading = `${entry?.sender ?? "Someone"} paid back ${amountText(row.currency, change.amount as number)}`;
    item.notes.push(`Recorded as money in on ${batch?.account.name}, ${change.date}`);
    return item;
  }
  if (change.action === "link") {
    const old = new Map(linksOf(before, row.id).map((link) => [link.expenseId, link.amount]));
    const links = linksOf(after, row.id);
    const states = await expenseStates(userId, links.map((link) => link.expenseId));
    item.lines = links
      .filter((link) => old.get(link.expenseId) !== link.amount)
      .map((link) => {
        const left = states.get(link.expenseId)?.left ?? 0;
        const was = old.get(link.expenseId);
        return cardLine(after.rows.get(link.expenseId) as ChangeRow, link.amount, [was ? `was ${was.toFixed(2)}` : "", left > 0 ? `${left.toFixed(2)} still owed` : ""].filter(Boolean).join(", "));
      });
    const removed = [...old.keys()].filter((id) => !links.some((link) => link.expenseId === id));
    if (removed.length) item.notes.push(`Removes ${plural(removed.length, "earlier link")}: ${removed.slice(0, 3).map((id) => cardLine(before.rows.get(id) as ChangeRow).title).join(", ")}`);
    const kept = links.filter((link) => old.get(link.expenseId) === link.amount).length;
    if (kept) item.notes.push(`Keeps ${plural(kept, "earlier link")}`);
  }
  if (change.action === "unlink") {
    item.lines = linksOf(before, row.id).map((link) => cardLine(before.rows.get(link.expenseId) as ChangeRow, link.amount));
    item.notes.push("What it paid back is owed again");
  }
  const rest = money(toNumber(now.amountIn) - linksOf(after, row.id).reduce((sum, link) => sum + link.amount, 0));
  if ((change.action === "link" || change.action === "set_rest") && rest > 0)
    item.notes.push(`The other ${amountText(now.currency, rest)} ${now.reimbursementRemainderCategoryId ? `counts as ${await categoryName(now.reimbursementRemainderCategoryId)}` : "stays unused"}`);
  if (change.action === "not_repayment") {
    item.notes.push("Fortuna stops suggesting what it pays back");
    if (linksOf(before, row.id).length) item.notes.push("Its links stay");
  }
  if (change.action === "suggest_again") item.notes.push("Fortuna may suggest what it pays back again");
  if (change.action === "later") item.notes.push("Waits under Unused money in on the Reimbursements tab");
  if (now.categoryId !== row.categoryId && change.action !== "set_rest") item.notes.push(now.categoryId ? `Category becomes ${await categoryName(now.categoryId)}` : "Left without a category");
  if (row.reviewStatus !== now.reviewStatus && now.reviewStatus === "reviewed") item.notes.push("Marked reviewed");
  return item;
}

class PreviewRollback extends Error {}

/** propose_repayment_change's card: one or more changes to money that came back. */
export class RepaymentChangeActions implements ActionHandler {
  constructor(private db: PrismaClient) {}

  /** Runs the changes for real in a transaction that is then rolled back, so the card shows exactly what approving does. */
  private async dryRun<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    let result: { value: T } | null = null;
    try {
      await this.db.$transaction(
        (tx) =>
          withTransactionClient(tx, async () => {
            result = { value: await work(tx) };
            throw new PreviewRollback();
          }),
        { timeout: 60_000 },
      );
    } catch (error) {
      if (!(error instanceof PreviewRollback)) throw error;
    }
    return (result as unknown as { value: T }).value;
  }

  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const input = changesInput.parse(raw);
    await withDatabase(this.db, async () => {
      const ids = await Promise.all(input.changes.map((change) => (change.action === "undo_recorded" ? [] : idsOf(userId, change))));
      if (ids.flat().length) await requireOwn(userId, ids.flat());
    });
    // First settle what was left to Fortuna, each change seeing those before it; then
    // describe the settled changes with their entries locked, so card and hash agree.
    const changes = await this.dryRun(async () => {
      const settled: RepaymentChange[] = [];
      for (const change of input.changes) {
        settled.push(await settle(userId, change));
        await apply(userId, settled[settled.length - 1]);
      }
      return settled;
    });
    const { items, hash } = await this.dryRun(async (tx) => {
      const touched = (await Promise.all(changes.map((change) => idsOf(userId, change)))).flat();
      await lockRows(tx, userId, [...new Set(touched)]);
      const hash = snapshotHash(await snapshot(userId, touched));
      const items: CardItem[] = [];
      for (const [index, change] of changes.entries()) {
        const ids = await idsOf(userId, change);
        const before = await snapshot(userId, ids);
        const batch = await apply(userId, change);
        const after = await snapshot(userId, ids);
        if (snapshotHash(before) === snapshotHash(after))
          throw new ChatError(400, `Change ${index + 1} (${change.action}) would change nothing: it is already so. Leave it out.`);
        items.push(await describe(userId, change, before, after, batch));
      }
      return { items, hash };
    });
    const actions = new Set(items.map((item) => item.action));
    const title = items.length === 1 ? items[0].heading : actions.size === 1 && actions.has("link") ? `Link ${items.length} repayments` : `${items.length} repayment changes`;
    return { kind: REPAYMENT_CHANGE_KIND, arguments: json({ kind: input.kind, changes }), preview: json({ title, detail: detailOf(items), items }), stateHash: hash };
  }

  async execute(tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string): Promise<Prisma.InputJsonValue> {
    const { changes } = changesInput.parse(raw);
    const touched = [...new Set((await Promise.all(changes.map((change) => idsOf(userId, change)))).flat())];
    await lockRows(tx, userId, touched);
    if (snapshotHash(await snapshot(userId, touched)) !== expectedHash) throw new StaleAction("Entries changed since the preview");
    const recorded: RepaymentBatch[] = [];
    for (const change of changes) {
      const batch = await apply(userId, change);
      if (batch) recorded.push(batch);
      if (change.action === "undo_recorded") await markRepaymentsUndone(tx, userId, change.batchId);
    }
    return json({
      changes: changes.map((change) => change.action),
      ...(recorded.length ? { repaymentsBlocks: recorded.map(repaymentsBlock) } : {}),
    });
  }
}

/** The card's one line under its title: what the links or the payment add up to. */
function detailOf(items: CardItem[]) {
  const linked = sumBy(items.filter((item) => item.action === "link").flatMap((item) => item.lines), (line) => line.currency, (line) => line.amount);
  const sums = [...linked].map(([currency, { amount, items: count }]) => `${amountText(currency, amount)} linked to ${plural(count, "expense")}`);
  if (sums.length) return sums.join(" · ");
  if (items.length > 1) return [...new Set(items.map((item) => item.heading))].slice(0, 3).join(" · ");
  const [item] = items;
  if (item.subject) return `${item.subject.title}, ${item.subject.date}`;
  return plural(item.lines.length, "entry").replace("entrys", "entries");
}
