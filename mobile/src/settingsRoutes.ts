import type { SettingsSectionKey } from "../../frontend/shared/settingsSections";

/** The stack screen each Settings section opens, as on the web's /settings/<key>. */
export const SETTINGS_SECTION_SCREENS: Record<SettingsSectionKey, string> = {
  accounts: "SettingsAccounts",
  categories: "SettingsCategories",
  rules: "SettingsRules",
  connections: "SettingsConnections",
  account: "SettingsAccount",
};
