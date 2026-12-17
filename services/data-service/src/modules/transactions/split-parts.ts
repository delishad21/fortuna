/**
 * Split parents and their parts when rows are deleted (see split.service.ts):
 * deleting a split parent deletes its parts (the foreign key cascades, these
 * find them first so trips and links let go of them too), and a split parent
 * whose last part is deleted goes as well, as the original would have.
 */
import type { Prisma } from "@prisma/client";
import { ANY_REVIEW } from "../../lib/ledger-scope";

type Db = Prisma.TransactionClient;

/** The parts of these split parents. */
export async function splitPartIds(db: Db, userId: string, parentIds: string[]) {
  if (!parentIds.length) return [] as string[];
  const parts = await db.transaction.findMany({
    where: { userId, ...ANY_REVIEW, splitParentId: { in: [...new Set(parentIds)] } },
    select: { id: true },
  });
  return parts.map((part) => part.id);
}

/** The split parents these rows are parts of. */
export async function splitParentIdsOf(db: Db, userId: string, ids: string[]) {
  if (!ids.length) return [] as string[];
  const rows = await db.transaction.findMany({
    where: { userId, id: { in: [...new Set(ids)] }, splitParentId: { not: null } },
    select: { splitParentId: true },
  });
  return [...new Set(rows.map((row) => row.splitParentId as string))];
}

/** Deletes the split parents among these that have no parts left. */
export async function removeEmptySplitParents(db: Db, userId: string, parentIds: string[]) {
  if (!parentIds.length) return 0;
  const result = await db.transaction.deleteMany({
    where: { userId, id: { in: parentIds }, splitAt: { not: null }, splitParts: { none: {} } },
  });
  return result.count;
}
