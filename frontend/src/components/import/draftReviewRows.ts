import type { Transaction } from "@/components/transaction-table/types";

/**
 * How a staged import's rows become the review table's rows. Pure, so a test
 * can check that saved drafts (their edits in `currentPayload`, and `selected`)
 * show exactly as stored.
 */

export type DraftRow = Record<string, any>;
export type Draft = Record<string, any> & { rows: DraftRow[] };
export type DraftTableRow = { draft: Draft; row: DraftRow; transaction: Transaction };

export function rowTone(row: DraftRow) {
  if (row.review?.labelling) return "needs_label";
  if (
    (row.proposals || []).some((proposal: Record<string, any>) =>
      ["proposed", "accepted", "auto_applied"].includes(proposal.status),
    )
  )
    return "llm";
  const payload = row.currentPayload || {};
  if (
    payload.suggestionApplied ||
    payload.suggestionSource ||
    payload.suggestedLabel ||
    payload.suggestedCategoryId
  )
    return "algorithm";
  return "";
}

export function tableTransaction(draft: Draft, row: DraftRow): Transaction {
  const payload = row.currentPayload || {};
  const acceptedProposal = (row.proposals || []).find(
    (proposal: Record<string, any>) =>
      proposal.status === "accepted" || proposal.status === "auto_applied",
  );
  return {
    ...payload,
    date: String(payload.date || "").slice(0, 10),
    description: payload.description || "",
    metadata: {
      ...(payload.metadata || {}),
      sourceFilename: draft.sourceFilename,
      reviewStatus: row.reviewStatus,
      reviewTint: rowTone(row),
    },
    suggestedLabel: acceptedProposal?.proposedLabel || payload.suggestedLabel,
    suggestedCategoryId:
      acceptedProposal?.proposedCategoryId || payload.suggestedCategoryId,
    suggestionApplied: rowTone(row) === "algorithm",
    suggestionSource: payload.suggestionSource || "heuristic",
  };
}

/** Every draft's rows in one list: by date, then file, then row number. */
export function draftTableRows(drafts: Draft[]): DraftTableRow[] {
  return drafts
    .flatMap((draft) =>
      (draft.rows || []).map((row) => ({
        draft,
        row,
        transaction: tableTransaction(draft, row),
      })),
    )
    .sort((left, right) => {
      const dateOrder = String(left.transaction.date || "").localeCompare(
        String(right.transaction.date || ""),
      );
      if (dateOrder !== 0) return dateOrder;
      const draftOrder = String(
        left.draft.sourceFilename || "",
      ).localeCompare(String(right.draft.sourceFilename || ""));
      return draftOrder !== 0
        ? draftOrder
        : Number(left.row.rowIndex || 0) - Number(right.row.rowIndex || 0);
    });
}

/** The table indices of the rows that will be committed. */
export function selectedRowIndices(rows: DraftTableRow[]) {
  return new Set(rows.flatMap((item, index) => (item.row.selected ? [index] : [])));
}

export { withNewCategory } from "../../../shared/draftRows";
