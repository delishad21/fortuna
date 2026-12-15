import React, { useState } from "react";
import { Platform, Pressable, RefreshControl, Switch, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi, useResource } from "./api";
import {
  ActionMenu,
  Banner,
  BRAND,
  Button,
  Card,
  confirm,
  Empty,
  Field,
  fmtDate,
  Form,
  Group,
  Heading,
  IconBubble,
  Input,
  ListItem,
  MultiSelect,
  notice,
  Pill,
  Screen,
  Section,
  Choice,
  Segmented,
  Sheet,
  State,
  styles,
  toast,
  tap,
  Txt,
  useTheme,
} from "./ui";
import { CATEGORY_ICONS, categoryIconKey, categoryIonicon } from "../../frontend/shared/categoryIcons";
import { WORKFLOW_OPTIONS } from "../../frontend/shared/workflow";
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
/** Settings › Account › How you use Fortuna. */
export function WorkflowScreen() {
  return (
    <Screen>
      <WorkflowChoice />
    </Screen>
  );
}
/** Settings › Categories › Spending totals: categories analytics leaves out, and reimbursable spending. */
export function SpendingTotalsScreen() {
  const { call } = useApi();
  const user = useResource("getCurrentUser");
  const cats = useResource("getCategories", { scope: "settings" });
  const [excluded, setExcluded] = useState<string[] | null>(null);
  const values = excluded ?? user.data?.analyticsExcludedCategoryIds ?? [];
  return (
    <Screen>
      <Heading title="Spending totals" />
      <State {...user} />
      {user.data && (
        <>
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
    </Screen>
  );
}
const configs: Record<string, { title: string; get: string; noun: string; subtitle: string }> = {
  categories: { title: "Categories", get: "getCategories", noun: "category", subtitle: "Regular categories also appear on trips. Trip-only categories stay off the main ledger." },
};
export function ManageScreen({ route, navigation }: any) {
  const { kind } = route.params;
  const config = configs[kind];
  const result = useResource(config.get, ...(kind === "categories" ? [{ scope: "management" }] : []));
  const rows: any[] = result.data || [];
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
        {rows.map((item: any) => (
          <ListItem
            key={item.id}
            left={<IconBubble icon={categoryIonicon(item)} color={item.color} size={32} />}
            title={item.name}
            right={item.tripOnly ? <Pill label="Trip" tone="blue" /> : undefined}
            onPress={() => navigation.navigate("ManageEditor", { kind, item })}
          />
        ))}
      </Group>
    </Screen>
  );
}
export function ManageEditorScreen({ route, navigation }: any) {
  const { kind, item } = route.params;
  const { call } = useApi();
  const cats = useResource("getCategories", { scope: kind === "categories" ? "management" : "main" });
  const [tripOnly, setTripOnly] = useState(Boolean(item?.tripOnly));
  const [target, setTarget] = useState("");
  const needsMove = kind === "categories" && item?.inUse;
  const fieldMap: Record<string, Field[]> = {
    categories: [
      { key: "name", label: "Name", required: true },
      { key: "color", label: "Color", type: "color", required: true },
    ],
    patterns: [
      {
        key: "status",
        label: "Status",
        options: [
          { label: "Used automatically", value: "auto_apply" },
          { label: "Not used", value: "disabled" },
          { label: "Not trusted: no clear answer", value: "unresolved" },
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
  const defaults: any = { color: "#5750F1", markInternal: false };
  const initial = Object.fromEntries(fields.map((f) => [f.key, item?.[f.key] ?? defaults[f.key] ?? ""]));
  const [icon, setIcon] = useState<string | null>(kind === "categories" && item ? categoryIconKey(item) : null);
  const [color, setColor] = useState<string>(initial.color || BRAND);
  const noun = kind === "categories" ? "category" : "learned pattern";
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
            if (kind === "categories")
              await call(
                item ? "updateCategory" : "createCategory",
                ...(item ? [item.id, v.name, v.color, icon] : [v.name, v.color, icon, tripOnly]),
              );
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
              await call("deleteCategory", item.id, ...(needsMove ? [target] : []));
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
