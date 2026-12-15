import React, { useEffect, useState } from "react";
import { Platform, Pressable, RefreshControl, Switch, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import Constants from "expo-constants";
import { useApi, useResource } from "./api";
import {
  ActionMenu,
  Banner,
  BRAND,
  Button,
  Card,
  Chips,
  confirm,
  Empty,
  Field,
  fmtDate,
  Form,
  Group,
  Heading,
  humanize,
  IconBubble,
  Input,
  ListItem,
  money,
  MultiSelect,
  notice,
  Pill,
  plural,
  Screen,
  Section,
  Choice,
  Segmented,
  Sheet,
  Stat,
  StatGrid,
  State,
  styles,
  toast,
  tap,
  Txt,
  useTheme,
} from "./ui";
import { accountDisplay } from "../../frontend/shared/accounts";
import { CATEGORY_ICONS, categoryIconKey, categoryIonicon } from "../../frontend/shared/categoryIcons";
import { WORKFLOW_OPTIONS } from "../../frontend/shared/workflow";
import { ruleOriginLabel, ruleScopeText } from "../../frontend/shared/reviewTypes";
import { useWorkflow } from "./workflow";

const SCOPES = [
  "statements:write",
  "drafts:read",
  "drafts:write",
  "classification:write",
  "trips:read",
  "trips:write",
  "rules:read",
  "rules:write",
  "imports:commit",
  "parser:develop",
  "parser:approve",
  "accounts:read",
  "accounts:write",
  "analytics:read",
  "transactions:write",
  "transactions:review",
  "instructions:read",
  "instructions:write",
];
const DEFAULT_SCOPES = [
  "statements:write",
  "drafts:read",
  "drafts:write",
  "classification:write",
  "trips:read",
  "rules:read",
  "accounts:read",
  "accounts:write",
  "instructions:read",
];
/** "I mainly track daily" or "I mainly upload statements"; it only changes what comes first. */
function WorkflowChoice() {
  const { colors } = useTheme();
  const workflow = useWorkflow();
  return (
    <Section
      title="How you use Fortuna"
      hint="This changes what the dashboard and tabs show first. Every screen stays available either way."
    >
      <Group>
        {WORKFLOW_OPTIONS.map((option) => {
          const on = workflow.chosen && workflow.mode === option.value;
          return (
            <ListItem
              key={option.value}
              icon={option.value === "daily" ? "today-outline" : "document-text-outline"}
              title={option.label}
              subtitle={option.description}
              right={on ? <Ionicons name="checkmark" size={20} color={colors.purple} /> : undefined}
              onPress={() =>
                void workflow
                  .choose(option.value)
                  .then(() => toast("Saved"))
                  .catch(notice)
              }
            />
          );
        })}
      </Group>
    </Section>
  );
}
export function SettingsScreen({ navigation }: any) {
  const { signOut, session } = useApi();
  const { mode, setMode } = useTheme();
  const workflow = useWorkflow();
  const user = useResource("getCurrentUser");
  const patterns = useResource("getClassificationPatterns");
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
      <Section title="Appearance">
        <Segmented values={["system", "light", "dark"]} labels={{ system: "System", light: "Light", dark: "Dark" }} value={mode} onChange={setMode} />
      </Section>
      <Section title="Organize">
        <Group>
          <ListItem icon="pricetags-outline" title="Categories" onPress={() => navigation.navigate("Manage", { kind: "categories" })} />
          <ListItem icon="card-outline" title="Accounts" onPress={() => navigation.navigate("Accounts")} />
          <ListItem
            icon="cash-outline"
            title="Reimbursements"
            subtitle="Owed to me and unused money in"
            onPress={() => navigation.navigate("Reimbursements")}
          />
          <ListItem
            icon="notifications-outline"
            title="Sources"
            subtitle="Bank app notifications and alert emails the assistant watches"
            onPress={() => navigation.navigate("Sources")}
          />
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
        </Group>
      </Section>
      <Section title="Preferences">
        <Group>
          <ListItem
            icon={workflow.mode === "daily" ? "today-outline" : "document-text-outline"}
            title="How you use Fortuna"
            subtitle={`${WORKFLOW_OPTIONS.find((o) => o.value === workflow.mode)?.label}${workflow.chosen ? "" : " (not chosen yet)"}`}
            onPress={() => navigation.navigate("Preferences")}
          />
          <ListItem icon="sparkles-outline" title="Auto-labeling & analytics" subtitle={u ? (u.autoLabelEnabled ? `Auto-apply at ${Math.round(u.autoLabelThreshold * 100)}% confidence` : "Suggestions only") : undefined} onPress={() => navigation.navigate("Preferences")} />
          <ListItem icon="chatbubbles-outline" title="AI connection" onPress={() => navigation.navigate("AIConnection")} />
        </Group>
      </Section>
      <Section title="Security">
        <Group>
          <ListItem icon="key-outline" title="Change password" onPress={() => navigation.navigate("Password")} />
          <ListItem icon="phone-portrait-outline" title="API tokens & sessions" onPress={() => navigation.navigate("Tokens")} />
        </Group>
      </Section>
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
export function ProfileScreen({ navigation }: any) {
  const { call } = useApi();
  const user = useResource("getCurrentUser");
  return (
    <Screen>
      <Heading title="Your profile" />
      <State {...user} />
      {user.data && (
        <Card>
          <Form
            initial={{ name: user.data.name, username: user.data.username, email: user.data.email || "" }}
            fields={[
              { key: "name", label: "Name", required: true },
              { key: "username", label: "Username", required: true },
              { key: "email", label: "Email" },
            ]}
            onSave={async (v) => {
              await call("updateUserProfile", { ...v, email: v.email || null });
              toast("Profile saved");
              navigation.goBack();
            }}
          />
          <Txt muted size={12}>
            Base currency: {user.data.baseCurrency}
          </Txt>
        </Card>
      )}
    </Screen>
  );
}
export function PasswordScreen({ navigation }: any) {
  const { call } = useApi();
  return (
    <Screen>
      <Heading title="Change password" subtitle="Use at least 8 characters." />
      <Card>
        <Form
          submit="Change password"
          fields={[
            { key: "current", label: "Current password", type: "password", required: true },
            { key: "next", label: "New password", type: "password", required: true },
            { key: "confirm", label: "Confirm new password", type: "password", required: true },
          ]}
          onSave={async (v) => {
            if (v.next.length < 8) throw new Error("Use at least 8 characters");
            if (v.next !== v.confirm) throw new Error("New passwords do not match");
            await call("changePassword", v.current, v.next);
            toast("Password changed");
            navigation.goBack();
          }}
        />
      </Card>
    </Screen>
  );
}
export function PreferencesScreen() {
  const { call } = useApi();
  const user = useResource("getCurrentUser");
  const cats = useResource("getCategories", { scope: "settings" });
  const paylah = useResource("getPaylahInternalPreferenceState");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [threshold, setThreshold] = useState("");
  const [excluded, setExcluded] = useState<string[] | null>(null);
  useEffect(() => {
    if (user.data && enabled === null) {
      setEnabled(user.data.autoLabelEnabled);
      setThreshold(String(user.data.autoLabelThreshold));
    }
  }, [user.data, enabled]);
  const values = excluded ?? user.data?.analyticsExcludedCategoryIds ?? [];
  return (
    <Screen>
      <Heading title="Preferences" />
      <WorkflowChoice />
      <State {...user} />
      {user.data && (
        <>
          <Section title="Auto-labeling" hint="Fortuna suggests labels and categories from patterns it has learned. Auto-apply fills them in when it's confident enough.">
            <Card>
              <View style={styles.between}>
                <Txt style={{ flex: 1 }}>Automatically apply suggestions</Txt>
                <Switch accessibilityLabel="Automatically apply suggestions" value={!!enabled} onValueChange={setEnabled} />
              </View>
              <Input label="Minimum confidence (0 to 1)" value={threshold} keyboardType="decimal-pad" onChangeText={setThreshold} />
              <Chips values={["0.5", "0.7", "0.8", "0.9"]} value={threshold} onChange={setThreshold} />
              <Button
                title="Save auto-labeling"
                compact
                onPress={() => {
                  const n = Number(threshold);
                  if (!(n >= 0 && n <= 1)) return notice(new Error("Confidence must be between 0 and 1"));
                  void call("updateAutoLabelSettings", !!enabled, n)
                    .then(() => toast("Auto-labeling saved"))
                    .catch(notice);
                }}
              />
            </Card>
          </Section>
          <Section title="Leave out of analytics" hint="Spending in these categories is ignored by reports and insights.">
            <MultiSelect
              options={(cats.data || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color }))}
              value={values}
              onChange={setExcluded}
            />
            <Button
              title="Save exclusions"
              compact
              disabled={excluded === null}
              onPress={() =>
                void call("updateAnalyticsExcludedCategories", values)
                  .then(() => {
                    toast("Analytics exclusions saved");
                    setExcluded(null);
                    return user.reload();
                  })
                  .catch(notice)
              }
            />
          </Section>
        </>
      )}
      {user.data && (
        <Section title="Reimbursable spending">
          <Card>
            <View style={styles.between}>
              <View style={{ flex: 1 }}>
                <Txt>Count reimbursable spending as mine</Txt>
                <Txt muted size={12}>
                  Off: what others owe you is shown apart from your spending. On: it counts until it is repaid.
                </Txt>
              </View>
              <Switch
                accessibilityLabel="Count reimbursable spending as mine"
                value={!!user.data.analyticsCountReimbursable}
                onValueChange={(v) =>
                  void call("updateAnalyticsCountReimbursable", v)
                    .then(() => user.reload())
                    .catch(notice)
                }
              />
            </View>
          </Card>
        </Section>
      )}
      {paylah.data && (
        <Section title="PayLah">
          <Card>
            <View style={styles.between}>
              <View style={{ flex: 1 }}>
                <Txt>Treat PayLah transfers as internal</Txt>
                <Txt muted size={12}>
                  Turning this on also updates earlier DBS statements.
                </Txt>
              </View>
              <Switch
                accessibilityLabel="Treat PayLah transfers as internal"
                value={!!paylah.data.enabled}
                onValueChange={(v) =>
                  void call("setPaylahInternalPreference", v)
                    .then((r: any) => {
                      toast(v && r?.updatedCount ? `Marked ${r.updatedCount} earlier rows internal` : "PayLah preference saved");
                      return paylah.reload();
                    })
                    .catch(notice)
                }
              />
            </View>
          </Card>
        </Section>
      )}
    </Screen>
  );
}
/** An import rule: what it matches and sets, where it came from, how often it's used, and an on/off switch. */
function RuleRow({ rule, onOpen, onChanged }: { rule: any; onOpen: () => void; onChanged: () => Promise<any> | void }) {
  const { call } = useApi();
  const [showExamples, setShowExamples] = useState(false);
  const examples: any[] = rule.examples || [];
  const scope = ruleScopeText(rule);
  const used = rule.hitCount
    ? `Used ${plural(rule.hitCount, "time")}${rule.lastHitAt ? `, last on ${fmtDate(rule.lastHitAt)}` : ""}`
    : null;
  return (
    <View>
      <ListItem
        icon={rule.markInternal ? "swap-horizontal-outline" : "git-branch-outline"}
        tone={rule.enabled ? "purple" : "neutral"}
        title={rule.name}
        subtitle={
          <View style={{ gap: 2 }}>
            <Txt muted size={13} numberOfLines={2}>
              {`${rule.matchType === "always" ? "Always" : `“${rule.matchValue}”`} → ${[
                rule.setLabel && `label ${rule.setLabel}`,
                rule.setCategoryName,
                rule.markInternal && "internal",
              ]
                .filter(Boolean)
                .join(", ") || "no change"}${rule.parserId ? ` · ${rule.parserId}` : ""}`}
            </Txt>
            <Txt muted size={12}>
              {[ruleOriginLabel(rule.origin), scope].filter(Boolean).join(" · ")}
            </Txt>
            {!!rule.reason && (
              <Txt muted size={12} numberOfLines={3}>
                {rule.reason}
              </Txt>
            )}
            {!!used && (
              <Txt muted size={12}>
                {used}
              </Txt>
            )}
          </View>
        }
        right={
          <View style={[styles.row, { gap: 6 }]}>
            {!!rule.undoneAt && <Pill label="Undone" tone="amber" />}
            <Switch
              accessibilityLabel={`${rule.name} on`}
              value={!!rule.enabled}
              onValueChange={(enabled) =>
                void call("updateImportRule", rule.id, { enabled })
                  .then(() => {
                    toast(enabled ? "Rule on" : "Rule off");
                    return onChanged();
                  })
                  .catch(notice)
              }
            />
          </View>
        }
        onPress={onOpen}
      />
      {examples.length > 0 && (
        <View style={{ paddingLeft: 46, paddingRight: 14, paddingBottom: 10, gap: 4 }}>
          <Button
            title={showExamples ? "Hide examples" : plural(examples.length, "example")}
            compact
            ghost
            style={{ alignSelf: "flex-start", paddingHorizontal: 0 }}
            onPress={() => setShowExamples(!showExamples)}
          />
          {showExamples &&
            examples.map((e) => (
              <View key={e.id} style={[styles.between, { gap: 8 }]}>
                <Txt size={13} numberOfLines={1} style={{ flex: 1 }}>
                  {fmtDate(e.date, false)} · {e.label || e.description}
                  {e.category ? ` · ${e.category}` : ""}
                </Txt>
                <Txt mono size={13} muted>
                  {e.amountIn ? `+${money(e.amountIn)}` : `-${money(e.amountOut || 0)}`}
                </Txt>
              </View>
            ))}
        </View>
      )}
    </View>
  );
}
const configs: Record<string, { title: string; get: string; noun: string; subtitle: string }> = {
  categories: { title: "Categories", get: "getCategories", noun: "category", subtitle: "Regular categories also appear on trips. Trip-only categories stay off the main ledger." },
  rules: { title: "Import rules", get: "getImportRules", noun: "rule", subtitle: "Applied in priority order to rows as statements import." },
};
export function ManageScreen({ route, navigation }: any) {
  const { kind } = route.params;
  const config = configs[kind];
  const { call } = useApi();
  const result = useResource(config.get, ...(kind === "categories" ? [{ scope: "management" }] : []));
  const [bootstrapped, setBootstrapped] = useState(false);
  useEffect(() => {
    if (kind !== "rules" || bootstrapped) return;
    setBootstrapped(true);
    void call("bootstrapDefaultImportRules")
      .then(() => result.reload())
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  const rows = [...(result.data || [])].sort((a: any, b: any) =>
    kind === "rules" ? Number(a.sortOrder) - Number(b.sortOrder) : 0,
  );
  return (
    <Screen refreshControl={<RefreshControl refreshing={result.loading && !!result.data} onRefresh={result.reload} />}>
      <Heading
        title={config.title}
        subtitle={config.subtitle || undefined}
        right={<Button title="Add" compact icon="add" onPress={() => navigation.navigate("ManageEditor", { kind })} />}
      />
      <State {...result} />
      {result.data?.length === 0 && (
        <Card>
          <Empty title={`No ${config.title.toLowerCase()} yet`} action={`Add ${config.noun}`} onAction={() => navigation.navigate("ManageEditor", { kind })} />
        </Card>
      )}
      <Group>
        {rows.map((item: any) =>
          kind === "categories" ? (
            <ListItem
              key={item.id}
              left={<IconBubble icon={categoryIonicon(item)} color={item.color} size={32} />}
              title={item.name}
              right={item.tripOnly ? <Pill label="Trip" tone="blue" /> : undefined}
              onPress={() => navigation.navigate("ManageEditor", { kind, item })}
            />
          ) : (
            <RuleRow
              key={item.id}
              rule={item}
              onOpen={() => navigation.navigate("ManageEditor", { kind, item })}
              onChanged={result.reload}
            />
          ),
        )}
      </Group>
    </Screen>
  );
}
export function ManageEditorScreen({ route, navigation }: any) {
  const { kind, item } = route.params;
  const { call } = useApi();
  const cats = useResource("getCategories", { scope: kind === "categories" ? "management" : "main" });
  const parsers = useResource(kind === "rules" ? "getAvailableParsers" : "", "bank");
  const accounts = useResource(kind === "rules" ? "getAccountNumbers" : "");
  const parserRows = Array.isArray(parsers.data) ? parsers.data : parsers.data?.parsers || [];
  const [tripOnly, setTripOnly] = useState(Boolean(item?.tripOnly));
  const [target, setTarget] = useState("");
  const needsMove = kind === "categories" && item?.inUse;
  const fieldMap: Record<string, Field[]> = {
    categories: [
      { key: "name", label: "Name", required: true },
      { key: "color", label: "Color", type: "color", required: true },
    ],
    rules: [
      { key: "name", label: "Rule name", required: true },
      {
        key: "parserId",
        label: "Parser",
        options: [{ label: "All parsers", value: null }, ...parserRows.map((p: any) => ({ label: p.name || p.id, value: p.id }))],
      },
      {
        key: "accountIdentifier",
        label: "Account",
        options: [{ label: "All accounts", value: null }, ...(accounts.data || []).map((a: any) => ({ label: accountDisplay(a), value: a.accountIdentifier }))],
      },
      {
        key: "matchType",
        label: "When to apply",
        options: [
          { label: "Description contains", value: "description_contains" },
          { label: "Always", value: "always" },
        ],
      },
      { key: "matchValue", label: "Description text" },
      { key: "caseSensitive", label: "Case sensitive", type: "boolean" },
      { key: "setLabel", label: "Set label" },
      {
        key: "setCategoryName",
        label: "Set category",
        options: [{ label: "Keep category", value: null }, ...(cats.data || []).map((c: any) => ({ label: c.name, value: c.name, color: c.color }))],
      },
      { key: "markInternal", label: "Mark as internal transfer", type: "boolean" },
      { key: "enabled", label: "Enabled", type: "boolean" },
      { key: "sortOrder", label: "Priority (lower runs first)", type: "number" },
    ],
    patterns: [
      {
        key: "status",
        label: "Status",
        options: [
          { label: "Auto-apply", value: "auto_apply" },
          { label: "Disabled", value: "disabled" },
          { label: "Unresolved", value: "unresolved" },
        ],
      },
      { key: "label", label: "Label" },
      {
        key: "categoryId",
        label: "Category",
        options: [{ label: "No category", value: null }, ...(cats.data || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color }))],
      },
      { key: "markInternal", label: "Mark as internal transfer", type: "boolean" },
    ],
  };
  const fields = fieldMap[kind];
  const defaults: any = { color: "#5750F1", enabled: true, matchType: "description_contains", caseSensitive: false, markInternal: false, sortOrder: 0 };
  const initial = Object.fromEntries(fields.map((f) => [f.key, item?.[f.key] ?? defaults[f.key] ?? ""]));
  const [icon, setIcon] = useState<string | null>(kind === "categories" && item ? categoryIconKey(item) : null);
  const [color, setColor] = useState<string>(initial.color || BRAND);
  const noun = kind === "categories" ? "category" : kind === "rules" ? "rule" : "learned rule";
  return (
    <Screen>
      <Heading title={`${item ? "Edit" : "New"} ${noun}`} subtitle={kind === "patterns" ? `“${item.patternValue}”` : tripOnly ? "Only shown on trips." : undefined} />
      <Card>
        <Form
          initial={initial}
          fields={fields}
          onChange={kind === "categories" ? (v) => setColor(v.color) : undefined}
          onSave={async (v) => {
            if (v.color && !/^#[\da-f]{6}$/i.test(v.color)) throw new Error("Use a six-digit hex color, such as #5750F1");
            if (kind === "rules" && v.matchType === "description_contains" && !String(v.matchValue || "").trim())
              throw new Error("Enter the description text to match");
            if (kind === "categories")
              await call(
                item ? "updateCategory" : "createCategory",
                ...(item ? [item.id, v.name, v.color, icon] : [v.name, v.color, icon, tripOnly]),
              );
            else if (kind === "rules")
              await call(item ? "updateImportRule" : "createImportRule", ...(item ? [item.id, v] : [v]));
            else await call("updateClassificationPattern", item.id, v);
            toast(`${noun[0].toUpperCase()}${noun.slice(1)} saved`);
            navigation.goBack();
          }}
        >
          {kind === "categories" && !item && (
            <Segmented values={["regular", "trips"]} labels={{ regular: "Regular", trips: "Trip only" }}
              value={tripOnly ? "trips" : "regular"} onChange={(value) => setTripOnly(value === "trips")} />
          )}
          {kind === "categories" && <IconPicker value={icon} color={color} onChange={setIcon} />}
        </Form>
      </Card>
      {needsMove && (
        <Card>
          <State {...cats} />
          <Choice label="Before deleting, move trip entries to" value={target} onChange={setTarget}
            options={(cats.data || []).filter((category: any) => category.id !== item.id)
              .map((category: any) => ({ value: category.id, label: category.name, color: category.color }))} />
        </Card>
      )}
      {item && kind !== "patterns" && (
        <Button
          disabled={needsMove && !target}
          title={`Delete ${noun}`}
          danger
          secondary
          icon="trash-outline"
          onPress={() =>
            confirm(`Delete this ${noun}?`, needsMove ? "Move its entries to the selected category and delete it?" : "This cannot be undone.", async () => {
              await call(kind === "categories" ? "deleteCategory" : "deleteImportRule", item.id, ...(needsMove ? [target] : []));
              toast(`${noun[0].toUpperCase()}${noun.slice(1)} deleted`);
              navigation.goBack();
            }, "Delete")
          }
        />
      )}
    </Screen>
  );
}
function IconPicker({ value, color, onChange }: { value: string | null; color: string; onChange: (key: string) => void }) {
  const { colors } = useTheme();
  const tint = /^#[\da-f]{6}$/i.test(color) ? color : colors.purple;
  const current = CATEGORY_ICONS.find((i) => i.key === value);
  return (
    <View style={{ gap: 8 }}>
      <Txt muted size={13} bold>
        Icon{current ? ` · ${current.label}` : ""}
      </Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {CATEGORY_ICONS.map((i) => {
          const selected = i.key === value;
          return (
            <Pressable
              key={i.key}
              accessibilityRole="button"
              accessibilityLabel={i.label}
              accessibilityState={{ selected }}
              onPress={() => {
                tap();
                onChange(i.key);
              }}
              style={{
                width: 44,
                height: 44,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: selected ? tint : colors.line,
                backgroundColor: selected ? `${tint}22` : colors.card,
              }}
            >
              <Ionicons name={i.ionicon} size={22} color={selected ? tint : colors.muted} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
const STATUS_TONE: Record<string, any> = { auto_apply: "green", disabled: "neutral", unresolved: "amber" };
export function PatternsScreen({ navigation }: any) {
  const { call } = useApi();
  const patterns = useResource("getClassificationPatterns");
  const applied = useResource("getAppliedClassificationSummary");
  const cats = useResource("getCategories", { scope: "settings" });
  const [filter, setFilter] = useState("All");
  const all: any[] = patterns.data || [];
  const groups: Record<string, any[]> = {
    All: all,
    "Auto-apply": all.filter((p) => p.status === "auto_apply"),
    Disabled: all.filter((p) => p.status === "disabled"),
    Unresolved: all.filter((p) => p.status === "unresolved"),
    Ambiguous: all.filter((p) => p.status !== "unresolved" && p.conflictCount > 0),
  };
  const catName = (id: string) => (cats.data || []).find((c: any) => c.id === id)?.name;
  const setStatus = (p: any, status: string) =>
    void call("updateClassificationPattern", p.id, { status })
      .then(() => {
        toast(status === "auto_apply" ? "Auto-apply on" : "Rule disabled");
        return patterns.reload();
      })
      .catch(notice);
  return (
    <Screen refreshControl={<RefreshControl refreshing={patterns.loading && !!patterns.data} onRefresh={patterns.reload} />}>
      <Heading
        title="Learned rules"
        right={
          <ActionMenu
            actions={[
              {
                label: "Rebuild from my transactions",
                icon: "refresh",
                onPress: () =>
                  confirm("Rebuild learned rules?", "Learn classification patterns again from your existing transactions.", async () => {
                    const r = await call("rebuildClassificationPatterns");
                    toast(`Rebuilt ${r?.rebuiltCount ?? ""} rules`.replace("  ", " "));
                    await patterns.reload();
                  }),
              },
            ]}
          />
        }
      />
      <StatGrid>
        <Stat label="Learned" value={String(all.length)} />
        <Stat tone="green" label="Auto-apply" value={String(groups["Auto-apply"].length)} />
        <Stat tone="neutral" label="Disabled" value={String(groups.Disabled.length)} />
        <Stat tone="amber" label="Unresolved" value={String(groups.Unresolved.length)} />
      </StatGrid>
      <Chips values={Object.keys(groups)} value={filter} onChange={setFilter} counts={Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length]))} />
      <State {...patterns} />
      {patterns.data && groups[filter].length === 0 && (
        <Card>
          <Empty icon="bulb-outline" title="Nothing here" message="Label a few transactions, then rebuild to learn rules." />
        </Card>
      )}
      {groups[filter].map((p: any) => {
        const outcome = [p.label, catName(p.categoryId) || p.category?.name, p.markInternal && "Internal"].filter(Boolean).join(" · ");
        return (
          <Card key={p.id} style={{ gap: 8 }}>
            <View style={styles.between}>
              <Txt bold numberOfLines={1} style={{ flex: 1 }}>
                {p.patternValue}
              </Txt>
              <Pill label={humanize(p.status)} tone={STATUS_TONE[p.status]} />
            </View>
            <Txt muted size={12}>
              {humanize(p.patternType)} · {p.parserId || "any parser"} · {p.direction === "in" ? "money in" : p.direction === "out" ? "money out" : "either"}
            </Txt>
            <Txt size={14}>→ {outcome || "No outcome yet"}</Txt>
            <Txt muted size={12}>
              {Math.round(Number(p.confidence) * 100)}% confident · {p.supportCount} seen{p.conflictCount ? ` · ${p.conflictCount} conflicts` : ""} · {p.appliedCount} applied
            </Txt>
            <View style={styles.row}>
              {p.status !== "auto_apply" && <Button title="Auto-apply" compact secondary icon="flash-outline" style={{ flex: 1 }} onPress={() => setStatus(p, "auto_apply")} />}
              {p.status !== "disabled" && <Button title="Disable" compact secondary icon="pause-outline" style={{ flex: 1 }} onPress={() => setStatus(p, "disabled")} />}
              <Button title="Edit" compact ghost icon="create-outline" style={{ flex: 1 }} onPress={() => navigation.navigate("ManageEditor", { kind: "patterns", item: p })} />
            </View>
          </Card>
        );
      })}
      {applied.data?.length > 0 && (
        <Section title="Recently applied">
          <Group>
            {applied.data.map((a: any) => (
              <ListItem key={a.id} icon="checkmark-done-outline" tone="green" title={a.name} subtitle={a.exampleDescription} value={`${a.appliedCount}×`} />
            ))}
          </Group>
        </Section>
      )}
    </Screen>
  );
}
export function TokensScreen() {
  const { call } = useApi();
  const result = useResource("getApiTokens");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [days, setDays] = useState("365");
  const [selected, setSelected] = useState<string[]>(DEFAULT_SCOPES);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>, message: string) => {
    setBusy(true);
    try {
      const r = await fn();
      if (r?.token) setToken(r.token);
      toast(message);
      await result.reload();
    } catch (e) {
      notice(e);
    } finally {
      setBusy(false);
    }
  };
  const status = (t: any) =>
    t.revokedAt ? "Revoked" : t.expiresAt && new Date(t.expiresAt) < new Date() ? "Expired" : "Active";
  const sessions = (result.data || []).filter((t: any) => t.scopes.includes("mobile:session"));
  const tokens = (result.data || []).filter((t: any) => !t.scopes.includes("mobile:session"));
  const row = (t: any) => (
    <ListItem
      key={t.id}
      icon={t.scopes.includes("mobile:session") ? "phone-portrait-outline" : "key-outline"}
      tone={status(t) === "Active" ? "purple" : "neutral"}
      title={t.name}
      subtitle={`${status(t)} · ${t.expiresAt ? `expires ${fmtDate(t.expiresAt)}` : "no expiry"}${t.lastUsedAt ? ` · used ${fmtDate(t.lastUsedAt)}` : " · never used"}${t.scopes.includes("mobile:session") ? "" : `\n${t.scopes.join(", ")}`}`}
      right={
        !t.revokedAt ? (
          <ActionMenu
            title={t.name}
            actions={[
              !t.scopes.includes("mobile:session") && {
                label: "Rotate token",
                icon: "refresh",
                hint: "The current token stops working immediately",
                onPress: () => confirm("Rotate token?", "The existing token will stop working immediately.", () => run(() => call("rotateApiToken", t.id), "Token rotated")),
              },
              {
                label: "Revoke access",
                icon: "close-circle-outline",
                danger: true,
                onPress: () => confirm("Revoke access?", "This token or device session will stop working.", () => run(() => call("revokeApiToken", t.id), "Access revoked"), "Revoke"),
              },
            ]}
          />
        ) : undefined
      }
    />
  );
  return (
    <Screen refreshControl={<RefreshControl refreshing={result.loading && !!result.data} onRefresh={result.reload} />}>
      <Heading
        title="Tokens & sessions"
        right={<Button title="New token" compact icon="add" onPress={() => setCreating(true)} />}
      />
      {!!token && (
        <Banner
          tone="green"
          icon="key-outline"
          title="Copy this token now"
          message={`It is shown only once. Keep it private.\n\n${token}`}
          action="I’ve saved it"
          onAction={() => setToken("")}
        />
      )}
      {!!token && (
        <Card>
          <Txt selectable mono size={13}>
            {token}
          </Txt>
        </Card>
      )}
      <State {...result} />
      <Section title="API tokens">
        {tokens.length ? <Group>{tokens.map(row)}</Group> : <Card><Empty icon="key-outline" title="No API tokens" message="Create one to connect an assistant such as Hermes." /></Card>}
      </Section>
      <Section title="Signed-in devices">
        <Group>{sessions.map(row)}</Group>
      </Section>
      <Sheet
        visible={creating}
        onClose={() => setCreating(false)}
        title="New API token"
        footer={
          <Button
            title="Create token"
            loading={busy}
            disabled={busy || !name.trim() || !selected.length}
            onPress={() => {
              const d = days.trim();
              if (d && !(Number(d) > 0)) return notice(new Error("Expiry must be a number of days, or blank for none"));
              setCreating(false);
              void run(() => call("createApiToken", { name: name.trim(), scopes: selected, expiresInDays: d ? Number(d) : null }), "Token created");
              setName("");
            }}
          />
        }
      >
        <Input label="Token name" value={name} onChangeText={setName} placeholder="e.g. Hermes" />
        <Input label="Expires in days" value={days} keyboardType="number-pad" hint="Leave blank for a token that never expires." onChangeText={setDays} />
        <Section title="Allowed actions" action="Defaults" onAction={() => setSelected(DEFAULT_SCOPES)}>
          <MultiSelect options={SCOPES.map((s) => ({ label: s, value: s }))} value={selected} onChange={setSelected} />
        </Section>
      </Sheet>
    </Screen>
  );
}
