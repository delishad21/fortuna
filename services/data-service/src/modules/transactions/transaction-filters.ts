import { Prisma } from "@prisma/client";

/**
 * The Transactions list's filters beyond the plain columns: an entry's type
 * (its direction and linkage), where it came from, and its account or card.
 * Shared by GET /api/transactions, its summary and entry position, and the
 * bulk actions that take the same filters.
 */

/** An entry's type: an ordinary expense or income by direction, or its linkage. */
export const ENTRY_TYPE_FILTERS = ["expense", "income", "internal", "reimbursement"] as const;
export type EntryTypeFilter = (typeof ENTRY_TYPE_FILTERS)[number];

/**
 * Where an entry came from. Statement, manual and mobile are its entrySource;
 * the assistant's entries are split by their externalId: alert emails Fortuna
 * read (email:…), SimplyGo journeys (simplygo:… or the TransitLink
 * notification) and the rest the assistant wrote.
 */
export const ENTRY_ORIGINS = ["statement", "assistant", "email", "simplygo", "manual", "mobile"] as const;
export type EntryOrigin = (typeof ENTRY_ORIGINS)[number];

/** Category ids that stand for "no category". */
export const UNCATEGORIZED_IDS = ["uncategorized", "__uncategorized__"];

const EMAIL_IDS: Prisma.TransactionWhereInput = { externalId: { startsWith: "email:" } };
const SIMPLYGO_IDS: Prisma.TransactionWhereInput = {
  OR: [{ externalId: { startsWith: "simplygo:" } }, { externalId: { startsWith: "notif:sg.com.transitlink:" } }],
};

const linkageIs = (type: string): Prisma.TransactionWhereInput => ({ linkage: { path: ["type"], equals: type } });

/** Not one of these linkage types (an entry without linkage counts as none of them). */
export const linkageNot = (types: string[]): Prisma.TransactionWhereInput => ({
  OR: [{ linkage: { equals: Prisma.DbNull } }, { AND: types.map((type) => ({ NOT: linkageIs(type) })) }],
});

export function entryTypeWhere(type: EntryTypeFilter): Prisma.TransactionWhereInput {
  switch (type) {
    case "internal":
    case "reimbursement":
      return linkageIs(type);
    case "expense":
      return { AND: [{ amountOut: { gt: 0 } }, linkageNot(["internal", "reimbursement"])] };
    case "income":
      return { AND: [{ amountIn: { gt: 0 } }, linkageNot(["internal", "reimbursement"])] };
  }
}

export function originWhere(origin: EntryOrigin): Prisma.TransactionWhereInput {
  switch (origin) {
    case "email":
      return EMAIL_IDS;
    case "simplygo":
      return SIMPLYGO_IDS;
    case "assistant":
      return {
        AND: [
          { entrySource: "assistant" },
          { OR: [{ externalId: null }, { NOT: { OR: [EMAIL_IDS, SIMPLYGO_IDS] } }] },
        ],
      };
    default:
      return { entrySource: origin };
  }
}

/** Categories, "uncategorized" (or the web's "__uncategorized__") meaning no category. */
export function categoryWhere(ids: string[]): Prisma.TransactionWhereInput | null {
  if (!ids.length) return null;
  const real = ids.filter((id) => !UNCATEGORIZED_IDS.includes(id));
  const none = real.length !== ids.length;
  if (!none) return { categoryId: { in: real } };
  return real.length ? { OR: [{ categoryId: { in: real } }, { categoryId: null }] } : { categoryId: null };
}

const pick = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  typeof value === "string" && (values as readonly string[]).includes(value.trim()) ? (value.trim() as T) : undefined;

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/**
 * The account, card, type and origin filters from a query or a JSON body:
 * `accountId`, `cardId` ("none" for entries without a card), `type` (or
 * `entryType`) and `origin`.
 */
export function parseListFilters(input: Record<string, unknown> | null | undefined) {
  const query = input ?? {};
  return {
    accountId: text(query.accountId),
    cardId: text(query.cardId),
    entryType: pick(ENTRY_TYPE_FILTERS, query.entryType ?? query.type),
    origin: pick(ENTRY_ORIGINS, query.origin),
  };
}

/** The list's order: by date, newest first unless asked, then by id so pages never overlap. */
export const listOrderBy = (order?: "asc" | "desc"): Prisma.TransactionOrderByWithRelationInput[] => {
  const direction = order === "asc" ? "asc" : "desc";
  return [{ date: direction }, { id: direction }];
};

/** Rows before an entry in the list's order (listOrderBy): how many there are is its offset. */
export function beforeEntryWhere(entry: { id: string; date: Date }, order?: "asc" | "desc"): Prisma.TransactionWhereInput {
  const after = order === "asc" ? "lt" : "gt";
  return {
    OR: [{ date: { [after]: entry.date } }, { date: entry.date, id: { [after]: entry.id } }],
  };
}

/**
 * The where with more conditions under its AND. Its top-level keys stay where
 * they are, so the ledger scope (lib/ledger-scope.ts) still sees the review
 * status and split choice the where made.
 */
export function andWhere(where: Prisma.TransactionWhereInput, ...clauses: Prisma.TransactionWhereInput[]): Prisma.TransactionWhereInput {
  const existing = where.AND === undefined ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
  return { ...where, AND: [...existing, ...clauses] };
}

/** The money in a list's summary leaves internal transfers out, unless the list is only them. */
export const summaryWhere = (where: Prisma.TransactionWhereInput, entryType?: EntryTypeFilter): Prisma.TransactionWhereInput =>
  entryType === "internal" ? where : andWhere(where, linkageNot(["internal"]));
