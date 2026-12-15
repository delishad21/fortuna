import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { getDailyOverview, getDashboardOverview, getDashboardReview } from "@/app/actions/analytics";
import { DashboardClient } from "@/components/analytics/DashboardClient";

export default async function DashboardPage() {
  const [overview, review, daily, accounts] = await Promise.all([
    getDashboardOverview(),
    getDashboardReview(),
    getDailyOverview(),
    getAccountNumbers(),
  ]);

  return (
    <DashboardClient
      initialOverview={overview}
      initialReview={review}
      initialDaily={daily}
      accounts={accounts}
    />
  );
}
