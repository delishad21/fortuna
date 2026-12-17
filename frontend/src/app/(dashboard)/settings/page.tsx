import { redirect } from "next/navigation";
import { settingsHref, settingsRedirect } from "@/lib/settingsSections";

/**
 * /settings opens straight on Accounts & cards. Old /settings?tab=… links go
 * to the section that holds that tab now.
 */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  redirect(settingsRedirect((await searchParams).tab) ?? settingsHref("accounts"));
}
