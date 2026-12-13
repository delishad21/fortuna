/** Drafts still waiting to be committed: not committed, discarded or expired. */
export const isOpenDraft = (draft: { status?: unknown }) =>
  !["committed", "discarded", "expired"].includes(String(draft.status));

/** "362 rows in 6 statements" for the staged drafts as the drafts list returns them. */
export function stagedSummary(drafts: Array<{ _count?: { rows?: number }; reviewSummary?: { total?: number } }>) {
  const rows = drafts.reduce((sum, draft) => sum + Number(draft.reviewSummary?.total ?? draft._count?.rows ?? 0), 0);
  return {
    rows,
    statements: drafts.length,
    text: `${rows} ${rows === 1 ? "row" : "rows"} in ${drafts.length} ${drafts.length === 1 ? "statement" : "statements"}`,
  };
}

/** Where a staged review of these drafts opens (from To review). */
export const stagedReviewHref = (draftIds: string[]) =>
  `/review/staged?drafts=${draftIds.map(encodeURIComponent).join(",")}`;
