import { notFound } from "next/navigation";
import { getAccounts } from "@/app/actions/accounts";
import { getDailyOverview } from "@/app/actions/analytics";
import { getReviewQueue } from "@/app/actions/review";
import { AccountCardMockups } from "@/components/dev/AccountCardMockups";
import type { DailyOverviewData } from "@/components/analytics/DailyOverview";

/**
 * Design exploration: three quieter looks for the dashboard's account cards,
 * under a copy of the dashboard's hero cards, on the signed-in user's real
 * month (the daily overview, accounts and review queue). Dev server only;
 * production builds return 404. ?variant=0..3 (0 is today's cards),
 * ?theme=dark, ?width=phone, ?simplygo=fold.
 */
export default async function AccountCardsPage({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string; theme?: string; width?: string; simplygo?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { variant, theme, width, simplygo } = await searchParams;
  const daily = (await getDailyOverview().catch(() => null)) as DailyOverviewData | null;
  if (!daily) return <p className="p-6 text-sm">Sign in at /login first; this page shows your own accounts.</p>;
  const month = daily.monthToDate;
  const [accounts, review] = await Promise.all([
    getAccounts(),
    getReviewQueue({ status: "to_review", dateFrom: `${month.month}-01`, dateTo: month.today, limit: 200 }),
  ]);
  return (
    <AccountCardMockups
      data={daily}
      accounts={accounts}
      waiting={review.transactions.map((t) => ({ accountId: t.accountId, amountOut: t.amountOut, date: t.date }))}
      variant={Number(variant ?? 1)}
      dark={theme === "dark"}
      phone={width === "phone"}
      foldSimplyGo={simplygo === "fold"}
    />
  );
}
