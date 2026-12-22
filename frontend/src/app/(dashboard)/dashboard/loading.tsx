import { DashboardSkeleton } from "@/components/analytics/DashboardSkeleton";

/** Shown at once on the way to the dashboard (after signing in, too) while the page loads. */
export default function DashboardLoading() {
  return <DashboardSkeleton />;
}
