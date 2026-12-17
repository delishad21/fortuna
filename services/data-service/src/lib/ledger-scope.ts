/**
 * The ledger in one place: split parents and entries waiting for review stay
 * out of every list, total and report.
 *
 * Splitting a transaction keeps the original as a hidden split parent
 * (transactions.split_at set) and adds its parts (split_parent_id). The parts
 * are the ledger: what it lists, totals and reports. The parent is the money
 * as it moved: what a resent message (by externalId) or a statement row (by
 * amount, date and account) is matched against, so neither adds it again.
 *
 * An entry waiting for review (review_status 'to_review') is stored like any
 * other, so duplicate checks, repayment suggestions and splitting see it, but
 * it is outside the ledger until it is reviewed.
 *
 * Every read of `transaction` through a scoped client (findMany, findFirst,
 * count, aggregate, groupBy) is scoped unless its `where` says otherwise at
 * the top level.
 * Split parents are left out unless the where names:
 * - `splitAt` or `splitParentId`: the caller chooses (see the views below);
 * - `externalId`: a lookup of a message's own entry, which is the parent
 *   when it was split (parts never have one).
 * Entries waiting for review are left out unless the where names:
 * - `reviewStatus`: the caller chooses (ANY_REVIEW for every status);
 * - `externalId`: as above, a resend must find its entry;
 * - `id` as one id or `{ in: [...] }`: a read of rows the caller already holds.
 * ALL_ROWS and MOVEMENT_ROWS take every review status: they are for by-id
 * reads and for matching statements, resends and duplicates.
 * findUnique and writes are left as they are. Raw SQL adds the rule itself
 * (ledgerRowsSql).
 */
import { Prisma } from "@prisma/client";

/** The review status of entries in the ledger. */
export const LEDGER_REVIEW_STATUS = "reviewed";
/** Every review status, entries waiting in To review too: `where: { ...ANY_REVIEW, ... }`. */
export const ANY_REVIEW = { reviewStatus: undefined } as const;
/** The where with entries waiting for review let in (the split rule still applies). */
export const includeUnreviewed = <T extends object>(where: T) => ({ ...where, ...ANY_REVIEW });
/** Any row, split parents and entries waiting for review too: `where: { ...ALL_ROWS, id }`. */
export const ALL_ROWS = { splitAt: undefined, ...ANY_REVIEW } as const;
/** The money as it moved: unsplit rows and split parents, never their parts, whatever their review status. For matching statements, resends and duplicates. */
export const MOVEMENT_ROWS = { splitParentId: null, ...ANY_REVIEW } as const;
/** Only split parents. */
export const SPLIT_PARENTS = { splitAt: { not: null } } as const;
/** The ledger in raw SQL, for a `transactions` alias (default `t`): no split parents, reviewed only. */
export const ledgerRowsSql = (alias = "t") =>
  Prisma.raw(`${alias}.split_at IS NULL AND ${alias}.review_status = '${LEDGER_REVIEW_STATUS}'`);
/** The ledger as a relation filter, for counts such as `_count: { select: { transactions: { where: LEDGER_COUNT_WHERE } } }`. */
export const LEDGER_COUNT_WHERE = { splitAt: null, reviewStatus: LEDGER_REVIEW_STATUS } as const;
/** Split parents left out, every review status: raw SQL for duplicate checks and the review queue. */
export const unsplitRowsSql = (alias = "t") => Prisma.raw(`${alias}.split_at IS NULL`);

const READS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "count",
  "aggregate",
  "groupBy",
]);
const SPLIT_CHOOSING_KEYS = ["splitAt", "splitParentId", "externalId"];
const REVIEW_CHOOSING_KEYS = ["reviewStatus", "externalId"];
const SCOPED = Symbol("ledgerScoped");

const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

/** One id, or `{ in: [...] }` / `{ equals }`: rows the caller already holds. */
function namesIds(where: Record<string, unknown>) {
  if (!own(where, "id")) return false;
  const id = where.id;
  if (typeof id === "string") return true;
  return !!id && typeof id === "object" && (own(id, "in") || own(id, "equals")) && Object.keys(id).length === 1;
}

/** The arguments with split parents and entries waiting for review left out, unless the where chooses. */
export function scopeTransactionArgs<T>(args: T): T {
  const input = (args ?? {}) as Record<string, unknown>;
  const raw = input.where;
  const where = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const scope: Record<string, unknown> = {};
  if (!SPLIT_CHOOSING_KEYS.some((key) => own(where, key))) scope.splitAt = null;
  if (!REVIEW_CHOOSING_KEYS.some((key) => own(where, key)) && !namesIds(where))
    scope.reviewStatus = LEDGER_REVIEW_STATUS;
  if (Object.keys(scope).length === 0) return args;
  return { ...input, where: { ...where, ...scope } } as T;
}

function scopeDelegate(delegate: object) {
  return new Proxy(delegate, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      if (typeof property === "string" && READS.has(property))
        return (args?: unknown, ...rest: unknown[]) => value.call(target, scopeTransactionArgs(args), ...rest);
      return value.bind(target);
    },
  });
}

const cache = new WeakMap<object, object>();

/**
 * The client (a PrismaClient or a transaction client) with split parents left
 * out of transaction reads. Interactive transactions it opens get scoped
 * clients too. Scoping a scoped client returns it.
 */
export function ledgerScoped<T extends object>(client: T): T {
  if ((client as Record<symbol, unknown>)[SCOPED]) return client;
  const known = cache.get(client);
  if (known) return known as T;
  let delegate: object | null = null;
  const scoped = new Proxy(client, {
    get(target, property) {
      if (property === SCOPED) return true;
      const value = Reflect.get(target, property);
      if (property === "transaction" && value && typeof value === "object") {
        delegate ??= scopeDelegate(value);
        return delegate;
      }
      if (property === "$transaction" && typeof value === "function")
        return (work: unknown, ...rest: unknown[]) =>
          typeof work === "function"
            ? value.call(target, (tx: object) => (work as (tx: object) => unknown)(ledgerScoped(tx)), ...rest)
            : value.call(target, work, ...rest);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  cache.set(client, scoped);
  return scoped as T;
}
