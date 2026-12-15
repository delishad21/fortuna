import { ConnectionsSection } from "@/components/settings/sections/ConnectionsSection";
import { SettingsSectionFrame } from "@/components/settings/SettingsSectionFrame";

export default function ConnectionsSettingsPage() {
  return (
    <SettingsSectionFrame section="connections">
      <ConnectionsSection />
    </SettingsSectionFrame>
  );
}
