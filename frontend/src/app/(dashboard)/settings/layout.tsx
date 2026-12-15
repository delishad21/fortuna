import type { ReactNode } from "react";
import { SettingsNav } from "@/components/settings/SettingsNav";

/** Settings: the section list on the left (or first, on a phone) and the open section beside it. */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6 md:flex-row md:items-start">
      <SettingsNav />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
