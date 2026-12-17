/** The five Settings sections, each at /settings/<key>, in the order the section list shows them. */
export const SETTINGS_SECTIONS = [
  { key: "accounts", title: "Accounts & cards", hint: "Accounts, cards and how entries arrive" },
  { key: "categories", title: "Categories", hint: "Categories and what counts as spending" },
  { key: "rules", title: "Rules & AI", hint: "Instructions, rules and the AI provider" },
  { key: "connections", title: "Connections", hint: "Gmail and SimplyGo" },
  { key: "account", title: "Account", hint: "Profile, time zone, password, phones and tokens" },
] as const;

export type SettingsSectionKey = (typeof SETTINGS_SECTIONS)[number]["key"];

/** Where each of the old Settings tabs (/settings?tab=…) lives now. */
const OLD_TABS: Record<string, SettingsSectionKey> = {
  profile: "account",
  rules: "rules",
  email: "connections",
  simplygo: "connections",
  api: "account",
  ai: "rules",
};

export const settingsHref = (section: SettingsSectionKey) => `/settings/${section}`;

/**
 * The page an old /settings?tab=… link should go to, or null when it names
 * no old tab. A #fragment such as #instructions is kept by the browser.
 */
export function settingsRedirect(tab: string | string[] | undefined | null): string | null {
  const value = Array.isArray(tab) ? tab[0] : tab;
  if (!value) return null;
  const section = OLD_TABS[value.trim().toLowerCase()];
  return section ? settingsHref(section) : null;
}

/** The section a /settings/… path belongs to, if any. */
export function settingsSectionOf(pathname: string): SettingsSectionKey | null {
  const key = pathname.split("/")[2];
  return SETTINGS_SECTIONS.find((section) => section.key === key)?.key ?? null;
}
