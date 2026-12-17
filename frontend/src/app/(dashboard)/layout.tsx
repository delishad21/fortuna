import { getTimeZonePreference } from "@/app/actions/user";
import { DashboardShell } from "@/components/Layouts/DashboardShell";
import { TimeZoneProvider } from "@/components/providers/TimeZoneProvider";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const timeZone = await getTimeZonePreference();
  return (
    <TimeZoneProvider initial={timeZone}>
      <DashboardShell>{children}</DashboardShell>
    </TimeZoneProvider>
  );
}
