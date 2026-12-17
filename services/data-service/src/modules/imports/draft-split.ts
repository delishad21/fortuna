/**
 * Splitting a staged statement row before it is committed.
 *
 * The row stays one row with the statement's amount (its `splitParts` sit in
 * its payload), so duplicate checks across statements and reconciling still
 * see one statement row. On commit it becomes a split parent plus its parts
 * (transactions/split.service.ts), like splitting a saved transaction.
 */
import prisma from "../../lib/prisma";
import { splitPartsProblem, type SplitPartInput } from "../transactions/split.service";

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The parts a staged row is split into, or null when it isn't split. */
export function draftSplitParts(payload: unknown): SplitPartInput[] | null {
  const parts = record(payload).splitParts;
  return Array.isArray(parts) && parts.length ? (parts.map(record) as unknown as SplitPartInput[]) : null;
}

type Row = { id: string; rowIndex: number; currentPayload: unknown };

/**
 * What blocks committing the split rows: parts that don't add up, a row that
 * holds links or is reimbursable itself (its parts carry those), expenses to
 * repay that aren't saved transactions, or a logged entry it confirms that is
 * already split.
 */
export async function draftSplitIssues(
  userId: string,
  rows: Row[],
  matched: Map<string, string>,
) {
  const split = rows.flatMap((row) => {
    const parts = draftSplitParts(row.currentPayload);
    return parts ? [{ row, parts }] : [];
  });
  const issues: Array<{ rowId: string; rowIndex: number; message: string }> = [];
  if (!split.length) return issues;
  const rowIds = split.map(({ row }) => row.id);
  const [links, targets, confirmed] = await Promise.all([
    prisma.reimbursementLink.findMany({
      where: { userId, OR: [{ reimbursementDraftRowId: { in: rowIds } }, { expenseDraftRowId: { in: rowIds } }] },
      select: { reimbursementDraftRowId: true, expenseDraftRowId: true },
    }),
    prisma.transaction.findMany({
      where: { userId, id: { in: split.flatMap(({ parts }) => parts.flatMap((part) => (part.repays ?? []).map((item) => item.transactionId))) } },
      select: { id: true },
    }),
    prisma.transaction.findMany({
      where: { userId, splitAt: { not: null }, id: { in: rowIds.flatMap((id) => (matched.has(id) ? [matched.get(id)!] : [])) } },
      select: { id: true },
    }),
  ]);
  const linked = new Set(links.flatMap((link) => [link.reimbursementDraftRowId, link.expenseDraftRowId]));
  const saved = new Set(targets.map((target) => target.id));
  const alreadySplit = new Set(confirmed.map((entry) => entry.id));
  for (const { row, parts } of split) {
    const payload = record(row.currentPayload);
    const add = (message: string) => issues.push({ rowId: row.id, rowIndex: row.rowIndex, message });
    const problem = splitPartsProblem({ amountIn: payload.amountIn, amountOut: payload.amountOut }, parts);
    if (problem) add(problem);
    if (linked.has(row.id)) add("This row is split, so its parts carry the reimbursement links: remove the row's own links");
    if (payload.reimbursable === true) add("This row is split, so mark the part that is owed as reimbursable instead of the row");
    if (parts.some((part) => (part.repays ?? []).some((item) => !saved.has(item.transactionId))))
      add("A part repays an expense that isn't a saved transaction");
    const entry = matched.get(row.id);
    if (entry && alreadySplit.has(entry)) add("It confirms a logged entry that is already split: undo that split first");
  }
  return issues;
}
