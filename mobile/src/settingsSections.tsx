import React from "react";
import { RefreshControl, View } from "react-native";
import Constants from "expo-constants";
import { useApi, useResource } from "./api";
import { BRAND, Button, Card, confirm, Group, ListItem, Pill, Screen, Section, Segmented, Txt, useTheme } from "./ui";
import { ConnectionStatus } from "./connections";
import { currentTimeZone, useTimeZoneSettings } from "./timezone";
import { timeZoneLabel } from "../../frontend/shared/timezone";
import { emailSummary, simplyGoCardsText, simplyGoSummary } from "../../frontend/shared/connections";
import type { EmailReaderStatus } from "../../frontend/shared/emailReader";
import type { SimplyGoResult, SimplyGoStatus } from "../../frontend/shared/simplygo";
import { WORKFLOW_OPTIONS } from "../../frontend/shared/workflow";
import { SETTINGS_SECTIONS, type SettingsSectionKey } from "../../frontend/shared/settingsSections";
import { useWorkflow } from "./workflow";
import { SETTINGS_SECTION_SCREENS } from "./settingsRoutes";
import { isPhoneSession } from "../../frontend/shared/apiTokenScopes";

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

/** Settings › Rules & AI lives in rules.tsx. */
export { RulesSettingsScreen } from "./rules";

/**
 * Settings › Connections: the services Fortuna reads entries from, one card
 * each with its status, as on the web. Each opens its own screen.
 */
export function ConnectionsSettingsScreen({ navigation }: any) {
  const email = useResource<EmailReaderStatus>("getEmailReaderStatus");
  const simplygo = useResource<SimplyGoResult<SimplyGoStatus>>("getSimplyGoStatus");
  const sg = simplygo.data?.data;
  return (
    <Screen refreshControl={<RefreshControl refreshing={email.loading || simplygo.loading} onRefresh={() => void Promise.all([email.reload(), simplygo.reload()])} />}>
      {email.data ? (
        <ConnectionStatus icon="mail-outline" title="Gmail" summary={emailSummary(email.data, new Date(), currentTimeZone())} onPress={() => navigation.navigate("Gmail")} />
      ) : (
        <ListItem icon="mail-outline" title="Gmail" subtitle={email.error || "Loading…"} onPress={() => navigation.navigate("Gmail")} />
      )}
      {sg ? (
        <ConnectionStatus
          icon="bus-outline"
          title="SimplyGo"
          summary={simplyGoSummary(sg, currentTimeZone())}
          rows={sg.enabled && sg.cards.length ? [["Cards", simplyGoCardsText(sg)]] : undefined}
          onPress={() => navigation.navigate("SimplyGo")}
        />
      ) : (
        <ListItem
          icon="bus-outline"
          title="SimplyGo"
          subtitle={simplygo.error || simplygo.data?.error || "Loading…"}
          onPress={() => navigation.navigate("SimplyGo")}
        />
      )}
    </Screen>
  );
}

/** Settings › Account: profile, how you use Fortuna, appearance, time zone, password, signed-in phones and API tokens. */
export function AccountSettingsScreen({ navigation }: any) {
  const { mode, setMode } = useTheme();
  const workflow = useWorkflow();
  const timeZone = useTimeZoneSettings();
  const user = useResource("getCurrentUser");
  const tokens = useResource("getApiTokens");
  const u = user.data;
  const active = (tokens.data || []).filter((t: any) => !t.revokedAt && !(t.expiresAt && new Date(t.expiresAt) < new Date()));
  const phones = active.filter(isPhoneSession);
  const apiTokens = active.filter((t: any) => !isPhoneSession(t));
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
      </Group>
      <Section title="Appearance">
        <Segmented values={["system", "light", "dark"]} labels={{ system: "System", light: "Light", dark: "Dark" }} value={mode} onChange={setMode} />
      </Section>
      <Group>
        <ListItem
          icon="time-outline"
          title="Time zone"
          subtitle={`${timeZone.preference.useDevice ? "This phone's · " : ""}${timeZoneLabel(timeZone.zone)}`}
          onPress={() => navigation.navigate("TimeZone")}
        />
      </Group>
      <Group>
        <ListItem icon="lock-closed-outline" title="Password" value="Change" onPress={() => navigation.navigate("Password")} />
        <ListItem
          icon="phone-portrait-outline"
          title="Signed-in phones"
          value={tokens.data ? String(phones.length) : undefined}
          onPress={() => navigation.navigate("Phones")}
        />
        <ListItem
          icon="key-outline"
          title="API tokens"
          value={tokens.data ? (apiTokens.length ? apiTokens.map((t: any) => t.name).join(", ") : "None") : undefined}
          onPress={() => navigation.navigate("Tokens")}
        />
      </Group>
    </Screen>
  );
}
