import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { EntryError, audit, publicEntry, type EntryActor } from "../transactions/assistant-entries.service";
import { buildSearchWhere } from "../transactions/transaction-search";
import { TransactionService } from "../transactions/transactions.service";
import { isPerson, withUserEdits } from "../transactions/resend-guard";
import { money, toNumber } from "./links.core";
import { linksTouching, replaceLinks, runInTransaction, type Db } from "./links.service";
import {
  type Allocation,
  owedAmount,
  owedFromAnswer,
  reimbursableOf,
  reimbursementLists,
  suggestAllocation,
} from "./reimbursables.core";

/**
 * Reimbursements, simply: an expense is Reimbursable (transactions.reimbursable,
 * with what is owed back, the whole amount unless less, and a free-text note);
 * money in is a Reimbursement (linkage type "reimbursement", the reserved
 * category). Linking a reimbursement to the expenses it pays back is optional
 * (reimbursement_links, always written through links.service replaceLinks
 * inside runInTransaction); Fortuna suggests links but never needs them. Either
 * side can be marked resolved (reimbursement_resolved_at), which takes it off
 * the Reimbursements tab whatever its amounts. Trips keep their own IOUs.
 */

const MAX_SET = 500;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const linkageType = (linkage: unknown) => {
  const type = record(linkage).type;
  return typeof type === "string" ? type : null;
};
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/** Why a transaction can't be reimbursable, or null when it can. */
export function ineligibleReason(row: { amountOut: unknown; linkage: unknown }) {
  if (!(toNumber(row.amountOut) > 0)) return "Only money out can be reimbursable";
  const type = linkageType(row.linkage);
  if (type === "internal") return "An internal transfer can't be reimbursable";
  if (type === "reimbursement") return "A reimbursement can't be reimbursable";
  return null;
}

type Row = Prisma.TransactionGetPayload<{ include: { category: true } }>;

const brief = (row: { id: string; date: Date; description: string; label: string | null }) => ({
  transactionId: row.id,
  date: dayKey(row.date),
  description: row.description,
  label: row.label,
});

const rowView = (row: Row) => ({
  id: row.id,
  date: dayKey(row.date),
  description: row.description,
  label: row.label,
  category: row.category ? { id: row.category.id, name: row.category.name, color: row.category.color, icon: row.category.icon ?? null } : null,
  currency: row.currency,
  accountIdentifier: row.accountIdentifier,
  accountId: row.accountId,
  reviewStatus: row.reviewStatus,
  originalCurrency: row.originalCurrency,
  originalAmount: row.originalAmount === null ? null : money(toNumber(row.originalAmount)),
  sgdAmountStatus: row.sgdAmountStatus,
  sgdAmountSource: row.sgdAmountSource,
  resolvedAt: row.reimbursementResolvedAt ? row.reimbursementResolvedAt.toISOString() : null,
});

// ---------------------------------------------------------------- the tab

type LinkRow = { reimbursementId: string; expenseId: string; amount: number };

/** Saved links touching these rows (staged ones are pending until their import is saved). */
async function savedLinks(userId: string, ids: string[]): Promise<LinkRow[]> {
  if (!ids.length) return [];
  const links = await prisma.reimbursementLink.findMany({
    where: {
      userId,
      reimbursementTransactionId: { not: null },
      expenseTransactionId: { not: null },
      OR: [{ reimbursementTransactionId: { in: ids } }, { expenseTransactionId: { in: ids } }],
    },
    select: { reimbursementTransactionId: true, expenseTransactionId: true, amount: true },
    orderBy: { createdAt: "asc" },
  });
  return links.map((link) => ({
    reimbursementId: link.reimbursementTransactionId as string,
    expenseId: link.expenseTransactionId as string,
    amount: money(toNumber(link.amount)),
  }));
}

/** The other ends of the links, by id, for naming them in the lists. */
async function linkedRows(userId: string, links: LinkRow[]) {
  const ids = [...new Set(links.flatMap((link) => [link.reimbursementId, link.expenseId]))];
  const rows = ids.length
    ? await prisma.transaction.findMany({ where: { userId, id: { in: ids } }, select: { id: true, date: true, description: true, label: true } })
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

export type OverviewQuery = {
  /** Also list resolved rows (newest first), so a resolve can be undone. Default true. */
  resolved?: boolean;
  /** Also suggest links for unused money in. Default true. */
  suggestions?: boolean;
};

/**
 * The Reimbursements tab: Owed to me (reimbursables not fully covered by
 * linked reimbursements) and Unused money in (reimbursements not fully used by
 * their links), each with what is outstanding, and the rows resolved by hand.
 */
export async function overview(userId: string, query: OverviewQuery = {}) {
  const [reimbursables, reimbursements] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId, reimbursable: true, reimbursementResolvedAt: null },
      include: { category: true },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    prisma.transaction.findMany({
      where: { userId, amountIn: { gt: 0 }, linkage: { path: ["type"], equals: "reimbursement" }, reimbursementResolvedAt: null },
      include: { category: true },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
  ]);
  const links = await savedLinks(userId, [...reimbursables, ...reimbursements].map((row) => row.id));
  const lists = reimbursementLists({
    reimbursables: reimbursables.map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
    reimbursements: reimbursements.map((row) => ({ id: row.id, amountIn: toNumber(row.amountIn), resolved: !!(row.linkage as { tripSync?: unknown } | null)?.tripSync })),
    links,
  });
  const names = await linkedRows(userId, links);
  const linkedTo = (id: string, side: "expense" | "reimbursement") =>
    links
      .filter((link) => (side === "expense" ? link.expenseId : link.reimbursementId) === id)
      .map((link) => {
        const other = names.get(side === "expense" ? link.reimbursementId : link.expenseId);
        return other ? { ...brief(other), amount: link.amount } : null;
      })
      .filter((link): link is NonNullable<typeof link> => !!link);

  const byId = new Map([...reimbursables, ...reimbursements].map((row) => [row.id, row]));
  const owed = lists.owed
    .map((line) => {
      const row = byId.get(line.id) as Row;
      return { ...rowView(row), amountOut: money(toNumber(row.amountOut)), note: row.reimbursableNote, ...line, links: linkedTo(row.id, "expense") };
    })
    .reverse();
  const openItems = owed.map((item) => ({ id: item.id, date: item.date, outstanding: item.outstanding, note: item.note }));
  const owedById = new Map(owed.map((item) => [item.id, item]));
  const unused = lists.unused
    .map((line) => {
      const row = byId.get(line.id) as Row;
      const suggestion =
        query.suggestions === false
          ? null
          : suggestAllocation({ date: dayKey(row.date), available: line.outstanding, texts: [row.description, row.label] }, openItems);
      return {
        ...rowView(row),
        ...line,
        links: linkedTo(row.id, "reimbursement"),
        suggestion: suggestion ? suggestionView(suggestion, owedById) : null,
      };
    })
    .reverse();

  return {
    totals: lists.totals,
    owed,
    unused,
    ...(query.resolved === false ? {} : { resolved: await resolvedRows(userId) }),
  };
}

function suggestionView(
  allocation: Allocation & { named: boolean },
  items: Map<string, { date: string; description: string; label: string | null; owed: number; outstanding: number }>,
) {
  return {
    match: allocation.match,
    named: allocation.named,
    links: allocation.links.map((link) => {
      const item = items.get(link.transactionId);
      return {
        transactionId: link.transactionId,
        date: item?.date ?? "",
        description: item?.description ?? "",
        label: item?.label ?? null,
        owed: item?.owed ?? 0,
        outstanding: item?.outstanding ?? 0,
        amount: link.amount,
      };
    }),
    unallocated: allocation.unallocated,
    remainingOnItems: allocation.remainingOnItems,
  };
}

/** Rows marked resolved, newest first: what is left on each as if it were still open. */
async function resolvedRows(userId: string) {
  const rows = await prisma.transaction.findMany({
    where: { userId, reimbursementResolvedAt: { not: null } },
    include: { category: true },
    orderBy: [{ reimbursementResolvedAt: "desc" }, { date: "desc" }],
  });
  const links = await savedLinks(userId, rows.map((row) => row.id));
  const lists = reimbursementLists({
    reimbursables: rows.filter((row) => row.reimbursable).map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
    reimbursements: rows
      .filter((row) => !row.reimbursable)
      .map((row) => ({ id: row.id, amountIn: toNumber(row.amountIn), resolved: false })),
    links,
  });
  const left = new Map([...lists.owed, ...lists.unused].map((line) => [line.id, line.outstanding]));
  return rows.map((row) => ({
    ...rowView(row),
    kind: row.reimbursable ? ("owed" as const) : ("unused" as const),
    amount: money(toNumber(row.reimbursable ? row.reimbursableAmount : row.amountIn)),
    note: row.reimbursableNote,
    outstanding: left.get(row.id) ?? 0,
  }));
}

/**
 * Marks rows resolved (or, with resolved false, open again). Only reimbursables
 * and reimbursements can be resolved; anything else is refused.
 */
export async function resolveReimbursements(userId: string, input: { ids: string[]; resolved?: boolean }, actor: EntryActor) {
  const resolved = input.resolved !== false;
  const ids = [...new Set(input.ids)];
  const rows = await prisma.transaction.findMany({ where: { userId, id: { in: ids } }, include: { category: true } });
  const missing = ids.filter((id) => !rows.some((row) => row.id === id));
  if (missing.length) throw new EntryError(404, "Transaction not found", { missing });
  const wrong = rows.filter((row) => !row.reimbursable && linkageType(row.linkage) !== "reimbursement");
  if (wrong.length)
    throw new EntryError(400, "Only reimbursable expenses and reimbursements can be resolved", { ids: wrong.map((row) => row.id) });
  const now = new Date();
  return runInTransaction(async () => {
    const saved = [];
    for (const row of rows) {
      if (!!row.reimbursementResolvedAt === resolved) {
        saved.push(row);
        continue;
      }
      const after = await prisma.transaction.update({
        where: { id: row.id },
        data: { reimbursementResolvedAt: resolved ? now : null },
        include: { category: true },
      });
      await audit(userId, actor, resolved ? "resolve_reimbursement" : "reopen_reimbursement", row.id, {
        beforeValue: { resolvedAt: row.reimbursementResolvedAt },
        afterValue: { resolvedAt: after.reimbursementResolvedAt },
      });
      saved.push(after);
    }
    return { resolved, transactions: saved.map((row) => withReimbursable(publicEntry(row), row)) };
  });
}

// ---------------------------------------------------------------- marking expenses

export type SearchInput = {
  query?: string;
  dateFrom?: string;
  dateTo?: string;
  /** Account id or statement identifier. */
  account?: string;
  /** Only rows whose category is this id or name. */
  category?: string;
};

function searchWhere(userId: string, search: SearchInput): Prisma.TransactionWhereInput {
  const and: Prisma.TransactionWhereInput[] = [{ userId }, { amountOut: { gt: 0 } }];
  if (search.query?.trim()) and.push(buildSearchWhere(search.query.trim()));
  if (search.dateFrom || search.dateTo)
    and.push({
      date: {
        ...(search.dateFrom ? { gte: new Date(`${search.dateFrom}T00:00:00.000Z`) } : {}),
        ...(search.dateTo ? { lte: new Date(`${search.dateTo}T23:59:59.999Z`) } : {}),
      },
    });
  if (search.account) and.push({ OR: [{ accountIdentifier: search.account }, { accountId: search.account }] });
  if (search.category)
    and.push({ OR: [{ categoryId: search.category }, { category: { name: { equals: search.category, mode: "insensitive" } } }] });
  return { AND: and };
}

async function rowsFor(userId: string, input: { ids?: string[]; search?: SearchInput }) {
  if (input.ids?.length) {
    const unique = [...new Set(input.ids)];
    const rows = await prisma.transaction.findMany({ where: { userId, id: { in: unique } }, include: { category: true } });
    const missing = unique.filter((id) => !rows.some((row) => row.id === id));
    if (missing.length) throw new EntryError(404, "Transaction not found", { missing });
    return rows;
  }
  if (!input.search || !Object.values(input.search).some((value) => typeof value === "string" && value.trim()))
    throw new EntryError(400, "Pass ids, or a search with at least a query, dates, account or category");
  const where = searchWhere(userId, input.search);
  const count = await prisma.transaction.count({ where });
  if (count > MAX_SET) throw new EntryError(400, `The search matches ${count} transactions; narrow it to at most ${MAX_SET}`);
  return prisma.transaction.findMany({ where, include: { category: true }, orderBy: [{ date: "asc" }, { id: "asc" }] });
}

const flagValue = (row: Row) =>
  row.reimbursable ? { amount: money(toNumber(row.reimbursableAmount)), note: row.reimbursableNote, resolvedAt: row.reimbursementResolvedAt } : null;

async function writeFlag(userId: string, row: Row, value: { amount: number; note?: string | null } | null, actor: EntryActor, toolName: string) {
  // Set by the user: a message sent again leaves the entry alone (resend-guard.ts).
  const edited = isPerson(actor) ? { metadata: withUserEdits(row.metadata, ["reimbursable"]) as Prisma.InputJsonValue } : {};
  const saved = await prisma.transaction.update({
    where: { id: row.id },
    data: value
      ? {
          reimbursable: true,
          reimbursableAmount: value.amount,
          ...(value.note !== undefined ? { reimbursableNote: value.note?.trim() || null } : {}),
          ...edited,
        }
      : { reimbursable: false, ...edited },
    include: { category: true },
  });
  await audit(userId, actor, toolName, row.id, { beforeValue: flagValue(row), afterValue: flagValue(saved) });
  return saved;
}

export type SetInput = {
  ids?: string[];
  search?: SearchInput;
  /** What is owed back; the whole amount out when left out (or null). */
  amount?: number | null;
  /** Free text, e.g. who owes it. Left as it is when not given. */
  note?: string | null;
  /** Only list what would change. */
  preview?: boolean;
};

/**
 * Marks transactions reimbursable, by ids or by a search (to mark past
 * spending): owed in full unless an amount is given, with an optional note.
 * Rows that can't be reimbursable (money in, internal transfers,
 * reimbursements, or less than the amount) are skipped and listed. With
 * preview nothing is written.
 */
export async function setReimbursable(userId: string, input: SetInput, actor: EntryActor) {
  const rows = await rowsFor(userId, input);
  const skipped: Array<{ id: string; date: string; description: string; reason: string }> = [];
  const planned: Array<{ row: Row; amount: number }> = [];
  for (const row of rows) {
    const reason =
      ineligibleReason(row) ??
      (owedAmount(toNumber(row.amountOut), input.amount) === null
        ? `The amount owed (${money(toNumber(input.amount)).toFixed(2)}) must be more than 0 and at most the expense (${money(toNumber(row.amountOut)).toFixed(2)})`
        : null);
    if (reason) {
      skipped.push({ id: row.id, date: dayKey(row.date), description: row.label || row.description, reason });
      continue;
    }
    planned.push({ row, amount: owedAmount(toNumber(row.amountOut), input.amount) as number });
  }
  if (input.preview)
    return {
      preview: true,
      matched: planned.map(({ row, amount }) => ({
        id: row.id,
        date: dayKey(row.date),
        description: row.description,
        label: row.label,
        amountOut: money(toNumber(row.amountOut)),
        owed: amount,
        alreadyReimbursable: row.reimbursable,
      })),
      owed: money(planned.reduce((sum, item) => sum + item.amount, 0)),
      skipped,
    };
  if (!planned.length) throw new EntryError(400, skipped[0]?.reason ?? "None of these transactions can be reimbursable", { skipped });
  return runInTransaction(async () => {
    const saved = [];
    for (const item of planned)
      saved.push(await writeFlag(userId, item.row, { amount: item.amount, note: input.note }, actor, "set_reimbursable"));
    return {
      transactions: saved.map((row) => withReimbursable(publicEntry(row), row)),
      owed: money(saved.reduce((sum, row) => sum + toNumber(row.reimbursableAmount), 0)),
      skipped,
    };
  });
}

/** Unmarks transactions; linked reimbursements stay linked. */
export async function clearReimbursable(userId: string, ids: string[], actor: EntryActor) {
  const rows = await rowsFor(userId, { ids });
  return runInTransaction(async () => {
    const saved = [];
    for (const row of rows) saved.push(row.reimbursable ? await writeFlag(userId, row, null, actor, "clear_reimbursable") : row);
    return { transactions: saved.map((row) => withReimbursable(publicEntry(row), row)) };
  });
}

/**
 * Applies the answer to a reimbursable question on an entry, like
 * set_reimbursable: what is owed comes from the chosen option (Full, Half, an
 * amount; "Not shared" clears the flag) and the note from the question's
 * context.person or context.note, when it names one.
 */
export async function answerReimbursable(
  userId: string,
  transactionId: string,
  question: { prompt: string; context?: Record<string, unknown> },
  answers: string[],
  actor: EntryActor,
) {
  const [row] = await rowsFor(userId, { ids: [transactionId] });
  const amountOut = toNumber(row.amountOut);
  const owed = answers.map((answer) => owedFromAnswer(answer, amountOut)).find((item) => item !== null);
  if (owed === undefined || owed === null)
    throw new EntryError(400, "A reimbursable answer is what is owed (Full, Half, 1/3, 50% or an amount) or Not shared", {
      answer: answers[0],
    });
  if (owed === "not_owed") {
    if (row.reimbursable) await clearReimbursable(userId, [transactionId], actor);
    return { applied: true, cleared: true };
  }
  const named = [question.context?.note, question.context?.person].find((value) => typeof value === "string" && value.trim()) as string | undefined;
  const result = await setReimbursable(userId, { ids: [transactionId], amount: owed, ...(named ? { note: named.trim() } : {}) }, actor);
  if (!("transactions" in result)) throw new Error("unreachable: setReimbursable previewed");
  return { applied: true, owed: result.owed, note: result.transactions[0].reimbursable?.note ?? null };
}

const withReimbursable = <T extends object>(entry: T, row: Row) => ({
  ...entry,
  reimbursable: reimbursableOf(row),
  reimbursementResolvedAt: row.reimbursementResolvedAt ? row.reimbursementResolvedAt.toISOString() : null,
});

// ---------------------------------------------------------------- suggested links

type IncomingRow = {
  id: string;
  date: Date;
  description: string;
  label: string | null;
  amountIn: unknown;
  amountOut: unknown;
  linkage: unknown;
};

export type RepaymentProposal = {
  transactionId: string;
  /** What the money in can still pay back. */
  available: number;
  match: Allocation["match"];
  /** The items' notes name a word of the money in's text. */
  named: boolean;
  links: Array<{
    transactionId: string;
    date: string;
    description: string;
    label: string | null;
    note: string | null;
    owed: number;
    outstanding: number;
    amount: number;
  }>;
  unallocated: number;
  remainingOnItems: number;
  /** The money in becomes a Reimbursement when the links are confirmed. */
  marksReimbursement: boolean;
};

/**
 * Suggested links for money in that may be a reimbursement (see
 * suggestAllocation): it is a Reimbursement, or names an open item's note.
 * Nothing is linked until the user confirms. Resolved rows get none.
 */
export async function proposeRepayments(userId: string, rows: IncomingRow[]): Promise<Map<string, RepaymentProposal>> {
  const proposals = new Map<string, RepaymentProposal>();
  const incoming = rows.filter((row) => toNumber(row.amountIn) > 0 && linkageType(row.linkage) !== "internal");
  if (!incoming.length) return proposals;
  const openRows = await prisma.transaction.findMany({
    where: { userId, reimbursable: true, reimbursementResolvedAt: null },
    select: { id: true, date: true, description: true, label: true, reimbursableAmount: true, reimbursableNote: true },
  });
  if (!openRows.length) return proposals;
  const resolved = new Set(
    (
      await prisma.transaction.findMany({
        where: { userId, id: { in: incoming.map((row) => row.id) }, reimbursementResolvedAt: { not: null } },
        select: { id: true },
      })
    ).map((row) => row.id),
  );
  const links = await savedLinks(userId, [...openRows.map((row) => row.id), ...incoming.map((row) => row.id)]);
  const lists = reimbursementLists({
    reimbursables: openRows.map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
    reimbursements: [],
    links,
  });
  const byId = new Map(openRows.map((row) => [row.id, row]));
  const open = lists.owed.map((line) => {
    const row = byId.get(line.id) as (typeof openRows)[number];
    return { id: line.id, date: dayKey(row.date), outstanding: line.outstanding, owed: line.owed, note: row.reimbursableNote };
  });
  if (!open.length) return proposals;

  for (const row of incoming) {
    if (resolved.has(row.id)) continue;
    const used = links.filter((link) => link.reimbursementId === row.id).reduce((sum, link) => sum + link.amount, 0);
    const available = money(toNumber(row.amountIn) - used);
    const suggestion = suggestAllocation({ date: dayKey(row.date), available, texts: [row.description, row.label] }, open);
    if (!suggestion) continue;
    // Plain money in (not marked a Reimbursement) only gets a suggestion when a note names it.
    if (linkageType(row.linkage) !== "reimbursement" && !suggestion.named) continue;
    proposals.set(row.id, {
      transactionId: row.id,
      available,
      match: suggestion.match,
      named: suggestion.named,
      links: suggestion.links.map((link) => {
        const item = open.find((entry) => entry.id === link.transactionId) as (typeof open)[number];
        const source = byId.get(link.transactionId) as (typeof openRows)[number];
        return {
          transactionId: link.transactionId,
          date: item.date,
          description: source.description,
          label: source.label,
          note: item.note,
          owed: item.owed,
          outstanding: item.outstanding,
          amount: link.amount,
        };
      }),
      unallocated: suggestion.unallocated,
      remainingOnItems: suggestion.remainingOnItems,
      marksReimbursement: linkageType(row.linkage) !== "reimbursement",
    });
  }
  return proposals;
}

/** Suggested links for one money-in row (or recent ones), as the review queue shows them. */
export async function listRepaymentProposals(userId: string, query: { transactionId?: string; days?: number } = {}) {
  const since = new Date(Date.now() - (query.days ?? 120) * 86_400_000);
  const rows = await prisma.transaction.findMany({
    where: { userId, amountIn: { gt: 0 }, ...(query.transactionId ? { id: query.transactionId } : { date: { gte: since } }) },
    select: { id: true, date: true, description: true, label: true, amountIn: true, amountOut: true, linkage: true, reviewStatus: true },
    orderBy: { date: "desc" },
  });
  const proposals = await proposeRepayments(userId, rows);
  return {
    proposals: rows
      .filter((row) => proposals.has(row.id))
      .map((row) => ({
        repayment: {
          id: row.id,
          date: dayKey(row.date),
          description: row.description,
          label: row.label,
          amountIn: money(toNumber(row.amountIn)),
          reviewStatus: row.reviewStatus,
        },
        ...(proposals.get(row.id) as RepaymentProposal),
      })),
  };
}

/**
 * Adds links from one reimbursement to expenses, keeping its other links (an
 * expense it already pays back gets the new amount). Marks the money in a
 * Reimbursement first when it isn't one. Through the links service, so caches
 * and limits stay right.
 */
async function addRepaymentLinks(db: Db, userId: string, repaymentId: string, links: Array<{ transactionId: string; amount: number }>) {
  const repayment = await prisma.transaction.findFirst({ where: { id: repaymentId, userId }, select: { id: true, amountIn: true, linkage: true } });
  if (!repayment) throw new EntryError(404, "Reimbursement not found");
  if (!(toNumber(repayment.amountIn) > 0)) throw new EntryError(400, "Only money in can be a reimbursement");
  if (linkageType(repayment.linkage) === "internal") throw new EntryError(400, "An internal transfer can't be a reimbursement");
  if (linkageType(repayment.linkage) !== "reimbursement")
    await TransactionService.updateTransaction(repaymentId, userId, { linkage: { type: "reimbursement" } as never });
  const existing = (await linksTouching(db, userId, [`t:${repaymentId}`])).filter(
    (link) => link.reimbursementTransactionId === repaymentId && !!link.expenseTransactionId,
  );
  const amounts = new Map(existing.map((link) => [link.expenseTransactionId as string, link.amount]));
  for (const link of links) amounts.set(link.transactionId, money(link.amount));
  return replaceLinks(db, userId, {
    subject: { transactionId: repaymentId },
    role: "reimbursement",
    links: [...amounts.entries()].map(([transactionId, amount]) => ({ other: { transactionId }, amount })),
  });
}

/**
 * Confirms a suggestion (or the user's edit of it): links the money in to the
 * expenses it pays back. A partial payment leaves the rest outstanding.
 */
export async function confirmRepayment(
  userId: string,
  input: { transactionId: string; links: Array<{ transactionId: string; amount: number }>; markReviewed?: boolean },
  actor: EntryActor,
) {
  if (!input.links.length) throw new EntryError(400, "Choose at least one expense it pays back");
  return runInTransaction(async (db) => {
    const before = await prisma.transaction.findFirst({ where: { id: input.transactionId, userId }, include: { category: true } });
    if (!before) throw new EntryError(404, "Reimbursement not found");
    const { warnings } = await addRepaymentLinks(db, userId, input.transactionId, input.links);
    const saved = await prisma.transaction.update({
      where: { id: input.transactionId },
      data: input.markReviewed === false ? {} : { reviewStatus: "reviewed", reviewReasons: [], reviewedAt: new Date() },
      include: { category: true },
    });
    await audit(userId, actor, "confirm_reimbursement_links", input.transactionId, {
      beforeValue: publicEntry(before),
      afterValue: { ...publicEntry(saved), links: input.links },
    });
    return { transaction: publicEntry(saved), warnings };
  });
}

/** Removes everything a reimbursement is linked to (the expenses are owed again; it is unused again). */
export async function unlinkRepayment(userId: string, transactionId: string, actor: EntryActor) {
  return runInTransaction(async (db) => {
    const before = await prisma.transaction.findFirst({ where: { id: transactionId, userId }, include: { category: true } });
    if (!before) throw new EntryError(404, "Reimbursement not found");
    const existing = (await linksTouching(db, userId, [`t:${transactionId}`])).filter(
      (link) => link.reimbursementTransactionId === transactionId && !!link.expenseTransactionId,
    );
    await replaceLinks(db, userId, { subject: { transactionId }, role: "reimbursement", links: [] });
    await audit(userId, actor, "unlink_repayment", transactionId, {
      beforeValue: { ...publicEntry(before), links: existing.map((link) => ({ transactionId: link.expenseTransactionId, amount: link.amount })) },
      afterValue: { links: [] },
    });
    return { removed: existing.length };
  });
}
