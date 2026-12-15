import { redirect } from "next/navigation";
import { SettingsIndex } from "@/components/settings/SettingsIndex";
import { settingsRedirect } from "@/lib/settingsSections";

/** Old /settings?tab=… links go to the section that holds that tab now. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const target = settingsRedirect((await searchParams).tab);
  if (target) redirect(target);
  return <SettingsIndex />;
}
