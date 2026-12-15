import { getAccounts } from "@/app/actions/accounts";
import { getSources } from "@/app/actions/sources";
import { AccountsSection } from "@/components/settings/sections/AccountsSection";
import { SettingsSectionFrame } from "@/components/settings/SettingsSectionFrame";

export default async function AccountsSettingsPage() {
  const [accounts, sources] = await Promise.all([
    getAccounts({ includeArchived: true }).catch((error) => {
      console.error("Failed to load accounts:", error);
      return [];
    }),
    getSources().catch((error) => {
      console.error("Failed to load sources:", error);
      return [];
    }),
  ]);
  return (
    <SettingsSectionFrame section="accounts">
      <AccountsSection initialAccounts={accounts} initialSources={sources} />
    </SettingsSectionFrame>
  );
}
