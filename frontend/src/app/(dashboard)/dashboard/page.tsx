import { Suspense } from "react";
import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { getDailyOverview, getDashboardOverview, getStatementCoverage } from "@/app/actions/analytics";
import { DashboardClient, OverviewPanel } from "@/components/analytics/DashboardClient";
import { OverviewSkeleton } from "@/components/analytics/DashboardSkeleton";

/**
 * The page waits only for the month so far (quick); the statements/overview
 * tab reads the whole ledger, so it streams in behind its own skeleton.
 */
export default async function DashboardPage() {
  const daily = await getDailyOverview();

  return (
    <DashboardClient
      initialDaily={daily}
      overviewPanel={
        <Suspense fallback={<OverviewSkeleton />}>
          <DashboardOverview />
        </Suspense>
      }
    />
  );
}

async function DashboardOverview() {
  const [overview, statements, accounts] = await Promise.all([
    getDashboardOverview(),
    getStatementCoverage(),
    getAccountNumbers(),
  ]);
  return <OverviewPanel initialOverview={overview} coverage={statements.coverage} accounts={accounts} />;
}
