import prisma from "../../lib/prisma";
import { MOVEMENT_ROWS } from "../../lib/ledger-scope";
import { scoreDuplicatePair } from "./duplicate-scoring";

/**
 * Saved transactions that look like the same one recorded twice, scored by the same
 * rules as the import duplicate check. Pairs the user kept both of (metadata
 * notDuplicateOf, set by a resolve_duplicate proposal) are left out.
 */

const MAX_ROWS = 5000;

const notDuplicateOf = (metadata: unknown) => {
  const list = (metadata as Record<string, unknown> | null)?.notDuplicateOf;
  return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
};

export async function listDuplicatePairs(
  userId: string,
  input: { dateFrom: string; dateTo: string; accountIdentifier?: string; limit?: number },
) {
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      // The money as it moved: a split row is compared as the original, never as its parts.
      ...MOVEMENT_ROWS,
      date: { gte: new Date(`${input.dateFrom}T00:00:00Z`), lte: new Date(`${input.dateTo}T23:59:59.999Z`) },
      ...(input.accountIdentifier ? { accountIdentifier: input.accountIdentifier } : {}),
    },
    select: {
      id: true, date: true, description: true, label: true, amountIn: true, amountOut: true, currency: true, accountIdentifier: true,
      source: true, entrySource: true, metadata: true, reviewStatus: true, reimbursable: true, createdAt: true, splitAt: true,
      _count: { select: { tripEntries: true, tripFundings: true } },
    },
    orderBy: { date: "asc" },
    take: MAX_ROWS + 1,
  });
  const truncated = rows.length > MAX_ROWS;
  const list = rows.slice(0, MAX_ROWS);
  // Only rows with the same amount can be duplicates: compare within each amount.
  const byAmount = new Map<string, typeof list>();
  for (const row of list) {
    const key = `${row.currency}|${row.amountIn ?? ""}|${row.amountOut ?? ""}`;
    byAmount.set(key, [...(byAmount.get(key) ?? []), row]);
  }
  const candidate = (row: (typeof list)[number]) => ({
    date: row.date,
    description: row.description,
    amountIn: row.amountIn === null ? null : Number(row.amountIn),
    amountOut: row.amountOut === null ? null : Number(row.amountOut),
    accountIdentifier: row.accountIdentifier,
    source: row.source,
    metadata: row.metadata,
  });
  const view = (row: (typeof list)[number]) => ({
    id: row.id,
    date: row.date.toISOString().slice(0, 10),
    description: row.label || row.description,
    amountIn: row.amountIn === null ? null : Number(row.amountIn),
    amountOut: row.amountOut === null ? null : Number(row.amountOut),
    currency: row.currency,
    account: row.accountIdentifier ? `••••${row.accountIdentifier.replace(/\s/g, "").slice(-4)}` : null,
    entrySource: row.entrySource,
    linkedToTrip: row._count.tripEntries + row._count.tripFundings > 0,
    ...(row.splitAt ? { split: true } : {}),
    addedAt: row.createdAt.toISOString(),
  });
  const pairs = [];
  for (const group of byAmount.values()) {
    for (let i = 0; i < group.length; i += 1)
      for (let j = i + 1; j < group.length; j += 1) {
        const [left, right] = [group[i], group[j]];
        if (notDuplicateOf(left.metadata).includes(right.id) || notDuplicateOf(right.metadata).includes(left.id)) continue;
        const score = scoreDuplicatePair(candidate(left), candidate(right));
        if (!score) continue;
        // Keep a split row (its parts are the ledger), else the one other records rely on
        // (a trip link), else the one from a statement, else the older one.
        const weight = (row: typeof left) =>
          (row.splitAt ? 8 : 0) + row._count.tripEntries * 4 + row._count.tripFundings * 4 + (row.entrySource === "statement" ? 2 : 0);
        const [keep, other] = weight(right) > weight(left) ? [right, left] : [left, right];
        pairs.push({
          score: Math.round(score.score * 100) / 100,
          reasons: score.reasons,
          keep: view(keep),
          other: view(other),
          suggestion: { kind: "resolve_duplicate", keepId: keep.id, otherId: other.id, action: "delete_other" },
        });
      }
  }
  pairs.sort((a, b) => b.score - a.score || a.keep.date.localeCompare(b.keep.date));
  return {
    pairs: pairs.slice(0, input.limit ?? 50),
    total: pairs.length,
    ...(truncated ? { note: `Only the first ${MAX_ROWS} transactions in the range were checked; narrow the dates.` } : {}),
  };
}
