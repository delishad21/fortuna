import { getAgentDraft, getAgentDrafts } from "@/app/actions/agentDrafts";
import { AgentDraftReviewClient } from "@/components/import/AgentDraftReviewClient";
import { isOpenDraft } from "@/lib/stagedDrafts";

/**
 * Staged imports reviewed from To review: the drafts in `?drafts=a,b`, or every
 * open one. The same review as /imports/drafts/[draftId], which still works.
 */
export default async function StagedReviewPage({ searchParams }: { searchParams: Promise<{ drafts?: string }> }) {
  const { drafts: requested } = await searchParams;
  const ids = requested
    ? [...new Set(requested.split(",").map((id) => id.trim()).filter(Boolean))]
    : ((await getAgentDrafts()).drafts || []).filter(isOpenDraft).map((draft) => String(draft.id));
  // One that was committed or deleted meanwhile is left out rather than failing the page.
  const drafts = (await Promise.allSettled(ids.map((id) => getAgentDraft(id))))
    .flatMap((result) => (result.status === "fulfilled" ? [result.value.draft] : []))
    .filter(isOpenDraft);
  return (
    <AgentDraftReviewClient
      initialDrafts={drafts as any}
      returnTo="/review?tab=staged"
      returnLabel="Staged imports"
    />
  );
}
