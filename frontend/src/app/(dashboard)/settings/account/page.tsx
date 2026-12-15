import { getCurrentUser, getWorkflowPreference } from "@/app/actions/user";
import { getApiTokens } from "@/app/actions/apiTokens";
import { AccountSection } from "@/components/settings/sections/AccountSection";
import { SettingsSectionFrame } from "@/components/settings/SettingsSectionFrame";

export default async function AccountSettingsPage() {
  const [user, apiTokens, workflow] = await Promise.all([
    getCurrentUser(),
    getApiTokens(),
    getWorkflowPreference().catch(() => null),
  ]);
  return (
    <SettingsSectionFrame section="account">
      <AccountSection user={user} initialApiTokens={apiTokens} initialWorkflow={workflow} />
    </SettingsSectionFrame>
  );
}
