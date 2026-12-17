import { getTimeZonePreference } from "@/app/actions/user";
import { DashboardShell } from "@/components/Layouts/DashboardShell";
import { TimeZoneProvider } from "@/components/providers/TimeZoneProvider";
import { deviceTimeZoneOfRequest } from "@/lib/requestTimeZone";
import { requestTimeZone } from "@/lib/timezone";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [timeZone, device] = await Promise.all([getTimeZonePreference(), deviceTimeZoneOfRequest()]);
  return (
    <TimeZoneProvider initial={timeZone} initialZone={requestTimeZone(timeZone, device)}>
      <DashboardShell>{children}</DashboardShell>
    </TimeZoneProvider>
  );
}
