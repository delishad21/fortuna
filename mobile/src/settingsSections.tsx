import React from "react";
import { View } from "react-native";
import Constants from "expo-constants";
import { useApi, useResource } from "./api";
import { BRAND, Button, Card, confirm, Group, ListItem, Pill, Screen, Section, Segmented, Txt, useTheme } from "./ui";
import { MailCard } from "./chat/MailCard";
import { WORKFLOW_OPTIONS } from "../../frontend/shared/workflow";
import { SETTINGS_SECTIONS, type SettingsSectionKey } from "../../frontend/shared/settingsSections";
import { useWorkflow } from "./workflow";
import { SETTINGS_SECTION_SCREENS } from "./settingsRoutes";

const SECTION_ICONS: Record<SettingsSectionKey, any> = {
  accounts: "card-outline",
  categories: "pricetags-outline",
  rules: "git-branch-outline",
  connections: "mail-outline",
  account: "person-circle-outline",
};

export const sectionTitle = (key: SettingsSectionKey) => SETTINGS_SECTIONS.find((s) => s.key === key)!.title;

/** Settings: the five sections, each opening its own page. */
export function SettingsScreen({ navigation }: any) {
  const { signOut, session } = useApi();
  return (
    <Screen>
      <Group>
        {SETTINGS_SECTIONS.map((section) => (
          <ListItem
            key={section.key}
            icon={SECTION_ICONS[section.key]}
            title={section.title}
            subtitle={section.hint}
            onPress={() => navigation.navigate(SETTINGS_SECTION_SCREENS[section.key])}
          />
        ))}
      </Group>
      <Button
        title="Sign out"
        danger
        secondary
        icon="log-out-outline"
        onPress={() => confirm("Sign out?", "Revoke this device’s session and remove its saved credentials.", signOut, "Sign out")}
      />
      <Txt muted size={12} style={{ textAlign: "center" }}>
        {session?.server}
        {"\n"}Fortuna {Constants.expoConfig?.version || ""}
      </Txt>
    </Screen>
  );
}

/** Settings › Accounts & cards. */
export function AccountsSettingsScreen({ navigation }: any) {
  return (
    <Screen>
      <Group>
        <ListItem icon="card-outline" title="Accounts" subtitle="Accounts, cards and statement identifiers" onPress={() => navigation.navigate("Accounts")} />
        <ListItem
          icon="notifications-outline"
          title="Sources"
          subtitle="Bank app notifications and alert emails the assistant watches"
          onPress={() => navigation.navigate("Sources")}
        />
      </Group>
    </Screen>
  );
}

/** Settings › Categories. */
export function CategoriesSettingsScreen({ navigation }: any) {
  return (
    <Screen>
      <Group>
        <ListItem icon="pricetags-outline" title="Categories" subtitle="Your categories and trip-only categories" onPress={() => navigation.navigate("Manage", { kind: "categories" })} />
        <ListItem
          icon="eye-off-outline"
          title="Spending totals"
          subtitle="Categories left out of analytics, and reimbursable spending"
          onPress={() => navigation.navigate("SpendingTotals")}
        />
      </Group>
    </Screen>
  );
}

/** Settings › Rules & AI. */
export function RulesSettingsScreen({ navigation }: any) {
  const user = useResource("getCurrentUser");
  const patterns = useResource("getClassificationPatterns");
  const u = user.data;
  return (
    <Screen>
      <Group>
        <ListItem
          icon="book-outline"
          title="Classification instructions"
          subtitle="How you want things classified, for Fortuna's chat and your assistants"
          onPress={() => navigation.navigate("Instructions")}
        />
        <ListItem icon="git-branch-outline" title="Import rules" onPress={() => navigation.navigate("Manage", { kind: "rules" })} />
        <ListItem
          icon="bulb-outline"
          title="Learned rules"
          subtitle={patterns.data ? `${patterns.data.length} learned · ${patterns.data.filter((p: any) => p.status === "auto_apply").length} auto-apply` : "Patterns learned from your labels"}
          onPress={() => navigation.navigate("Patterns")}
        />
        <ListItem
          icon="sparkles-outline"
          title="Auto-labeling"
          subtitle={u ? (u.autoLabelEnabled ? `Auto-apply at ${Math.round(u.autoLabelThreshold * 100)}% confidence` : "Suggestions only") : undefined}
          onPress={() => navigation.navigate("AutoLabel")}
        />
        <ListItem icon="chatbubbles-outline" title="AI connection" onPress={() => navigation.navigate("AIConnection")} />
      </Group>
    </Screen>
  );
}

/** Settings › Connections: the services Fortuna reads entries from. */
export function ConnectionsSettingsScreen({ navigation }: any) {
  return (
    <Screen>
      <Group>
        <ListItem icon="logo-google" title="Gmail" subtitle="The read-only mailbox Fortuna reads" onPress={() => navigation.navigate("Gmail")} />
        <ListItem
          icon="mail-outline"
          title="Email"
          subtitle="Bank alert emails Fortuna reads, its templates and AI reads"
          onPress={() => navigation.navigate("Email")}
        />
        <ListItem
          icon="bus-outline"
          title="SimplyGo"
          subtitle="Optional: your SimplyGo journeys, one entry per journey"
          onPress={() => navigation.navigate("SimplyGo")}
        />
      </Group>
    </Screen>
  );
}

/** Settings › Connections › Gmail. */
export function GmailScreen() {
  return (
    <Screen>
      <MailCard />
    </Screen>
  );
}

/** Settings › Account: profile, how you use Fortuna, appearance, password and tokens. */
export function AccountSettingsScreen({ navigation }: any) {
  const { mode, setMode } = useTheme();
  const workflow = useWorkflow();
  const user = useResource("getCurrentUser");
  const u = user.data;
  return (
    <Screen>
      <Card onPress={() => navigation.navigate("Profile")} accessibilityLabel="Edit profile" style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: BRAND, alignItems: "center", justifyContent: "center" }}>
          <Txt bold size={18} style={{ color: "#FFFFFF" }}>
            {(u?.name || "?").slice(0, 1).toUpperCase()}
          </Txt>
        </View>
        <View style={{ flex: 1 }}>
          <Txt bold size={19}>
            {u?.name || "Your profile"}
          </Txt>
          <Txt muted size={13}>
            @{u?.username} · {u?.baseCurrency}
          </Txt>
        </View>
        <Pill label="Edit" tone="purple" />
      </Card>
      <Group>
        <ListItem
          icon={workflow.mode === "daily" ? "today-outline" : "document-text-outline"}
          title="How you use Fortuna"
          subtitle={`${WORKFLOW_OPTIONS.find((o) => o.value === workflow.mode)?.label}${workflow.chosen ? "" : " (not chosen yet)"}`}
          onPress={() => navigation.navigate("Workflow")}
        />
        <ListItem icon="key-outline" title="Change password" onPress={() => navigation.navigate("Password")} />
        <ListItem icon="phone-portrait-outline" title="API tokens & sessions" onPress={() => navigation.navigate("Tokens")} />
      </Group>
      <Section title="Appearance">
        <Segmented values={["system", "light", "dark"]} labels={{ system: "System", light: "Light", dark: "Dark" }} value={mode} onChange={setMode} />
      </Section>
    </Screen>
  );
}
