import { getAnalyticsInsights, getAnalyticsReport } from "@/app/actions/analytics";
import { AnalyticsClient } from "@/components/analytics/AnalyticsClient";

export default async function AnalyticsPage() {
  const [initialReport, initialInsights] = await Promise.all([
    getAnalyticsReport({ metric: "spending", groupBy: "day", interval: "day" }),
    getAnalyticsInsights(),
  ]);

  return <AnalyticsClient initialReport={initialReport} initialInsights={initialInsights} />;
}
