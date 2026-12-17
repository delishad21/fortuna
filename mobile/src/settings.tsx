import React, { useState } from "react";
import { Platform, Pressable, RefreshControl, Switch, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi, useResource } from "./api";
import {
  RADIUS,
  ActionMenu,
  Banner,
  BRAND,
  Button,
  Card,
  confirm,
  Empty,
  Field,
  fmtDate,
  fmtWhen,
  fmtWhenTime,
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
  SearchBar,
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
import { FILL_INK, solidFill } from "../../frontend/shared/tint";
import { WORKFLOW_OPTIONS } from "../../frontend/shared/workflow";
import { useWorkflow } from "./workflow";
import { useTimeZoneSettings } from "./timezone";
import { matchesTimeZone, timeZoneLabel, timeZoneOptions } from "../../frontend/shared/timezone";
import {
  API_TOKEN_SCOPES,
  DEFAULT_HERMES_SCOPES,
  SCOPE_GROUPS,
  SCOPE_LABELS,
  isPhoneSession,
  scopeGroupState,
  scopeSummary,
  toggleScopeGroup,
} from "../../frontend/shared/apiTokenScopes";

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
      <Heading subtitle="Use at least 8 characters." />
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
const ZONES_SHOWN = 80;
/** Settings › Account › Time zone: Singapore unless changed, or follow the phone. */
export function TimeZoneScreen() {
  const { colors } = useTheme();
  const { zone, preference, update } = useTimeZoneSettings();
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const options = React.useMemo(() => timeZoneOptions(), []);
  const matches = options.filter((option) => matchesTimeZone(option, query));
  const save = (input: { timezone?: string; useDevice?: boolean }) => {
    setSaving(true);
    void update(input)
      .then(() => toast("Saved"))
      .catch(notice)
      .finally(() => setSaving(false));
  };
  return (
    <Screen>
      <Section hint="When your day starts, and the dates and times shown for imports, syncs and sign-ins.">
        <Card>
          <View style={styles.between}>
            <View style={{ flex: 1 }}>
              <Txt>Use device time zone</Txt>
              <Txt muted size={12}>
                Follow this phone&apos;s time zone instead. Each device keeps its own.
              </Txt>
            </View>
            <Switch
              accessibilityLabel="Use device time zone"
              value={preference.useDevice}
              disabled={saving}
              onValueChange={(next) => save({ useDevice: next })}
            />
          </View>
        </Card>
        <Group>
          <ListItem icon="time-outline" title={timeZoneLabel(zone)} subtitle={`Now ${fmtWhenTime(new Date())}`} />
        </Group>
      </Section>
      {!preference.useDevice && (
        <Section title="Choose a time zone">
          <SearchBar value={query} onChangeText={setQuery} placeholder="Search city or GMT+8" label="Search time zones" />
          <Group>
            {matches.slice(0, ZONES_SHOWN).map((option) => (
              <ListItem
                key={option.value}
                title={option.label}
                disabled={saving}
                chevron={false}
                right={option.value === zone ? <Ionicons name="checkmark" size={20} color={colors.purple} /> : undefined}
                onPress={() => option.value !== zone && save({ timezone: option.value })}
              />
            ))}
          </Group>
          {matches.length > ZONES_SHOWN ? (
            <Txt muted size={12}>
              {`${matches.length - ZONES_SHOWN} more: search to find them.`}
            </Txt>
          ) : !matches.length ? (
            <Txt muted size={12}>
              No time zone matches.
            </Txt>
          ) : null}
        </Section>
      )}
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
        options: [{ label: "No category", value: null }, ...(cats.data || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null }))],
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
              .map((category: any) => ({ value: category.id, label: category.name, color: category.color, icon: category.icon ?? null }))} />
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
export function IconPicker({ value, color, onChange }: { value: string | null; color: string; onChange: (key: string) => void }) {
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
                borderRadius: RADIUS.control,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: selected ? solidFill(tint).fill : colors.line,
                backgroundColor: selected ? solidFill(tint).fill : colors.card,
              }}
            >
              <Ionicons name={i.ionicon} size={22} color={selected ? FILL_INK : colors.muted} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
/** The token rows of Settings › Account: name, state, last use, and what it can do. */
function tokenStatus(t: any) {
  return t.revokedAt ? "Revoked" : t.expiresAt && new Date(t.expiresAt) < new Date() ? "Expired" : "Active";
}
function useTokens() {
  const { call } = useApi();
  const result = useResource("getApiTokens");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>, message: string) => {
    setBusy(true);
    try {
      const r = await fn();
      toast(message);
      await result.reload();
      return r;
    } catch (e) {
      notice(e);
    } finally {
      setBusy(false);
    }
  };
  return { call, result, busy, run };
}
/** Settings › Account › Signed-in phones. */
export function PhonesScreen() {
  const { call, result, run } = useTokens();
  const phones = (result.data || []).filter((t: any) => isPhoneSession(t) && tokenStatus(t) === "Active");
  return (
    <Screen refreshControl={<RefreshControl refreshing={result.loading && !!result.data} onRefresh={result.reload} />}>
      <Heading subtitle="Phones where you're signed in to the Fortuna app." />
      <State {...result} />
      {result.data &&
        (phones.length ? (
          <Group>
            {phones.map((t: any) => (
              <ListItem
                key={t.id}
                icon="phone-portrait-outline"
                title={t.name}
                subtitle={`Last used ${t.lastUsedAt ? fmtWhen(t.lastUsedAt) : "never"} · ${t.expiresAt ? `expires ${fmtWhen(t.expiresAt)}` : "no expiry"}`}
                right={
                  <ActionMenu
                    title={t.name}
                    actions={[
                      {
                        label: "Sign out",
                        icon: "log-out-outline",
                        danger: true,
                        onPress: () =>
                          confirm("Sign this phone out?", "It will need your password to sign in again.", () => run(() => call("revokeApiToken", t.id), "Signed out"), "Sign out"),
                      },
                    ]}
                  />
                }
              />
            ))}
          </Group>
        ) : (
          <Card>
            <Empty icon="phone-portrait-outline" title="No phones are signed in" />
          </Card>
        ))}
    </Screen>
  );
}
/** Settings › Account › API tokens, with the form behind "New token". */
export function TokensScreen() {
  const { call, result, busy, run } = useTokens();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("Hermes MCP");
  const [days, setDays] = useState("365");
  const [selected, setSelected] = useState<string[]>([...DEFAULT_HERMES_SCOPES]);
  const [advanced, setAdvanced] = useState(false);
  const [showInactive, setShowInactive] = useState(false);
  const [token, setToken] = useState("");
  const all = (result.data || []).filter((t: any) => !isPhoneSession(t));
  const active = all.filter((t: any) => tokenStatus(t) === "Active");
  const inactive = all.filter((t: any) => tokenStatus(t) !== "Active");
  const row = (t: any) => (
    <ListItem
      key={t.id}
      icon="key-outline"
      tone={tokenStatus(t) === "Active" ? "purple" : "neutral"}
      title={t.name}
      subtitle={`${tokenStatus(t) === "Active" ? "" : `${tokenStatus(t)} · `}Last used ${t.lastUsedAt ? fmtWhen(t.lastUsedAt) : "never"} · ${t.expiresAt ? `expires ${fmtWhen(t.expiresAt)}` : "no expiry"}\n${scopeSummary(t.scopes)}`}
      right={
        tokenStatus(t) === "Active" ? (
          <ActionMenu
            title={t.name}
            actions={[
              {
                label: "Rotate token",
                icon: "refresh",
                hint: "The current token stops working immediately",
                onPress: () =>
                  confirm("Rotate token?", "The existing token will stop working immediately.", async () => {
                    const r = await run(() => call("rotateApiToken", t.id), "Token rotated");
                    if (r?.token) setToken(r.token);
                  }),
              },
              {
                label: "Revoke",
                icon: "close-circle-outline",
                danger: true,
                onPress: () => confirm("Revoke this token?", "Whatever uses it loses access immediately.", () => run(() => call("revokeApiToken", t.id), "Token revoked"), "Revoke"),
              },
            ]}
          />
        ) : undefined
      }
    />
  );
  const groupValues = SCOPE_GROUPS.filter((g) => scopeGroupState(g, selected) !== "none").map((g) => g.key);
  return (
    <Screen refreshControl={<RefreshControl refreshing={result.loading && !!result.data} onRefresh={result.reload} />}>
      <Heading
        subtitle="For an assistant such as Hermes. Give each one its own token."
        right={<Button title="New token" compact icon="add" onPress={() => setCreating(true)} />}
      />
      {!!token && (
        <Banner
          tone="green"
          icon="key-outline"
          title="Copy this token now"
          message="It is shown only once. Keep it private."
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
      {result.data &&
        (active.length ? (
          <Group>{active.map(row)}</Group>
        ) : (
          <Card>
            <Empty icon="key-outline" title="No API tokens" message="Create one to connect an assistant such as Hermes." action="New token" onAction={() => setCreating(true)} />
          </Card>
        ))}
      {inactive.length > 0 && (
        <Section title="Revoked or expired" action={showInactive ? "Hide" : `Show ${inactive.length}`} onAction={() => setShowInactive((v) => !v)}>
          {showInactive && <Group>{inactive.map(row)}</Group>}
        </Section>
      )}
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
              void run(() => call("createApiToken", { name: name.trim(), scopes: selected, expiresInDays: d ? Number(d) : null }), "Token created").then((r: any) => {
                if (r?.token) setToken(r.token);
              });
            }}
          />
        }
      >
        <Input label="Name" value={name} onChangeText={setName} placeholder="e.g. Hermes" />
        <Input label="Expires in days" value={days} keyboardType="number-pad" hint="Leave blank for a token that never expires." onChangeText={setDays} />
        <Section title="What it can do" action="Defaults" onAction={() => setSelected([...DEFAULT_HERMES_SCOPES])}>
          <MultiSelect
            options={SCOPE_GROUPS.map((g) => ({
              label: scopeGroupState(g, selected) === "some" ? `${g.label} (some)` : g.label,
              value: g.key,
              hint: g.hint,
            }))}
            value={groupValues}
            onChange={(keys) => {
              let next: string[] = selected;
              for (const g of SCOPE_GROUPS) {
                const on = keys.includes(g.key);
                if (on !== groupValues.includes(g.key)) next = toggleScopeGroup(g, next, on);
              }
              setSelected(next);
            }}
          />
        </Section>
        <Section title="Advanced" action={advanced ? "Hide" : "Single permissions"} onAction={() => setAdvanced((v) => !v)}>
          {advanced && (
            <MultiSelect
              options={API_TOKEN_SCOPES.map((s) => ({ label: SCOPE_LABELS[s], value: s, hint: s }))}
              value={selected}
              onChange={setSelected}
            />
          )}
        </Section>
      </Sheet>
    </Screen>
  );
}
