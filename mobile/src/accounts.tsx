import React, { useEffect, useMemo, useState } from "react";
import { Platform, RefreshControl, View } from "react-native";
import { useApi, useResource } from "./api";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Choice,
  ColorField,
  confirm,
  Empty,
  Form,
  Group,
  IconBubble,
  IconButton,
  InkIconButton,
  Input,
  ListItem,
  notice,
  PaymentCardTile,
  Pill,
  Screen,
  Section,
  Segmented,
  Sheet,
  State,
  styles,
  toast,
  Txt,
} from "./ui";
import { pickImage, RemoteImage } from "./images";
import {
  ACCOUNT_TYPES,
  autoCreatedFromDisplay,
  CARD_NETWORKS,
  cardDisplay,
  type Account,
} from "../../frontend/shared/accountTypes";
import { solidFill } from "../../frontend/shared/tint";
import { joinList, type SourceSuggestion, type TransactionSource } from "../../frontend/shared/sourceTypes";
import type { SimplyGoResult, SimplyGoStatus } from "../../frontend/shared/simplygo";
import {
  NEW_CARD,
  accountRowSummary,
  closingText,
  draftOf,
  draftProblem,
  groupAccounts,
  ruleSentence,
  rulesFor,
  runSaveSteps,
  saveSteps,
  shortDate,
  simplyGoCardText,
  simplyGoCardsFor,
  type AccountDraft,
  type RuleLike,
  type SaveStep,
} from "../../frontend/shared/accountPage";

const TYPE_ICONS: Record<string, string> = {
  savings: "wallet-outline",
  current: "business-outline",
  credit_card: "card-outline",
  other: "ellipsis-horizontal-circle-outline",
};
const typeLabel = (type: string) => ACCOUNT_TYPES.find((t) => t.value === type)?.label || "Other";
const entries = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

let nextKey = 0;
const newKey = () => `${NEW_CARD}${(nextKey += 1)}`;

export function AccountThumb({ account, size = 36 }: { account: Pick<Account, "imageUrl" | "type" | "color">; size?: number }) {
  return (
    <RemoteImage
      path={account.imageUrl}
      size={size}
      fallback={<IconBubble icon={TYPE_ICONS[account.type] || TYPE_ICONS.other} color={account.color} size={size} />}
    />
  );
}

const useAccounts = () => useResource<Account[]>("getAccounts", { includeArchived: true });

/** The SimplyGo add-on's status, or null when it's off or unreachable. */
function useSimplyGo() {
  const result = useResource<SimplyGoResult<SimplyGoStatus>>("getSimplyGoStatus");
  return { status: result.data?.data ?? null, reload: result.reload };
}

/** Pick the account `source` really is; its cards, identifiers and entries move there. */
function MergeSheet({
  source,
  accounts,
  onClose,
  onMerged,
}: {
  source: Account | null;
  accounts: Account[];
  onClose: () => void;
  onMerged: (into: Account) => Promise<any> | void;
}) {
  const { call } = useApi();
  const targets = accounts.filter((a) => a.id !== source?.id && !a.archived && !a.autoCreated);
  return (
    <Sheet visible={!!source} onClose={onClose} title={source ? `Which account is ${source.name}?` : undefined}>
      {targets.length ? (
        <Group>
          {targets.map((a) => (
            <ListItem
              key={a.id}
              left={<AccountThumb account={a} size={32} />}
              title={a.name}
              subtitle={[a.institution, typeLabel(a.type)].filter(Boolean).join(" · ")}
              onPress={() => {
                if (!source) return;
                onClose();
                // Let the sheet close before the alert (iOS drops alerts over a closing modal).
                setTimeout(
                  () =>
                    confirm(
                      `Merge into ${a.name}?`,
                      `${source.name}'s cards, statement identifiers, email senders and entries move to ${a.name}, and ${source.name} is removed.`,
                      async () => {
                        await call("mergeAccount", source.id, a.id);
                        toast(`Merged into ${a.name}`);
                        await onMerged(a);
                      },
                      "Merge",
                    ),
                  Platform.OS === "ios" ? 350 : 0,
                );
              }}
            />
          ))}
        </Group>
      ) : (
        <Txt muted>No other accounts.</Txt>
      )}
    </Sheet>
  );
}

/** Settings › Accounts & cards: new accounts to confirm, then the accounts by type. */
export function AccountsScreen({ navigation }: any) {
  const { call } = useApi();
  const result = useAccounts();
  const sources = useResource<TransactionSource[]>("getSources");
  const simplyGo = useSimplyGo();
  const [creating, setCreating] = useState(false);
  const [merging, setMerging] = useState<Account | null>(null);
  const all = result.data || [];
  const { toConfirm, groups, archived } = groupAccounts(all);
  const reload = async () => {
    await Promise.all([result.reload(), sources.reload(), simplyGo.reload()]);
  };
  const row = (a: Account) => (
    <ListItem
      key={a.id}
      left={<AccountThumb account={a} />}
      title={a.name}
      subtitle={accountRowSummary(a, sources.data || [], simplyGo.status?.cards)}
      onPress={() => navigation.navigate("Account", { id: a.id })}
    />
  );
  return (
    <Screen refreshControl={<RefreshControl refreshing={result.loading && !!result.data} onRefresh={reload} />}>
      <View style={[styles.between, { paddingHorizontal: 4 }]}>
        <Txt muted size={13} style={{ flex: 1 }}>
          Where your money sits, the cards on each account, and how their entries reach Fortuna.
        </Txt>
        <Button title="Add" compact icon="add" onPress={() => setCreating(true)} />
      </View>
      <State {...result} />
      {toConfirm.map((a) => (
        <Card key={a.id} style={{ gap: 10 }}>
          <View style={styles.row}>
            <AccountThumb account={a} />
            <View style={{ flex: 1, gap: 2 }}>
              <View style={[styles.row, { gap: 6 }]}>
                <Txt bold numberOfLines={1} style={{ flexShrink: 1 }}>
                  {a.name}
                </Txt>
                <Pill label="New" tone="amber" />
              </View>
              <Txt muted size={12}>
                {autoCreatedFromDisplay(a.autoCreatedFrom)} · {entries(a.transactionCount)}
              </Txt>
            </View>
            <IconButton icon="chevron-forward" label={`Open ${a.name}`} filled={false} onPress={() => navigation.navigate("Account", { id: a.id })} />
          </View>
          <View style={styles.row}>
            <Button title="It’s another account…" compact secondary style={{ flex: 1 }} onPress={() => setMerging(a)} />
            <Button
              title="Keep as new"
              compact
              icon="checkmark"
              style={{ flex: 1 }}
              onPress={() =>
                void call("confirmAccount", a.id)
                  .then(() => {
                    toast("Account kept");
                    return result.reload();
                  })
                  .catch(notice)
              }
            />
          </View>
        </Card>
      ))}
      {result.data && !groups.length && !toConfirm.length && (
        <Card>
          <Empty icon="card-outline" title="No accounts yet" action="Add account" onAction={() => setCreating(true)} />
        </Card>
      )}
      {groups.map((group) => (
        <Section key={group.key} title={group.title}>
          <Group>{group.accounts.map(row)}</Group>
        </Section>
      ))}
      {archived.length > 0 && (
        <Section title="Archived">
          <Group>{archived.map(row)}</Group>
        </Section>
      )}
      <Sheet visible={creating} onClose={() => setCreating(false)} title="New account">
        <Form
          initial={{ name: "", institution: "", type: "credit_card", color: "#5750F1" }}
          fields={[
            { key: "name", label: "Name", required: true, placeholder: "e.g. UOB One Card" },
            { key: "institution", label: "Bank or provider", placeholder: "e.g. UOB" },
            { key: "type", label: "Type", options: ACCOUNT_TYPES.map((t) => ({ label: t.label, value: t.value })) },
            { key: "color", label: "Colour", type: "color", required: true },
          ]}
          submit="Add account"
          onSave={async (v) => {
            if (!/^#[\da-f]{6}$/i.test(v.color)) throw new Error("Use a six-digit colour, such as #5750F1");
            const saved = await call<Account>("createAccount", {
              name: v.name.trim(),
              institution: v.institution.trim() || null,
              type: v.type,
              color: v.color,
            });
            setCreating(false);
            await result.reload();
            navigation.navigate("Account", { id: saved.id });
          }}
        />
      </Sheet>
      <MergeSheet source={merging} accounts={all} onClose={() => setMerging(null)} onMerged={result.reload} />
    </Screen>
  );
}

/**
 * One account: its cards, statement cycle, how its entries arrive, the rules
 * for it, and identifiers, image and colour under More. One Save for all of
 * it; images, Keep, Archive, Merge and Delete act at once.
 */
export function AccountScreen({ route, navigation }: any) {
  const result = useAccounts();
  const sources = useResource<TransactionSource[]>("getSources");
  const simplyGo = useSimplyGo();
  const rules = useResource<RuleLike[]>("getImportRules");
  const account = (result.data || []).find((a) => a.id === route.params.id);
  if (!account || !sources.data)
    return (
      <Screen>
        <State {...result} empty={result.data && !account ? "This account no longer exists" : undefined} />
      </Screen>
    );
  return (
    <AccountPage
      key={account.id}
      account={account}
      accounts={result.data || []}
      sources={sources.data}
      simplyGo={simplyGo.status}
      rules={rules.data || []}
      reload={async () => {
        await Promise.all([result.reload(), sources.reload(), simplyGo.reload()]);
      }}
      navigation={navigation}
    />
  );
}

function AccountPage({
  account,
  accounts,
  sources,
  simplyGo,
  rules,
  reload,
  navigation,
}: {
  account: Account;
  accounts: Account[];
  sources: TransactionSource[];
  simplyGo: SimplyGoStatus | null;
  rules: RuleLike[];
  reload: () => Promise<void>;
  navigation: any;
}) {
  const { call } = useApi();
  const [draft, setDraft] = useState<AccountDraft>(() => draftOf(account, sources, simplyGo?.cards));
  const [saving, setSaving] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [merging, setMerging] = useState<Account | null>(null);
  const [identifier, setIdentifier] = useState("");
  const suggestions = useResource<SourceSuggestion[]>("getSourceSuggestions");

  // A reload (pull to refresh, or after Save) starts the page again from what's saved.
  const savedKey = JSON.stringify([account, sources.filter((s) => s.accountId === account.id), simplyGo?.cards]);
  useEffect(() => {
    setDraft(draftOf(account, sources, simplyGo?.cards));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const steps = useMemo(() => saveSteps(account, sources, simplyGo?.cards, draft), [account, sources, simplyGo, draft]);
  const dirty = steps.length > 0;
  const problem = dirty ? draftProblem(draft) : null;
  const liveCards = draft.cards.filter((c) => !c.removed);
  const [editingCards, setEditingCards] = useState<string[]>([]);
  const cardInk = solidFill(draft.color).ink;
  const shownSenders = draft.senders.filter((s) => !s.removed);
  const offeredSimplyGo = simplyGoCardsFor(simplyGo?.cards, account.id);
  const scopedRules = rulesFor(rules, account);
  const offered = (suggestions.data || []).filter(
    (s) => s.kind === "email" && s.accountId === account.id && !shownSenders.some((d) => d.senders.toLowerCase().includes(s.senders[0]?.toLowerCase())),
  );
  const targetOptions = [
    { label: "Whole account", value: "" },
    ...liveCards.map((c) => ({ label: c.last4.length === 4 ? `Card ••${c.last4}` : "New card", value: c.id })),
  ];
  const busMrtInternal = !!simplyGo?.busMrt.internal && simplyGo.busMrt.accounts.some((a) => a.id === account.id);
  const cycle = account.statementCycle;

  const patch = (change: Partial<AccountDraft>) => setDraft((d) => ({ ...d, ...change }));
  const patchCard = (id: string, change: Partial<AccountDraft["cards"][number]>) =>
    setDraft((d) => ({ ...d, cards: d.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) }));
  const patchSender = (id: string, change: Partial<AccountDraft["senders"][number]>) =>
    setDraft((d) => ({ ...d, senders: d.senders.map((s) => (s.id === id ? { ...s, ...change } : s)) }));
  const removeCard = (id: string) =>
    setDraft((d) => ({
      ...d,
      cards: id.startsWith(NEW_CARD) ? d.cards.filter((c) => c.id !== id) : d.cards.map((c) => (c.id === id ? { ...c, removed: true } : c)),
      senders: d.senders.map((s) => (s.cardId === id ? { ...s, cardId: "" } : s)),
      simplyGo: Object.fromEntries(Object.entries(d.simplyGo).map(([k, v]) => [k, v === id ? "account" : v])),
    }));
  const removeSender = (id: string) =>
    setDraft((d) => ({
      ...d,
      senders: id.startsWith(NEW_CARD) ? d.senders.filter((s) => s.id !== id) : d.senders.map((s) => (s.id === id ? { ...s, removed: true } : s)),
    }));
  const addSender = (from?: SourceSuggestion) =>
    setDraft((d) => ({
      ...d,
      senders: [
        ...d.senders,
        {
          id: newKey(),
          senders: from ? joinList(from.senders) : "",
          cardId: from?.cardId || "",
          identifiers: from ? joinList(from.identifiers) : "",
          channel: from?.channel || "main",
          enabled: true,
        },
      ],
    }));

  const runStep = async (step: SaveStep): Promise<{ cardId?: string } | void> => {
    switch (step.op) {
      case "updateAccount":
        await call("updateAccount", account.id, step.input);
        return;
      case "removeIdentifier":
        await call("removeAccountIdentifier", step.id);
        return;
      case "addIdentifier":
        await call("addAccountIdentifier", account.id, step.identifier);
        return;
      case "deleteCard":
        await call("deleteCard", step.id);
        return;
      case "updateCard":
        await call("updateCard", step.id, step.input);
        return;
      case "addCard":
        return { cardId: (await call<{ id: string }>("addCard", account.id, step.input)).id };
      case "deleteSource":
        await call("deleteSource", step.id);
        return;
      case "updateSource":
        await call("updateSource", step.id, step.input);
        return;
      case "createSource":
        await call("createSource", step.input);
        return;
      case "linkSimplyGo": {
        const linked = (await call("linkSimplyGoCard", step.id, step.link)) as SimplyGoResult<unknown>;
        if (linked?.error) throw new Error(linked.error);
        return;
      }
    }
  };

  const save = async () => {
    if (problem || saving) return;
    setSaving(true);
    try {
      await runSaveSteps(steps, runStep);
      toast("Account saved");
    } catch (e) {
      notice(e);
    } finally {
      await reload().catch(() => undefined);
      setSaving(false);
    }
  };

  /** Something that acts at once, not part of Save. */
  const now = async (fn: () => Promise<any>, message: string) => {
    try {
      await fn();
      toast(message);
      await reload();
    } catch (e) {
      notice(e);
    }
  };
  const chooseImage = (cardId?: string) =>
    void pickImage({ square: true })
      .then((base64) =>
        base64
          ? now(() => (cardId ? call("setCardImage", cardId, base64) : call("setAccountImage", account.id, base64)), "Image saved")
          : undefined,
      )
      .catch(notice);

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={false} onRefresh={reload} />}
      footer={
        dirty ? (
          <View style={{ gap: 8 }}>
            {!!problem && (
              <Txt size={13} style={{ color: "#F23030" }}>
                {problem}
              </Txt>
            )}
            <View style={styles.row}>
              <Button title="Discard" secondary style={{ flex: 1 }} disabled={saving} onPress={() => setDraft(draftOf(account, sources, simplyGo?.cards))} />
              <Button title="Save" style={{ flex: 1 }} loading={saving} disabled={saving || !!problem} onPress={() => void save()} />
            </View>
          </View>
        ) : undefined
      }
    >
      <Card style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <AccountThumb account={{ ...account, color: draft.color }} size={48} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt bold size={18}>
            {account.name}
          </Txt>
          <Txt muted size={13}>
            {[typeLabel(account.type), account.institution, entries(account.transactionCount)].filter(Boolean).join(" · ")}
          </Txt>
        </View>
        {account.archived && <Pill label="Archived" />}
      </Card>

      {account.autoCreated && (
        <Banner
          tone="amber"
          icon="help-circle-outline"
          title="New account"
          message={`${autoCreatedFromDisplay(account.autoCreatedFrom)}. Keep it, or say which account it is.`}
          action="Keep as new"
          onAction={() => void now(() => call("confirmAccount", account.id), "Account kept")}
        />
      )}
      {account.autoCreated && <Button title="It’s another account…" secondary compact onPress={() => setMerging(account)} />}

      <Section title="Details">
        <Card style={{ gap: 12 }}>
          <Input label="Name" value={draft.name} onChangeText={(name: string) => patch({ name })} maxLength={80} />
          <Input label="Bank or provider" value={draft.institution} onChangeText={(institution: string) => patch({ institution })} placeholder="e.g. UOB" />
          <Choice
            label="Type"
            value={draft.type}
            options={ACCOUNT_TYPES.map((t) => ({ label: t.label, value: t.value }))}
            onChange={(type) => patch({ type })}
          />
        </Card>
      </Section>

      <Section
        title="Cards"
        action="Add"
        onAction={() => patch({ cards: [...draft.cards, { id: newKey(), last4: "", network: "", nickname: "" }] })}
      >
        {liveCards.length ? (
          liveCards.map((card) => {
            // A new card opens with its fields; a saved one shows them on Edit.
            const editing = card.id.startsWith(NEW_CARD) || editingCards.includes(card.id);
            const digits = card.last4 || "new card";
            return (
              <View key={card.id} style={{ gap: 8 }}>
                <PaymentCardTile color={draft.color} card={card}>
                  <View style={[styles.row, { gap: 2 }]}>
                    {simplyGo?.cards.some((sg) => sg.link?.cardId === card.id) && (
                      <Txt bold size={12} style={{ color: cardInk, marginRight: 4 }}>
                        SimplyGo linked
                      </Txt>
                    )}
                    <InkIconButton
                      icon={editing ? "checkmark" : "create-outline"}
                      label={editing ? `Done editing card ${digits}` : `Edit card ${digits}`}
                      color={cardInk}
                      onPress={() =>
                        setEditingCards((ids) => (ids.includes(card.id) ? ids.filter((id) => id !== card.id) : [...ids, card.id]))
                      }
                    />
                    <InkIconButton icon="close" label={`Remove card ${digits}`} color={cardInk} onPress={() => removeCard(card.id)} />
                  </View>
                </PaymentCardTile>
                {editing && (
                  <Card style={{ gap: 10 }}>
                    <View style={[styles.row, { alignItems: "flex-end" }]}>
                      <View style={{ width: 96 }}>
                        <Input
                          label="Last 4"
                          value={card.last4}
                          keyboardType="number-pad"
                          maxLength={4}
                          onChangeText={(text: string) => patchCard(card.id, { last4: text.replace(/\D/g, "").slice(0, 4) })}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Choice
                          label="Network"
                          value={card.network}
                          options={[{ label: "None", value: "" }, ...CARD_NETWORKS.map((n) => ({ label: n.label, value: n.value }))]}
                          onChange={(network) => patchCard(card.id, { network: network || "" })}
                        />
                      </View>
                    </View>
                    <Input
                      label="Nickname"
                      value={card.nickname}
                      placeholder="e.g. Apple Pay"
                      onChangeText={(nickname: string) => patchCard(card.id, { nickname })}
                    />
                  </Card>
                )}
              </View>
            );
          })
        ) : (
          <Txt muted size={13} style={{ paddingHorizontal: 4 }}>
            No cards.
          </Txt>
        )}
        {draft.cards.some((c) => c.removed) && (
          <Txt muted size={12} style={{ paddingHorizontal: 4 }}>
            Removed cards are deleted when you save. Their entries stay on the account.
          </Txt>
        )}
      </Section>

      <Section title="Statements">
        <Card style={{ gap: 4 }}>
          {cycle ? (
            <>
              <Txt>
                {closingText(cycle).replace(/^c/, "C")}; next ~{shortDate(cycle.nextClosing)}
              </Txt>
              <Txt muted size={13}>
                Last one closed {shortDate(cycle.latestClosing)} · {cycle.statements} {cycle.statements === 1 ? "statement" : "statements"} imported
              </Txt>
            </>
          ) : (
            <Txt muted size={13}>
              No statement imported yet. Fortuna learns when it closes from the first one.
            </Txt>
          )}
        </Card>
      </Section>

      <Section
        title="How entries arrive"
        action="Add sender"
        onAction={() => addSender()}
        hint="Alert emails Fortuna reads for this account, and SimplyGo journeys booked to it. A purchase that a main and a backup sender both report is saved once."
      >
        {shownSenders.map((sender) => (
          <Card key={sender.id} style={{ gap: 10 }}>
            <View style={[styles.row, { alignItems: "flex-end" }]}>
              <View style={{ flex: 1 }}>
                <Input
                  label="Alert emails from"
                  value={sender.senders}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  placeholder="alerts@bank.com"
                  onChangeText={(senders: string) => patchSender(sender.id, { senders })}
                />
              </View>
              <IconButton icon="trash-outline" label="Remove sender" filled={false} onPress={() => removeSender(sender.id)} />
            </View>
            <Choice label="For" value={sender.cardId} options={targetOptions} onChange={(cardId) => patchSender(sender.id, { cardId: cardId || "" })} />
            <Input
              label="Email says"
              value={sender.identifiers}
              placeholder="e.g. card ending 8812"
              hint="Optional: text that ties an email to this account or card."
              onChangeText={(identifiers: string) => patchSender(sender.id, { identifiers })}
            />
            <Segmented
              values={["main", "backup"]}
              labels={{ main: "Main", backup: "Backup" }}
              value={sender.channel}
              onChange={(channel) => patchSender(sender.id, { channel: channel === "backup" ? "backup" : "main" })}
            />
            <Checkbox label="On" checked={sender.enabled} onChange={(enabled) => patchSender(sender.id, { enabled })} />
          </Card>
        ))}
        {offeredSimplyGo.map((card) => (
          <Card key={card.id} style={{ gap: 8 }}>
            <Txt>
              {simplyGoCardText(card)}
              {!card.link ? " · not linked yet" : ""}
            </Txt>
            {busMrtInternal && !!draft.simplyGo[card.id] && (
              <Txt muted size={12}>
                BUS/MRT charges on linked cards are marked Internal.
              </Txt>
            )}
            <Choice
              label="Booked to"
              value={draft.simplyGo[card.id] ?? ""}
              options={[
                { label: card.link ? "Not this account" : "Not linked", value: "" },
                ...targetOptions.map((o) => (o.value ? o : { ...o, value: "account" })),
              ]}
              onChange={(value) => patch({ simplyGo: { ...draft.simplyGo, [card.id]: value || "" } })}
            />
          </Card>
        ))}
        {!shownSenders.length && !offeredSimplyGo.length && (
          <Txt muted size={13} style={{ paddingHorizontal: 4 }}>
            Nothing reaches Fortuna by itself yet: entries come from the statements you import.
          </Txt>
        )}
        {offered.length > 0 && (
          <Group>
            {offered.map((s) => (
              <ListItem
                key={s.key}
                icon="mail-outline"
                title={s.name}
                subtitle={`${s.senders.join(", ")} · ${s.why}`}
                chevron={false}
                right={<Button title="Add" compact secondary onPress={() => addSender(s)} />}
              />
            ))}
          </Group>
        )}
      </Section>

      <Section title="Rules for this account" action="Rules & AI" onAction={() => navigation.navigate("SettingsRules")}>
        {scopedRules.length ? (
          <Group>
            {scopedRules.map((rule) => (
              <ListItem
                key={rule.id}
                icon="git-branch-outline"
                tone={rule.enabled ? "purple" : "neutral"}
                title={ruleSentence(rule)}
                subtitle={[rule.enabled ? null : "Off", rule.hitCount ? `Used ${rule.hitCount === 1 ? "once" : `${rule.hitCount} times`}` : null]
                  .filter(Boolean)
                  .join(" · ") || undefined}
                chevron={false}
              />
            ))}
          </Group>
        ) : (
          <Txt muted size={13} style={{ paddingHorizontal: 4 }}>
            No rules only for this account.
          </Txt>
        )}
      </Section>

      <Group>
        <ListItem
          icon={moreOpen ? "chevron-up" : "ellipsis-horizontal"}
          title="Statement identifiers, image, colour"
          subtitle={moreOpen ? undefined : draft.identifiers.filter((i) => !i.removed).map((i) => i.identifier).join(", ") || undefined}
          chevron={false}
          onPress={() => setMoreOpen((v) => !v)}
        />
      </Group>
      {moreOpen && (
        <>
          <Section title="Statement identifiers" hint="Statements that print one of these import into this account. One that's on another account moves here when you save.">
            {draft.identifiers.filter((i) => !i.removed).length > 0 && (
              <Group>
                {draft.identifiers
                  .filter((i) => !i.removed)
                  .map((item) => (
                    <ListItem
                      key={item.id}
                      icon="document-text-outline"
                      title={item.identifier}
                      chevron={false}
                      right={
                        <IconButton
                          icon="close"
                          label={`Remove ${item.identifier}`}
                          size={32}
                          filled={false}
                          onPress={() =>
                            patch({
                              identifiers: item.id.startsWith(NEW_CARD)
                                ? draft.identifiers.filter((i) => i.id !== item.id)
                                : draft.identifiers.map((i) => (i.id === item.id ? { ...i, removed: true } : i)),
                            })
                          }
                        />
                      }
                    />
                  ))}
              </Group>
            )}
            <View style={[styles.row, { alignItems: "flex-end" }]}>
              <View style={{ flex: 1 }}>
                <Input label="Add identifier" value={identifier} autoCapitalize="none" placeholder="e.g. 4265-8812" onChangeText={setIdentifier} />
              </View>
              <Button
                title="Add"
                compact
                secondary
                disabled={!identifier.trim()}
                onPress={() => {
                  patch({ identifiers: [...draft.identifiers, { id: newKey(), identifier: identifier.trim() }] });
                  setIdentifier("");
                }}
              />
            </View>
          </Section>
          <Section title="Colour">
            <Card>
              <ColorField label="Colour" value={draft.color} onChange={(color) => patch({ color })} />
            </Card>
          </Section>
          <Section title="Image" hint="Saved as soon as you choose it. Cards without their own image show the account's.">
            <Group>
              <ListItem
                left={<AccountThumb account={account} size={32} />}
                title={account.imageId ? "Replace image" : "Add image"}
                onPress={() => chooseImage()}
                right={
                  account.imageId ? (
                    <IconButton icon="close" label="Remove image" size={32} filled={false} onPress={() => void now(() => call("setAccountImage", account.id, null), "Image removed")} />
                  ) : undefined
                }
              />
              {account.cards.map((c) => (
                <ListItem
                  key={c.id}
                  left={<RemoteImage path={c.imageUrl} size={32} fallback={<IconBubble icon="card-outline" color={account.color} size={32} />} />}
                  title={cardDisplay(c)}
                  subtitle={c.imageId ? "Own image" : "Uses the account's image"}
                  onPress={() => chooseImage(c.id)}
                  right={
                    c.imageId ? (
                      <IconButton icon="close" label={`Remove ${cardDisplay(c)} image`} size={32} filled={false} onPress={() => void now(() => call("setCardImage", c.id, null), "Image removed")} />
                    ) : undefined
                  }
                />
              ))}
            </Group>
          </Section>
        </>
      )}

      <Group>
        <ListItem
          icon={account.archived ? "arrow-undo-outline" : "archive-outline"}
          tone="neutral"
          title={account.archived ? "Unarchive" : "Archive"}
          subtitle={account.archived ? undefined : "Hidden from pickers; its entries stay"}
          chevron={false}
          onPress={() =>
            void now(() => call("updateAccount", account.id, { archived: !account.archived }), account.archived ? "Account unarchived" : "Account archived")
          }
        />
        <ListItem icon="git-merge-outline" tone="neutral" title="Merge into another account" chevron={false} onPress={() => setMerging(account)} />
        <ListItem
          icon="trash-outline"
          tone="red"
          title="Delete"
          titleTone="red"
          chevron={false}
          onPress={() =>
            confirm(
              "Delete this account?",
              "An account with entries can’t be deleted; merge or archive it instead.",
              async () => {
                await call("deleteAccount", account.id);
                toast("Account deleted");
                navigation.goBack();
              },
              "Delete",
            )
          }
        />
      </Group>

      <MergeSheet
        source={merging}
        accounts={accounts}
        onClose={() => setMerging(null)}
        onMerged={(into) => navigation.replace("Account", { id: into.id })}
      />
    </Screen>
  );
}
