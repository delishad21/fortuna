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
  type MatchOrder,
  OWED_BY_MAX,
  cleanOwedBy,
  forPayer,
  matchAllocation,
  owedByKey,
  namedItems,
  owedAmount,
  owedFromAnswer,
  reimbursableOf,
  reimbursementLists,
  suggestAllocation,
} from "./reimbursables.core";
import { type CleanShare, type ShareInput, type ShareLine, cleanShares, owedBySummary, scaleShares, shareProgress, singleShare } from "./shares.core";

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

/** A transaction with what the reimbursable views need: its category and its people, in order. */
export const rowInclude = {
  category: true,
  reimbursableShares: { orderBy: [{ position: "asc" }, { id: "asc" }] },
} satisfies Prisma.TransactionInclude;

type Row = Prisma.TransactionGetPayload<{ include: typeof rowInclude }>;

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
  /** The merchant logo or receipt, shown in place of the category icon. */
  imageId: row.imageId,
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
export async function savedLinks(userId: string, ids: string[]): Promise<LinkRow[]> {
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
export async function linkedRows(userId: string, links: LinkRow[]) {
  const ids = [...new Set(links.flatMap((link) => [link.reimbursementId, link.expenseId]))];
  const rows = ids.length
    ? await prisma.transaction.findMany({ where: { userId, id: { in: ids } }, select: { id: true, date: true, description: true, label: true } })
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

type ShareRow = { id: string; name: string | null; amount: unknown; note: string | null };

/**
 * Each reimbursable's people with what they have repaid and have left
 * (shareProgress): its saved links count against the people the repayment
 * names, the rest in order. `names` holds the repayments' description and
 * label (linkedRows).
 */
export function shareLinesOf(
  rows: Array<{ id: string; reimbursableShares: ShareRow[] }>,
  links: LinkRow[],
  names: Map<string, { description: string; label: string | null }>,
): Map<string, ShareLine[]> {
  return new Map(
    rows.map((row) => [
      row.id,
      shareProgress(
        row.reimbursableShares.map((share) => ({ id: share.id, name: share.name, amount: toNumber(share.amount), note: share.note })),
        links
          .filter((link) => link.expenseId === row.id)
          .map((link) => ({ amount: link.amount, texts: [names.get(link.reimbursementId)?.description, names.get(link.reimbursementId)?.label] })),
      ),
    ]),
  );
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
      include: rowInclude,
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    prisma.transaction.findMany({
      where: {
        userId,
        amountIn: { gt: 0 },
        linkage: { path: ["type"], equals: "reimbursement" },
        reimbursementResolvedAt: null,
        // The rest has a category of its own: not unused reimbursement money.
        reimbursementRemainderCategoryId: null,
      },
      include: rowInclude,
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
  const shares = shareLinesOf(reimbursables, links, names);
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
      return {
        ...rowView(row),
        amountOut: money(toNumber(row.amountOut)),
        note: row.reimbursableNote,
        owedBy: row.reimbursableOwedBy,
        ...line,
        /** Who owes it, each with what they owe, have repaid and have left. */
        shares: shares.get(row.id) ?? [],
        links: linkedTo(row.id, "expense"),
      };
    })
    .reverse();
  const openItems = owed.map((item) => ({
    id: item.id,
    date: item.date,
    outstanding: item.outstanding,
    note: item.note,
    owedBy: item.owedBy,
    shares: item.shares,
  }));
  const owedById = new Map(owed.map((item) => [item.id, item]));
  const unused = lists.unused
    .map((line) => {
      const row = byId.get(line.id) as Row;
      const suggestion =
        query.suggestions === false || row.repaymentSuggestionDismissedAt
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
    waiting: await waitingOwed(userId),
    ...(query.resolved === false ? {} : { resolved: await resolvedRows(userId) }),
  };
}

/**
 * What entries waiting for review would add to Owed to you: they are outside
 * the ledger until reviewed (lib/ledger-scope.ts), so the lists leave them out
 * and this says how much is waiting.
 */
async function waitingOwed(userId: string) {
  const rows = await prisma.transaction.findMany({
    where: { userId, reviewStatus: "to_review", reimbursable: true, reimbursementResolvedAt: null },
    select: { id: true, reimbursableAmount: true },
  });
  if (!rows.length) return { count: 0, owed: 0 };
  const lists = reimbursementLists({
    reimbursables: rows.map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
    reimbursements: [],
    links: await savedLinks(userId, rows.map((row) => row.id)),
  });
  return { count: lists.owed.length, owed: lists.totals.owed };
}

function suggestionView(
  allocation: Allocation & { named: boolean },
  items: Map<string, { date: string; description: string; label: string | null; owed: number; outstanding: number; owedBy: string | null }>,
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
        owedBy: item?.owedBy ?? null,
        owed: item?.owed ?? 0,
        outstanding: item?.outstanding ?? 0,
        amount: link.amount,
      };
    }),
    unallocated: allocation.unallocated,
    remainingOnItems: allocation.remainingOnItems,
  };
}

/**
 * Rows marked resolved, newest first: what is left on each as if it were still
 * open. Then Reimbursements whose rest was given a category (kind "rest", with
 * restCategory), so that can be undone too.
 */
async function resolvedRows(userId: string) {
  const [resolvedOnly, withRest] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId, reimbursementResolvedAt: { not: null } },
      include: { ...rowInclude, reimbursementRemainderCategory: true },
      orderBy: [{ reimbursementResolvedAt: "desc" }, { date: "desc" }],
    }),
    prisma.transaction.findMany({
      where: { userId, reimbursementResolvedAt: null, reimbursementRemainderCategoryId: { not: null } },
      include: { ...rowInclude, reimbursementRemainderCategory: true },
      orderBy: [{ updatedAt: "desc" }, { date: "desc" }],
    }),
  ]);
  const rows = [...resolvedOnly, ...withRest];
  const links = await savedLinks(userId, rows.map((row) => row.id));
  const lists = reimbursementLists({
    reimbursables: rows.filter((row) => row.reimbursable).map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
    reimbursements: rows
      .filter((row) => !row.reimbursable)
      .map((row) => ({ id: row.id, amountIn: toNumber(row.amountIn), resolved: false })),
    links,
  });
  const left = new Map([...lists.owed, ...lists.unused].map((line) => [line.id, line.outstanding]));
  const shares = shareLinesOf(rows.filter((row) => row.reimbursable), links, await linkedRows(userId, links));
  return rows.map((row) => ({
    ...rowView(row),
    kind: row.reimbursable ? ("owed" as const) : row.reimbursementResolvedAt ? ("unused" as const) : ("rest" as const),
    amount: money(toNumber(row.reimbursable ? row.reimbursableAmount : row.amountIn)),
    note: row.reimbursableNote,
    owedBy: row.reimbursableOwedBy,
    ...(row.reimbursable ? { shares: shares.get(row.id) ?? [] } : {}),
    outstanding: left.get(row.id) ?? 0,
    restCategory: row.reimbursementRemainderCategory
      ? { id: row.reimbursementRemainderCategory.id, name: row.reimbursementRemainderCategory.name, color: row.reimbursementRemainderCategory.color }
      : null,
  }));
}

/**
 * Marks rows resolved (or, with resolved false, open again). Only reimbursables
 * and reimbursements can be resolved; anything else is refused.
 */
export async function resolveReimbursements(userId: string, input: { ids: string[]; resolved?: boolean }, actor: EntryActor) {
  const resolved = input.resolved !== false;
  const ids = [...new Set(input.ids)];
  const rows = await prisma.transaction.findMany({ where: { userId, id: { in: ids } }, include: rowInclude });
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
        include: rowInclude,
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
    const rows = await prisma.transaction.findMany({ where: { userId, id: { in: unique } }, include: rowInclude });
    const missing = unique.filter((id) => !rows.some((row) => row.id === id));
    if (missing.length) throw new EntryError(404, "Transaction not found", { missing });
    return rows;
  }
  if (!input.search || !Object.values(input.search).some((value) => typeof value === "string" && value.trim()))
    throw new EntryError(400, "Pass ids, or a search with at least a query, dates, account or category");
  const where = searchWhere(userId, input.search);
  const count = await prisma.transaction.count({ where });
  if (count > MAX_SET) throw new EntryError(400, `The search matches ${count} transactions; narrow it to at most ${MAX_SET}`);
  return prisma.transaction.findMany({ where, include: rowInclude, orderBy: [{ date: "asc" }, { id: "asc" }] });
}

const sharesOf = (row: Row): CleanShare[] =>
  row.reimbursable
    ? row.reimbursableShares.map((share) => ({ name: share.name, amount: money(toNumber(share.amount)), note: share.note }))
    : [];

const flagValue = (row: Row) =>
  row.reimbursable
    ? {
        amount: money(toNumber(row.reimbursableAmount)),
        note: row.reimbursableNote,
        owedBy: row.reimbursableOwedBy,
        shares: sharesOf(row),
        resolvedAt: row.reimbursementResolvedAt,
      }
    : null;

const sameShares = (a: CleanShare[], b: CleanShare[]) =>
  a.length === b.length &&
  a.every((share, index) => share.name === b[index].name && money(share.amount) === money(b[index].amount) && (share.note ?? null) === (b[index].note ?? null));

/**
 * Saves an expense's people: its shares replaced by these, in order. The
 * caller then writes their sum and names on the transaction (the trigger
 * finds them in step and leaves them). Pass the transaction client when
 * outside the request's database context.
 */
export async function writeShares(
  db: Pick<Db, "reimbursableShare">,
  userId: string,
  transactionId: string,
  shares: CleanShare[],
) {
  await db.reimbursableShare.deleteMany({ where: { transactionId } });
  await db.reimbursableShare.createMany({
    data: shares.map((share, position) => ({ userId, transactionId, position, name: share.name, amount: share.amount, note: share.note })),
  });
}

async function writeFlag(
  userId: string,
  row: Row,
  value: { shares?: CleanShare[]; note?: string | null } | null,
  actor: EntryActor,
  toolName: string,
) {
  // Set by the user: a message sent again leaves the entry alone (resend-guard.ts).
  const edited = isPerson(actor) ? { metadata: withUserEdits(row.metadata, ["reimbursable"]) as Prisma.InputJsonValue } : {};
  const shares = value?.shares;
  if (shares) await writeShares(prisma, userId, row.id, shares);
  const saved = await prisma.transaction.update({
    where: { id: row.id },
    data: value
      ? {
          reimbursable: true,
          ...(shares
            ? {
                reimbursableAmount: money(shares.reduce((sum, share) => sum + Math.round(share.amount * 100), 0) / 100),
                reimbursableOwedBy: owedBySummary(shares),
              }
            : {}),
          ...(value.note !== undefined ? { reimbursableNote: value.note?.trim() || null } : {}),
          ...edited,
        }
      : { reimbursable: false, ...edited },
    include: rowInclude,
  });
  await audit(userId, actor, toolName, row.id, { beforeValue: flagValue(row), afterValue: flagValue(saved) });
  return saved;
}

export type SetInput = {
  ids?: string[];
  search?: SearchInput;
  /** What is owed back; the whole amount out when left out (or null). Not with shares. */
  amount?: number | null;
  /** Free text about it. Left as it is when not given. */
  note?: string | null;
  /**
   * Who owes it, by name (optional), for one person. Left as it is when not
   * given (several people keep their parts, scaled to a new amount); null or
   * "" clears it. Not with shares.
   */
  owedBy?: string | null;
  /** Several people, each with what they owe (and a note): what is owed is their sum. */
  shares?: ShareInput[];
  /** Only list what would change. */
  preview?: boolean;
};

/**
 * The people a plain amount and owed-by make on a row: owedBy left out (or
 * the names it already has, as an older app sends them back) keeps its
 * people, each scaled to the new amount; a name makes that one person owe
 * it all; null makes it no one in particular.
 */
function plainShares(row: Row, amount: number, owedBy: string | null | undefined): CleanShare[] {
  const current = sharesOf(row);
  const keep =
    owedBy === undefined ||
    (current.length > 1 && owedBy !== null && owedByKey(owedBy) === owedByKey(row.reimbursableOwedBy ?? ""));
  return keep ? scaleShares(current, amount) : [singleShare(amount, owedBy, current.length === 1 ? current[0].note : null)];
}

/** Names as already spelled: each share takes the spelling in use (spelledAsBefore). */
async function spelledShares(userId: string, shares: CleanShare[]) {
  const out: CleanShare[] = [];
  for (const share of shares) out.push({ ...share, name: await spelledAsBefore(userId, share.name) });
  return out;
}

/** A row as a preview lists it: what would be owed, and by whom. */
const plannedRow = (row: Row, amount: number, shares: CleanShare[]) => ({
  id: row.id,
  date: dayKey(row.date),
  description: row.description,
  label: row.label,
  amountOut: money(toNumber(row.amountOut)),
  owed: amount,
  owedBy: owedBySummary(shares),
  shares: shares.map((share) => ({ name: share.name, owed: share.amount, note: share.note })),
  already: row.reimbursable,
});
const skippedRow = (row: Row, reason: string) => ({ id: row.id, date: dayKey(row.date), description: row.label || row.description, reason });

/** The ids a search matches (or these ids, checked to be the user's), as setReimbursable finds them. */
export async function reimbursableTargets(userId: string, input: { ids?: string[]; search?: SearchInput }) {
  return (await rowsFor(userId, input)).map((row) => row.id);
}

/**
 * Marks transactions reimbursable, by ids or by a search (to mark past
 * spending): owed in full unless an amount is given, by one person (owedBy)
 * or several (shares, each with what they owe), with an optional note.
 * Rows that can't be reimbursable (money in, internal transfers,
 * reimbursements, or less than the amount) are skipped and listed. With
 * preview nothing is written.
 */
export async function setReimbursable(userId: string, input: SetInput, actor: EntryActor) {
  if (input.shares && ((input.amount !== undefined && input.amount !== null) || input.owedBy !== undefined))
    throw new EntryError(400, "Pass shares, or amount and owedBy, not both");
  const given = input.shares ? cleanShares(input.shares) : null;
  if (given && !given.ok) throw new EntryError(400, given.error);
  const rows = await rowsFor(userId, input);
  const owedBy = await spelledAsBefore(userId, cleanOwedBy(input.owedBy));
  const people = given?.ok ? await spelledShares(userId, given.shares) : null;
  const wanted = given?.ok ? given.total : input.amount;
  const skipped: Array<{ id: string; date: string; description: string; reason: string }> = [];
  const planned: Array<{ row: Row; amount: number; shares: CleanShare[] }> = [];
  for (const row of rows) {
    const reason =
      ineligibleReason(row) ??
      (owedAmount(toNumber(row.amountOut), wanted) === null
        ? `The amount owed (${money(toNumber(wanted)).toFixed(2)}) must be more than 0 and at most the expense (${money(toNumber(row.amountOut)).toFixed(2)})`
        : null);
    if (reason) {
      skipped.push(skippedRow(row, reason));
      continue;
    }
    const amount = owedAmount(toNumber(row.amountOut), wanted) as number;
    planned.push({ row, amount, shares: people ?? plainShares(row, amount, owedBy) });
  }
  if (input.preview)
    return {
      preview: true,
      matched: planned.map(({ row, amount, shares }) => plannedRow(row, amount, shares)),
      owed: money(planned.reduce((sum, item) => sum + item.amount, 0)),
      skipped,
    };
  if (!planned.length) throw new EntryError(400, skipped[0]?.reason ?? "None of these transactions can be reimbursable", { skipped });
  return runInTransaction(async () => {
    const saved = [];
    for (const item of planned)
      saved.push(
        await writeFlag(
          userId,
          item.row,
          { shares: item.row.reimbursable && sameShares(sharesOf(item.row), item.shares) ? undefined : item.shares, note: input.note },
          actor,
          "set_reimbursable",
        ),
      );
    return {
      transactions: saved.map((row) => withReimbursable(publicEntry(row), row)),
      owed: money(saved.reduce((sum, row) => sum + toNumber(row.reimbursableAmount), 0)),
      skipped,
    };
  });
}

/** What clearReimbursable would unmark; nothing is written. */
export async function previewClear(userId: string, ids: string[]) {
  const rows = await rowsFor(userId, { ids });
  return {
    matched: rows.filter((row) => row.reimbursable).map((row) => plannedRow(row, 0, [])),
    skipped: rows.filter((row) => !row.reimbursable).map((row) => skippedRow(row, "Not reimbursable")),
  };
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

// ---------------------------------------------------------------- who owes it

/** The key a share's name matches by, in SQL: as owedByKey (case and spacing don't matter). */
const SHARE_KEY_SQL = Prisma.sql`lower(regexp_replace(btrim("s"."name"), '[[:space:]]+', ' ', 'g'))`;

/** The name already used for who owes something that this text is, as spelled there (case and spacing don't matter); null when it's none of them. */
export async function usedOwedBy(userId: string, text: string | null | undefined): Promise<string | null> {
  if (!text?.trim()) return null;
  const used = await prisma.$queryRaw<Array<{ name: string }>>`
    SELECT "s"."name" AS "name"
    FROM "reimbursable_shares" AS "s"
    WHERE "s"."user_id" = ${userId} AND ${SHARE_KEY_SQL} = ${owedByKey(text)}
    ORDER BY "s"."updated_at" DESC
    LIMIT 1`;
  return used[0]?.name ?? null;
}

/**
 * The spelling already in use for a name (names match without regard to case
 * or spacing), so "madeline" joins "Madeline"; the name as given when new.
 */
async function spelledAsBefore<T extends string | null | undefined>(userId: string, name: T): Promise<T> {
  return ((await usedOwedBy(userId, name)) ?? name) as T;
}

/**
 * The names already used for who owes what, most recently used first, with
 * how many items each is on (open or not), for suggestions.
 */
export async function owedByNames(userId: string, limit = 50) {
  const rows = await prisma.$queryRaw<Array<{ name: string; items: number; open: number; lastUsed: Date }>>`
    SELECT
      (array_agg("s"."name" ORDER BY "t"."updated_at" DESC))[1] AS "name",
      count(DISTINCT "t"."id")::int AS "items",
      count(DISTINCT "t"."id") FILTER (WHERE "t"."reimbursement_resolved_at" IS NULL)::int AS "open",
      max("t"."updated_at") AS "lastUsed"
    FROM "reimbursable_shares" AS "s"
    JOIN "transactions" AS "t" ON "t"."id" = "s"."transaction_id"
    WHERE "s"."user_id" = ${userId} AND "t"."reimbursable" AND "s"."name" IS NOT NULL
    GROUP BY ${SHARE_KEY_SQL}
    ORDER BY max("t"."updated_at") DESC, count(DISTINCT "t"."id") DESC
    LIMIT ${limit}`;
  return { names: rows.map((row) => ({ name: row.name, items: row.items, open: row.open, lastUsed: row.lastUsed.toISOString() })) };
}

/** Which rows setOwedBy changes: reimbursable, and owed by at most one person. */
async function planOwedBy(userId: string, input: { ids: string[]; owedBy: string | null }) {
  const rows = await rowsFor(userId, { ids: input.ids });
  const owedBy = await spelledAsBefore(userId, cleanOwedBy(input.owedBy) ?? null);
  const skipped = [
    ...rows.filter((row) => !row.reimbursable).map((row) => skippedRow(row, "Not reimbursable")),
    ...rows.filter((row) => row.reimbursable && row.reimbursableShares.length > 1).map((row) => skippedRow(row, "Owed by several people; edit it to change who")),
  ];
  const planned = rows
    .filter((row) => row.reimbursable && row.reimbursableShares.length <= 1)
    .map((row) => ({ row, shares: [singleShare(toNumber(row.reimbursableAmount), owedBy, sharesOf(row)[0]?.note ?? null)] }));
  return { owedBy, planned, skipped };
}

/** What setOwedBy would change; nothing is written. */
export async function previewOwedBy(userId: string, input: { ids: string[]; owedBy: string | null }) {
  const { owedBy, planned, skipped } = await planOwedBy(userId, input);
  return { owedBy, matched: planned.map(({ row, shares }) => plannedRow(row, shares[0].amount, shares)), skipped };
}

/**
 * Sets (or with null, clears) who owes these reimbursable expenses, one
 * person owing what each owes now, leaving the note as it is. Rows that
 * aren't reimbursable, or are owed by several people (edit those one by
 * one), are skipped and listed.
 */
export async function setOwedBy(userId: string, input: { ids: string[]; owedBy: string | null }, actor: EntryActor) {
  const { owedBy, planned, skipped } = await planOwedBy(userId, input);
  if (!planned.length) throw new EntryError(400, skipped[0]?.reason === "Not reimbursable" ? "None of these is reimbursable" : skipped[0]?.reason ?? "Nothing to change", { skipped });
  return runInTransaction(async () => {
    const saved = [];
    for (const { row, shares } of planned)
      saved.push(row.reimbursableOwedBy === owedBy ? row : await writeFlag(userId, row, { shares }, actor, "set_reimbursable_owed_by"));
    return { owedBy, transactions: saved.map((row) => withReimbursable(publicEntry(row), row)), skipped };
  });
}

export type RenameOwedByInput = {
  /** The person's name now, in any spelling. */
  from: string;
  /** The new name. A name someone already has merges the two people. */
  to: string;
  /** Only say what would change. */
  preview?: boolean;
};

/**
 * Renames a person in Owed by: every entry they owe part of (case and
 * spacing don't matter, resolved ones too) names them `to`, one audit entry
 * each. When `to` is already another person's name, in any spelling, the two
 * are merged under that person's spelling (`merged` names them and how many
 * entries they had); on an entry both owe part of, their two parts become
 * one. A new spelling of the same name ("madeline" to "Madeline") is a
 * rename. Refuses an empty name or one over 80 characters. With preview
 * nothing is written.
 */
export async function renameOwedBy(userId: string, input: RenameOwedByInput, actor: EntryActor) {
  const fromName = (input.from ?? "").replace(/\s+/g, " ").trim();
  const toName = (input.to ?? "").replace(/\s+/g, " ").trim();
  if (!fromName) throw new EntryError(400, "Choose the person to rename");
  if (!toName) throw new EntryError(400, "Enter a name");
  if (toName.length > OWED_BY_MAX) throw new EntryError(400, `A name is at most ${OWED_BY_MAX} characters`);
  const fromKey = owedByKey(fromName);
  const toKey = owedByKey(toName);
  const named = await prisma.$queryRaw<Array<{ transactionId: string; name: string }>>`
    SELECT "s"."transaction_id" AS "transactionId", "s"."name"
    FROM "reimbursable_shares" AS "s"
    JOIN "transactions" AS "t" ON "t"."id" = "s"."transaction_id"
    WHERE "s"."user_id" = ${userId} AND ${SHARE_KEY_SQL} = ${fromKey}
    ORDER BY "t"."date" ASC, "t"."id" ASC`;
  const ids = [...new Set(named.map((row) => row.transactionId))];
  if (!ids.length) throw new EntryError(404, `No entries are owed by ${fromName}`);
  // Another person with the new name: merge into them, under their spelling.
  const existing =
    toKey === fromKey
      ? []
      : await prisma.$queryRaw<Array<{ name: string; items: number }>>`
          SELECT (array_agg("s"."name" ORDER BY "t"."updated_at" DESC))[1] AS "name", count(DISTINCT "t"."id")::int AS "items"
          FROM "reimbursable_shares" AS "s"
          JOIN "transactions" AS "t" ON "t"."id" = "s"."transaction_id"
          WHERE "s"."user_id" = ${userId} AND ${SHARE_KEY_SQL} = ${toKey}`;
  const into = existing[0]?.items ? existing[0] : null;
  const owedBy = into ? into.name : toName;
  const result = {
    from: named[named.length - 1].name,
    to: owedBy,
    merged: into ? { name: into.name, items: into.items } : null,
    items: ids.length,
  };
  const rows = await prisma.transaction.findMany({ where: { userId, id: { in: ids } }, include: rowInclude, orderBy: [{ date: "asc" }, { id: "asc" }] });
  const renamed = (row: Row) => {
    const shares: CleanShare[] = [];
    for (const share of sharesOf(row)) {
      const key = share.name ? owedByKey(share.name) : "";
      const name = key === fromKey || key === toKey ? owedBy : share.name;
      const same = name ? shares.find((other) => other.name && owedByKey(other.name) === owedByKey(name)) : undefined;
      if (same) {
        same.amount = money(same.amount + share.amount);
        same.note = [same.note, share.note].filter(Boolean).join("; ") || null;
      } else shares.push({ ...share, name });
    }
    return shares;
  };
  const changing = rows.filter((row) => !sameShares(sharesOf(row), renamed(row)));
  if (input.preview) return { ...result, preview: true, updated: changing.length };
  return runInTransaction(async () => {
    for (const row of changing) {
      const shares = renamed(row);
      // Set by the user: a message sent again leaves it alone (resend-guard.ts), as in writeFlag.
      const edited = isPerson(actor) ? { metadata: withUserEdits(row.metadata, ["reimbursable"]) as Prisma.InputJsonValue } : {};
      await writeShares(prisma, userId, row.id, shares);
      await prisma.transaction.update({ where: { id: row.id }, data: { reimbursableOwedBy: owedBySummary(shares), ...edited } });
      await audit(userId, actor, "rename_reimbursable_owed_by", row.id, {
        beforeValue: { owedBy: row.reimbursableOwedBy },
        afterValue: { owedBy: owedBySummary(shares), ...(into ? { mergedInto: into.name } : {}) },
      });
    }
    return { ...result, preview: false, updated: changing.length };
  });
}

/**
 * Applies the answer to a reimbursable question on an entry, like
 * set_reimbursable: what is owed comes from the chosen option (Full, Half, an
 * amount; "Not shared" clears the flag), who owes it from the question's
 * context.person (or context.owedBy) and the note from context.note.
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
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  const person = text(question.context?.person) ?? text(question.context?.owedBy);
  const note = text(question.context?.note);
  const result = await setReimbursable(
    userId,
    { ids: [transactionId], amount: owed, ...(note ? { note } : {}), ...(person ? { owedBy: person } : {}) },
    actor,
  );
  if (!("transactions" in result)) throw new Error("unreachable: setReimbursable previewed");
  const flag = result.transactions[0].reimbursable;
  return { applied: true, owed: result.owed, note: flag?.note ?? null, owedBy: flag?.owedBy ?? null };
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
  repaymentSuggestionDismissedAt?: Date | null;
  reimbursementRemainderCategoryId?: string | null;
  reimbursementResolvedAt?: Date | null;
};

type ProposalLink = {
  transactionId: string;
  date: string;
  description: string;
  label: string | null;
  note: string | null;
  owedBy: string | null;
  owed: number;
  outstanding: number;
  amount: number;
};

export type RepaymentProposal = {
  transactionId: string;
  /** The money in. */
  amountIn: number;
  /** What the money in can still pay back. */
  available: number;
  /** How the items were chosen (the matching order used). */
  match: Allocation["match"];
  /** The items' notes name a word of the money in's text. */
  named: boolean;
  links: ProposalLink[];
  /** What the links add up to. */
  total: number;
  unallocated: number;
  remainingOnItems: number;
  /** The money in becomes a Reimbursement when the links are confirmed. */
  marksReimbursement: boolean;
};

type OpenOwed = {
  id: string;
  date: string;
  outstanding: number;
  owed: number;
  note: string | null;
  owedBy: string | null;
  /** Who owes it, each with what they have left. */
  shares: ShareLine[];
  description: string;
  label: string | null;
};

/**
 * Reimbursables still owed something (not resolved), oldest first, with what
 * is outstanding after their saved links, and the saved links touching them
 * and `alsoIds`.
 */
async function openOwedItems(userId: string, alsoIds: string[] = []) {
  const openRows = await prisma.transaction.findMany({
    where: { userId, reimbursable: true, reimbursementResolvedAt: null },
    select: {
      id: true,
      date: true,
      description: true,
      label: true,
      reimbursableAmount: true,
      reimbursableNote: true,
      reimbursableOwedBy: true,
      reimbursableShares: { orderBy: [{ position: "asc" }, { id: "asc" }] },
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const links = await savedLinks(userId, [...openRows.map((row) => row.id), ...alsoIds]);
  const shares = shareLinesOf(openRows, links, await linkedRows(userId, links));
  const lists = reimbursementLists({
    reimbursables: openRows.map((row) => ({ id: row.id, owed: toNumber(row.reimbursableAmount), resolved: false })),
    reimbursements: [],
    links,
  });
  const byId = new Map(openRows.map((row) => [row.id, row]));
  const open: OpenOwed[] = lists.owed.map((line) => {
    const row = byId.get(line.id) as (typeof openRows)[number];
    return {
      id: line.id,
      date: dayKey(row.date),
      outstanding: line.outstanding,
      owed: line.owed,
      note: row.reimbursableNote,
      owedBy: row.reimbursableOwedBy,
      shares: shares.get(line.id) ?? [],
      description: row.description,
      label: row.label,
    };
  });
  return { open, links };
}

const usedBy = (links: LinkRow[], repaymentId: string) =>
  money(links.filter((link) => link.reimbursementId === repaymentId).reduce((sum, link) => sum + link.amount, 0));

function proposalLinks(allocation: Allocation, open: OpenOwed[]): ProposalLink[] {
  const byId = new Map(open.map((item) => [item.id, item]));
  return allocation.links.map((link) => {
    const item = byId.get(link.transactionId) as OpenOwed;
    return {
      transactionId: link.transactionId,
      date: item.date,
      description: item.description,
      label: item.label,
      note: item.note,
      owedBy: item.owedBy,
      owed: item.owed,
      outstanding: item.outstanding,
      amount: link.amount,
    };
  });
}

/**
 * Suggested links for money in that may be a reimbursement (see
 * suggestAllocation): it is a Reimbursement, or names an open item's note.
 * Nothing is linked until the user confirms. Rows marked resolved, dismissed
 * ("Not a repayment") or whose rest already has a category get none.
 */
export async function proposeRepayments(userId: string, rows: IncomingRow[]): Promise<Map<string, RepaymentProposal>> {
  const proposals = new Map<string, RepaymentProposal>();
  const incoming = rows.filter(
    (row) =>
      toNumber(row.amountIn) > 0 &&
      linkageType(row.linkage) !== "internal" &&
      !row.repaymentSuggestionDismissedAt &&
      !row.reimbursementRemainderCategoryId &&
      !row.reimbursementResolvedAt,
  );
  if (!incoming.length) return proposals;
  const { open, links } = await openOwedItems(userId, incoming.map((row) => row.id));
  if (!open.length) return proposals;

  for (const row of incoming) {
    const amountIn = money(toNumber(row.amountIn));
    const available = money(amountIn - usedBy(links, row.id));
    const suggestion = suggestAllocation({ date: dayKey(row.date), available, texts: [row.description, row.label] }, open);
    if (!suggestion) continue;
    // Plain money in (not marked a Reimbursement) only gets a suggestion when a note names it.
    if (linkageType(row.linkage) !== "reimbursement" && !suggestion.named) continue;
    proposals.set(row.id, {
      transactionId: row.id,
      amountIn,
      available,
      match: suggestion.match,
      named: suggestion.named,
      links: proposalLinks(suggestion, open),
      total: money(suggestion.links.reduce((sum, link) => sum + link.amount, 0)),
      unallocated: suggestion.unallocated,
      remainingOnItems: suggestion.remainingOnItems,
      marksReimbursement: linkageType(row.linkage) !== "reimbursement",
    });
  }
  return proposals;
}

const incomingSelect = {
  id: true,
  date: true,
  description: true,
  label: true,
  amountIn: true,
  amountOut: true,
  linkage: true,
  reviewStatus: true,
  repaymentSuggestionDismissedAt: true,
  reimbursementRemainderCategoryId: true,
  reimbursementResolvedAt: true,
} as const;

/** Suggested links for one money-in row (or recent ones), as the review queue shows them. */
export async function listRepaymentProposals(userId: string, query: { transactionId?: string; days?: number } = {}) {
  const since = new Date(Date.now() - (query.days ?? 120) * 86_400_000);
  const rows = await prisma.transaction.findMany({
    where: { userId, amountIn: { gt: 0 }, ...(query.transactionId ? { id: query.transactionId } : { date: { gte: since } }) },
    select: incomingSelect,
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

export type MatchQuery = {
  transactionId: string;
  /** oldest_first (default), date_range (with dateFrom/dateTo) or closest_total. */
  order?: MatchOrder;
  dateFrom?: string;
  dateTo?: string;
  /** named: only items whose note or Owed by names the payer (the default when any do); all: every open item. */
  scope?: "named" | "all";
};

/**
 * Full matching for one money in, for the Reimbursements tab: every open item
 * dated on or before it (those its note names, or all), with the amount the
 * chosen order puts on each (0 when not chosen), and the totals. Nothing is
 * saved; confirm the user's choice with confirmRepayment.
 */
export async function matchRepayment(userId: string, query: MatchQuery) {
  const row = await prisma.transaction.findFirst({ where: { userId, id: query.transactionId }, select: incomingSelect });
  if (!row) throw new EntryError(404, "Transaction not found");
  if (!(toNumber(row.amountIn) > 0)) throw new EntryError(400, "Only money in can pay items back");
  const { open, links } = await openOwedItems(userId, [row.id]);
  const date = dayKey(row.date);
  const before = open.filter((item) => item.date <= date);
  const named = forPayer([row.description, row.label], namedItems([row.description, row.label], before));
  const scope = query.scope ?? (named.length ? "named" : "all");
  const candidates = scope === "named" ? named : before;
  const amountIn = money(toNumber(row.amountIn));
  const available = money(amountIn - usedBy(links, row.id));
  const order = query.order ?? "oldest_first";
  const allocation = matchAllocation(order, available, candidates, { repaymentDate: date, dateFrom: query.dateFrom, dateTo: query.dateTo });
  const chosen = new Map(allocation.links.map((link) => [link.transactionId, link.amount]));
  const namedIds = new Set(named.map((item) => item.id));
  return {
    repayment: { id: row.id, date, description: row.description, label: row.label, amountIn },
    available,
    order,
    match: allocation.match,
    scope,
    namedCount: named.length,
    candidates: candidates.map((item) => ({
      transactionId: item.id,
      date: item.date,
      description: item.description,
      label: item.label,
      note: item.note,
      owedBy: item.owedBy,
      shares: item.shares,
      owed: item.owed,
      outstanding: item.outstanding,
      named: namedIds.has(item.id),
      amount: chosen.get(item.id) ?? 0,
    })),
    links: proposalLinks(allocation, candidates),
    total: money(allocation.links.reduce((sum, link) => sum + link.amount, 0)),
    unallocated: allocation.unallocated,
    remainingOnItems: allocation.remainingOnItems,
  };
}

/** Marks money in a Reimbursement when it isn't one; refuses what can't be. */
async function ensureReimbursement(userId: string, repaymentId: string) {
  const repayment = await prisma.transaction.findFirst({ where: { id: repaymentId, userId }, select: { id: true, amountIn: true, linkage: true } });
  if (!repayment) throw new EntryError(404, "Reimbursement not found");
  if (!(toNumber(repayment.amountIn) > 0)) throw new EntryError(400, "Only money in can be a reimbursement");
  if (linkageType(repayment.linkage) === "internal") throw new EntryError(400, "An internal transfer can't be a reimbursement");
  if (linkageType(repayment.linkage) === "reimbursement") return false;
  await TransactionService.updateTransaction(repaymentId, userId, { linkage: { type: "reimbursement" } as never });
  return true;
}

/**
 * Adds links from one reimbursement to expenses, keeping its other links (an
 * expense it already pays back gets the new amount), or with replace, makes
 * these its only links. Marks the money in a Reimbursement first when it isn't
 * one. Through the links service, so caches and limits stay right.
 */
async function addRepaymentLinks(
  db: Db,
  userId: string,
  repaymentId: string,
  links: Array<{ transactionId: string; amount: number }>,
  replace = false,
) {
  await ensureReimbursement(userId, repaymentId);
  const existing = replace
    ? []
    : (await linksTouching(db, userId, [`t:${repaymentId}`])).filter(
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

/** A category the rest of a reimbursement can be: the user's own, not Reimbursement. */
async function remainderCategory(userId: string, categoryId: string) {
  const category = await prisma.category.findFirst({ where: { userId, id: categoryId } });
  if (!category) throw new EntryError(400, "Unknown category for the rest");
  if (category.name === "Reimbursement") throw new EntryError(400, "The rest of a reimbursement can't be a Reimbursement; leave it unused instead");
  return category;
}

/** The person's edits a message sent again must keep (resend-guard.ts). */
const personEdits = (actor: EntryActor, metadata: unknown, fields: Array<"category" | "linkage">) =>
  isPerson(actor) ? { metadata: withUserEdits(metadata, fields) as Prisma.InputJsonValue } : {};

const reviewed = () => ({ reviewStatus: "reviewed", reviewReasons: [], reviewedAt: new Date() });

/**
 * Confirms a suggestion (or the user's edit of it): links the money in to the
 * expenses it pays back (with replace, these become its only links). A partial
 * payment leaves the rest of an item outstanding. When the links use less than
 * came in, remainderCategoryId says what the rest is (Income, Transfer,
 * Internal…), so it isn't unused reimbursement money; undo with setRemainder.
 */
export async function confirmRepayment(
  userId: string,
  input: {
    transactionId: string;
    links: Array<{ transactionId: string; amount: number }>;
    markReviewed?: boolean;
    replace?: boolean;
    remainderCategoryId?: string | null;
  },
  actor: EntryActor,
) {
  if (!input.links.length) throw new EntryError(400, "Choose at least one expense it pays back");
  const rest = input.remainderCategoryId ? await remainderCategory(userId, input.remainderCategoryId) : null;
  return runInTransaction(async (db) => {
    const before = await prisma.transaction.findFirst({ where: { id: input.transactionId, userId }, include: { category: true } });
    if (!before) throw new EntryError(404, "Reimbursement not found");
    const { warnings } = await addRepaymentLinks(db, userId, input.transactionId, input.links, input.replace);
    const used = usedBy(await savedLinks(userId, [input.transactionId]), input.transactionId);
    const partial = used < toNumber(before.amountIn) - 0.005;
    const current = await prisma.transaction.findUniqueOrThrow({ where: { id: input.transactionId }, select: { metadata: true } });
    const saved = await prisma.transaction.update({
      where: { id: input.transactionId },
      data: {
        ...(input.markReviewed === false ? {} : reviewed()),
        ...(input.remainderCategoryId !== undefined ? { reimbursementRemainderCategoryId: rest && partial ? rest.id : null } : {}),
        ...personEdits(actor, current.metadata, ["linkage"]),
      },
      include: { category: true },
    });
    await audit(userId, actor, "confirm_reimbursement_links", input.transactionId, {
      beforeValue: publicEntry(before),
      afterValue: {
        ...publicEntry(saved),
        links: input.links,
        ...(input.replace ? { replace: true } : {}),
        ...(rest && partial ? { rest: { categoryId: rest.id, category: rest.name, amount: money(toNumber(before.amountIn) - used) } } : {}),
      },
    });
    return {
      transaction: publicEntry(saved),
      warnings,
      linked: used,
      rest: partial ? { amount: money(toNumber(before.amountIn) - used), category: rest && partial ? { id: rest.id, name: rest.name } : null } : null,
    };
  });
}

/**
 * Says what the rest of a partly linked Reimbursement is (a category), or with
 * null, makes it unused reimbursement money again (the undo).
 */
export async function setRemainder(userId: string, input: { transactionId: string; categoryId: string | null }, actor: EntryActor) {
  const before = await prisma.transaction.findFirst({ where: { id: input.transactionId, userId }, include: { category: true } });
  if (!before) throw new EntryError(404, "Reimbursement not found");
  if (linkageType(before.linkage) !== "reimbursement") throw new EntryError(400, "Only a Reimbursement has a rest to categorise");
  const rest = input.categoryId ? await remainderCategory(userId, input.categoryId) : null;
  const saved = await prisma.transaction.update({
    where: { id: before.id },
    data: { reimbursementRemainderCategoryId: rest?.id ?? null },
    include: { category: true },
  });
  await audit(userId, actor, "set_reimbursement_remainder", before.id, {
    beforeValue: { remainderCategoryId: before.reimbursementRemainderCategoryId },
    afterValue: { remainderCategoryId: saved.reimbursementRemainderCategoryId },
  });
  const used = usedBy(await savedLinks(userId, [before.id]), before.id);
  return { transactionId: before.id, rest: { amount: money(Math.max(toNumber(before.amountIn) - used, 0)), category: rest ? { id: rest.id, name: rest.name } : null } };
}

/**
 * "Not a repayment": Fortuna stops suggesting links for this money in, even
 * when it is classified again. An unlinked Reimbursement loses the mark and
 * goes back to a normal category (categoryId, or none to pick in review); one
 * with saved links keeps them. With dismissed false the suggestion can come
 * back (the mark isn't restored).
 */
export async function dismissRepayment(
  userId: string,
  input: { transactionId: string; dismissed?: boolean; categoryId?: string | null },
  actor: EntryActor,
) {
  const dismissed = input.dismissed !== false;
  const before = await prisma.transaction.findFirst({ where: { id: input.transactionId, userId }, include: { category: true } });
  if (!before) throw new EntryError(404, "Transaction not found");
  if (!(toNumber(before.amountIn) > 0)) throw new EntryError(400, "Only money in has repayment suggestions");
  if (input.categoryId) await remainderCategory(userId, input.categoryId);
  return runInTransaction(async () => {
    let cleared = false;
    if (dismissed && linkageType(before.linkage) === "reimbursement" && !usedBy(await savedLinks(userId, [before.id]), before.id)) {
      await TransactionService.updateTransaction(before.id, userId, {
        linkage: null as never,
        ...(input.categoryId ? { categoryId: input.categoryId } : {}),
      });
      cleared = true;
    } else if (dismissed && input.categoryId && linkageType(before.linkage) !== "reimbursement") {
      await TransactionService.updateTransaction(before.id, userId, { categoryId: input.categoryId });
    }
    const current = await prisma.transaction.findUniqueOrThrow({ where: { id: before.id }, select: { metadata: true } });
    const saved = await prisma.transaction.update({
      where: { id: before.id },
      data: {
        repaymentSuggestionDismissedAt: dismissed ? before.repaymentSuggestionDismissedAt ?? new Date() : null,
        ...(dismissed ? personEdits(actor, current.metadata, cleared || input.categoryId ? ["category", "linkage"] : ["linkage"]) : {}),
      },
      include: { category: true },
    });
    await audit(userId, actor, dismissed ? "dismiss_repayment_suggestion" : "restore_repayment_suggestion", before.id, {
      beforeValue: publicEntry(before),
      afterValue: { ...publicEntry(saved), dismissedAt: saved.repaymentSuggestionDismissedAt, clearedReimbursement: cleared },
    });
    return { transaction: publicEntry(saved), dismissed, clearedReimbursement: cleared };
  });
}

/**
 * "Later": leaves the suggestion for the Reimbursements tab. The money in is
 * marked a Reimbursement (so it shows under Unused money in, with the full
 * matching) and reviewed, so it leaves To review. Nothing is linked.
 */
export async function deferRepayment(userId: string, transactionId: string, actor: EntryActor) {
  const before = await prisma.transaction.findFirst({ where: { id: transactionId, userId }, include: { category: true } });
  if (!before) throw new EntryError(404, "Transaction not found");
  return runInTransaction(async () => {
    const marked = await ensureReimbursement(userId, transactionId);
    const current = await prisma.transaction.findUniqueOrThrow({ where: { id: transactionId }, select: { metadata: true } });
    const saved = await prisma.transaction.update({
      where: { id: transactionId },
      data: { ...reviewed(), ...(marked ? personEdits(actor, current.metadata, ["category", "linkage"]) : {}) },
      include: { category: true },
    });
    await audit(userId, actor, "defer_repayment_suggestion", transactionId, {
      beforeValue: publicEntry(before),
      afterValue: { ...publicEntry(saved), markedReimbursement: marked },
    });
    return { transaction: publicEntry(saved), markedReimbursement: marked };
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
