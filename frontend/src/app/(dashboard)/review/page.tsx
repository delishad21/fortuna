import { getAccounts } from "@/app/actions/accounts";
import { getAgentDrafts } from "@/app/actions/agentDrafts";
import { getCategories } from "@/app/actions/categories";
import { getReviewQueue } from "@/app/actions/review";
import { ReviewClient } from "@/components/review/ReviewClient";
import { ReviewTabs } from "@/components/review/ReviewTabs";

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const [queue, accounts, categories, staged] = await Promise.all([
    getReviewQueue({ status: "to_review", limit: 50 }),
    getAccounts({ includeArchived: false }).catch(() => []),
    getCategories({ scope: "main" }),
    getAgentDrafts().catch(() => ({ drafts: [] })),
  ]);
  return (
    <ReviewTabs
      initialTab={tab === "staged" ? "staged" : "entries"}
      entryCount={queue.total}
      stagedDrafts={staged.drafts || []}
    >
      <ReviewClient initialQueue={queue} initialAccounts={accounts} categories={categories} />
    </ReviewTabs>
  );
}
