import { RULES } from "../../frontend/shared/glossary";
import React, { useEffect, useState } from "react";
import { RefreshControl, Switch, View } from "react-native";
import { useApi, useResource } from "./api";
import {
  Button,
  Card,
  Checkbox,
  Choice,
  Chips,
  confirm,
  Empty,
  Group,
  Heading,
  IconButton,
  Input,
  ListItem,
  notice,
  Pill,
  Screen,
  Section,
  State,
  styles,
  toast,
  Txt,
} from "./ui";
import type { Account } from "../../frontend/shared/accountTypes";
import { cardDisplay } from "../../frontend/shared/accountTypes";
import type { ClassificationInstruction } from "../../frontend/shared/instructionTypes";
import {
  anyRulesCompete,
  LEARNED_STATE_LABELS,
  learnedState,
  learnedSummary,
  moveItem,
  reorderedSortOrders,
  ruleDefaultName,
  ruleIsSuggestion,
  ruleOutcomeText,
  ruleSentence,
  ruleUsedText,
  type LearnedState,
} from "../../frontend/shared/ruleText";

/** Settings › Rules & AI, in the order Fortuna classifies: instructions, rules, what it learned, and the AI provider. */
export function RulesSettingsScreen({ navigation }: any) {
  const { call } = useApi();
  const instructions = useResource<ClassificationInstruction[]>("getInstructions");
  const rules = useResource<any[]>("getImportRules");
  const patterns = useResource<any[]>("getClassificationPatterns");
  const [reordering, setReordering] = useState(false);
  // The built-in rules (PayLah and the like) exist before the list is first shown, as on the web.
  useEffect(() => {
    void call("bootstrapDefaultImportRules")
      .then(() => rules.reload())
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const list = [...(rules.data || [])].sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));
  const orderMatters = anyRulesCompete(list);
  const activeInstructions = (instructions.data || []).filter((instruction) => instruction.enabled);

  const move = async (from: number, to: number) => {
    const next = moveItem(list, from, to);
    if (next === list) return;
    const changes = reorderedSortOrders(next);
    const sortOrders = new Map(changes.map((change) => [change.id, change.sortOrder]));
    rules.setData(next.map((rule) => ({ ...rule, sortOrder: sortOrders.get(rule.id) ?? rule.sortOrder })));
    try {
      for (const change of changes) await call("updateImportRule", change.id, { sortOrder: change.sortOrder });
    } catch (e) {
      notice(e);
      await rules.reload();
    }
  };

  const toggle = (rule: any, enabled: boolean) =>
    void call("updateImportRule", rule.id, { enabled })
      .then(() => {
        toast(enabled ? "Rule on" : "Rule off");
        return rules.reload();
      })
      .catch(notice);

  const refreshing = (rules.loading && !!rules.data) || (instructions.loading && !!instructions.data);
  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => Promise.all([rules.reload(), instructions.reload(), patterns.reload()])}
        />
      }
    >
      <Section title={RULES.instructions} action="Edit" onAction={() => navigation.navigate("Instructions")}>
        <Group>
          {activeInstructions.slice(0, 3).map((instruction) => (
            <ListItem
              key={instruction.id}
              icon="book-outline"
              title={<Txt numberOfLines={3}>{instruction.text}</Txt>}
              onPress={() => navigation.navigate("Instructions")}
            />
          ))}
          {instructions.data && activeInstructions.length === 0 && (
            <ListItem
              icon="book-outline"
              title="Add an instruction"
              subtitle="How you want things classified, in your words"
              onPress={() => navigation.navigate("Instructions")}
            />
          )}
          {activeInstructions.length > 3 && (
            <ListItem title={`All ${activeInstructions.length} instructions`} onPress={() => navigation.navigate("Instructions")} />
          )}
        </Group>
      </Section>

      <Section
        title={RULES.rules}
        hint="Facts that always hold, for statements, emails and assistant entries alike."
        action="Add"
        onAction={() => navigation.navigate("RuleEditor", {})}
      >
        <State {...rules} />
        {rules.data?.length === 0 && (
          <Card>
            <Empty title="No rules yet" action="Add rule" onAction={() => navigation.navigate("RuleEditor", {})} />
          </Card>
        )}
        {orderMatters && (
          <View style={[styles.between, { paddingHorizontal: 4, gap: 8 }]}>
            <Txt muted size={12} style={{ flex: 1 }}>
              Some rules can match the same entries; the one higher in the list wins.
            </Txt>
            <Button title={reordering ? "Done" : "Reorder"} compact ghost onPress={() => setReordering(!reordering)} />
          </View>
        )}
        {list.length > 0 && (
          <Group>
            {list.map((rule, index) => (
              <ListItem
                key={rule.id}
                icon={rule.markInternal ? "swap-horizontal-outline" : "git-branch-outline"}
                tone={rule.enabled ? "purple" : "neutral"}
                title={<Txt numberOfLines={3}>{ruleSentence(rule)}</Txt>}
                subtitle={[
                  rule.enabled ? ruleUsedText(rule.hitCount) : rule.undoneAt ? "Undone" : "Off",
                  rule.origin && rule.origin !== "user" ? "Made by the assistant" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                right={
                  reordering ? (
                    <View style={[styles.row, { gap: 4 }]}>
                      <IconButton icon="arrow-up" size={32} label="Move up" disabled={index === 0} onPress={() => void move(index, index - 1)} />
                      <IconButton
                        icon="arrow-down"
                        size={32}
                        label="Move down"
                        disabled={index === list.length - 1}
                        onPress={() => void move(index, index + 1)}
                      />
                    </View>
                  ) : (
                    <View style={[styles.row, { gap: 6 }]}>
                      {ruleIsSuggestion(rule) && <Pill label="Suggested" tone="blue" />}
                      <Switch accessibilityLabel={`${rule.name} on`} value={!!rule.enabled} onValueChange={(v) => toggle(rule, v)} />
                    </View>
                  )
                }
                onPress={reordering ? undefined : () => navigation.navigate("RuleEditor", { rule })}
              />
            ))}
          </Group>
        )}
      </Section>

      <Group>
        <ListItem
          icon="bulb-outline"
          title={RULES.learned}
          subtitle={patterns.data ? learnedSummary(patterns.data) : "Patterns picked up from entries you reviewed"}
          onPress={() => navigation.navigate("Patterns")}
        />
      </Group>

      <Section title={RULES.aiProvider}>
        <Group>
          <ListItem icon="chatbubbles-outline" title="AI connection" subtitle="Who classifies: Codex or OpenRouter" onPress={() => navigation.navigate("AIConnection")} />
        </Group>
      </Section>
    </Screen>
  );
}

/** Empty clears an amount bound; anything else must be a non-negative number. */
const amountOf = (text: string) => {
  if (!String(text).trim()) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) throw new Error("Amounts must be zero or more");
  return value;
};

/** One rule in a small form: what it matches, where, and what it sets. Rarer options sit under More options. */
export function RuleEditorScreen({ route, navigation }: any) {
  const rule = route.params?.rule ?? null;
  const { call } = useApi();
  const accounts = useResource<Account[]>("getAccounts", { includeArchived: false });
  const cats = useResource("getCategories", { scope: "main" });
  const parsers = useResource("getAvailableParsers", "bank");
  const parserRows: any[] = Array.isArray(parsers.data) ? parsers.data : parsers.data?.parsers || [];
  const [everything, setEverything] = useState(rule?.matchType === "always");
  const [matchValue, setMatchValue] = useState<string>(rule?.matchValue ?? "");
  const [accountId, setAccountId] = useState<string>(rule?.accountId ?? "");
  const [cardId, setCardId] = useState<string>(rule?.cardId ?? "");
  const [category, setCategory] = useState<string>(rule?.setCategoryName ?? "");
  const [label, setLabel] = useState<string>(rule?.setLabel ?? "");
  const [internal, setInternal] = useState<boolean>(!!rule?.markInternal);
  const [amountMin, setAmountMin] = useState(rule?.amountMin == null ? "" : String(rule.amountMin));
  const [amountMax, setAmountMax] = useState(rule?.amountMax == null ? "" : String(rule.amountMax));
  const [caseSensitive, setCaseSensitive] = useState<boolean>(!!rule?.caseSensitive);
  const [parserId, setParserId] = useState<string>(rule?.parserId ?? "");
  const [name, setName] = useState<string>(rule?.name ?? "");
  const [more, setMore] = useState(Boolean(rule && (rule.amountMin != null || rule.amountMax != null || rule.caseSensitive || rule.parserId)));
  const [busy, setBusy] = useState(false);

  const account = (accounts.data || []).find((item) => item.id === accountId);
  const scopeChanged = (rule?.accountId ?? "") !== accountId || (rule?.cardId ?? "") !== cardId;
  const legacyIdentifier = !rule?.accountId && !scopeChanged ? rule?.accountIdentifier : null;

  const save = async () => {
    setBusy(true);
    try {
      if (!everything && !matchValue.trim()) throw new Error("Type the text the description has");
      const min = amountOf(amountMin);
      const max = amountOf(amountMax);
      if (min != null && max != null && min > max) throw new Error("The lowest amount is above the highest");
      const draft = {
        matchType: everything ? "always" : "description_contains",
        matchValue: everything ? null : matchValue.trim(),
        setCategoryName: internal ? null : category || null,
        setLabel: label.trim() || null,
        markInternal: internal,
        amountMin: min,
        amountMax: max,
      };
      const payload = {
        ...draft,
        name: name.trim() || ruleDefaultName(draft),
        caseSensitive,
        parserId: parserId || null,
        ...(rule && !scopeChanged ? {} : { accountId: accountId || null, cardId: cardId || null, accountIdentifier: null }),
        ...(rule ? {} : { enabled: true }),
      };
      if (rule) await call("updateImportRule", rule.id, payload);
      else {
        // A new rule goes to the end of the list.
        const existing: any[] = (await call("getImportRules")) || [];
        const last = existing.reduce((max, item) => Math.max(max, Number(item.sortOrder) || 0), 0);
        await call("createImportRule", { ...payload, sortOrder: last + 10 });
      }
      toast("Rule saved");
      navigation.goBack();
    } catch (e) {
      notice(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Heading title={rule ? "Edit rule" : "New rule"} subtitle={rule ? ruleSentence(rule) : undefined} />
      <Card style={{ gap: 14 }}>
        <Input
          label="When the description has"
          value={everything ? "" : matchValue}
          editable={!everything}
          placeholder={everything ? "Every entry" : "e.g. GRAB"}
          autoCapitalize="characters"
          onChangeText={setMatchValue}
        />
        <Checkbox checked={everything} onChange={setEverything} label="Every entry, whatever its description" />
        <Choice
          label="On account"
          value={accountId}
          options={[{ label: "Any account", value: "" }, ...(accounts.data || []).map((item) => ({ label: item.name, value: item.id, color: item.color }))]}
          onChange={(value) => {
            setAccountId(value ?? "");
            setCardId("");
          }}
        />
        {!!account?.cards.length && (
          <Choice
            label="On card"
            value={cardId}
            options={[{ label: "Any card", value: "" }, ...account.cards.map((card) => ({ label: cardDisplay(card), value: card.id }))]}
            onChange={(value) => setCardId(value ?? "")}
          />
        )}
        {!!legacyIdentifier && (
          <Txt muted size={12}>
            Statement {legacyIdentifier}
          </Txt>
        )}
        {!internal && (
          <Choice
            label="Category"
            value={category}
            options={[{ label: "Leave as it is", value: "" }, ...(cats.data || []).map((c: any) => ({ label: c.name, value: c.name, color: c.color, icon: c.icon ?? null }))]}
            onChange={(value) => setCategory(value ?? "")}
          />
        )}
        <Input label="Label" value={label} placeholder="Leave as it is" onChangeText={setLabel} />
        <Checkbox checked={internal} onChange={setInternal} label="Internal transfer, not spending" />
        <Button title={more ? "Fewer options" : "More options"} compact ghost style={{ alignSelf: "flex-start", paddingHorizontal: 0 }} onPress={() => setMore(!more)} />
        {more && (
          <View style={{ gap: 14 }}>
            <View style={[styles.row, { gap: 8 }]}>
              <View style={{ flex: 1 }}>
                <Input label="Amounts from" value={amountMin} keyboardType="decimal-pad" onChangeText={setAmountMin} />
              </View>
              <View style={{ flex: 1 }}>
                <Input label="to" value={amountMax} keyboardType="decimal-pad" onChangeText={setAmountMax} />
              </View>
            </View>
            <Choice
              label="Only for statements from"
              value={parserId}
              options={[{ label: "Any statement, email or entry", value: "" }, ...parserRows.map((p: any) => ({ label: p.name || p.id, value: p.id }))]}
              onChange={(value) => setParserId(value ?? "")}
            />
            <Input label="Name" value={name} placeholder="Named after what it matches" onChangeText={setName} />
            <Checkbox checked={caseSensitive} onChange={setCaseSensitive} label="Match upper and lower case exactly" />
          </View>
        )}
        <Button title={rule ? "Save changes" : "Add rule"} disabled={busy} onPress={() => void save()} />
      </Card>
      {rule && ruleIsSuggestion(rule) && (
        <Button
          title="Undo this suggestion"
          secondary
          icon="arrow-undo-outline"
          onPress={() =>
            confirm("Undo this rule?", "It's turned off, and the entries it classified go back to To review.", async () => {
              await call("undoReviewRule", rule.id);
              toast("Rule undone");
              navigation.goBack();
            }, "Undo")
          }
        />
      )}
      {rule && (
        <Button
          title="Delete rule"
          danger
          secondary
          icon="trash-outline"
          onPress={() =>
            confirm("Delete this rule?", "Entries it already classified keep their category.", async () => {
              await call("deleteImportRule", rule.id);
              toast("Rule deleted");
              navigation.goBack();
            }, "Delete")
          }
        />
      )}
    </Screen>
  );
}

const FILTERS: Record<string, (state: LearnedState) => boolean> = {
  All: () => true,
  [LEARNED_STATE_LABELS.auto]: (state) => state === "auto",
  "Not trusted": (state) => state === "conflicts" || state === "unclear",
  [LEARNED_STATE_LABELS.off]: (state) => state === "off",
};
const STATE_TONE: Record<LearnedState, any> = { auto: "green", conflicts: "amber", unclear: "amber", off: "neutral" };

/** Learned from your history: auto-filling, and the patterns with plain states and one action each. */
export function LearnedScreen({ navigation }: any) {
  const { call } = useApi();
  const user = useResource("getCurrentUser");
  const patterns = useResource<any[]>("getClassificationPatterns");
  const [filter, setFilter] = useState("All");
  const all = patterns.data || [];
  const shown = all.filter((p) => FILTERS[filter](learnedState(p)));
  const counts = Object.fromEntries(Object.entries(FILTERS).map(([key, test]) => [key, all.filter((p) => test(learnedState(p))).length]));
  const u = user.data;
  const saveAutoFill = (enabled: boolean, threshold: number) =>
    void call("updateAutoLabelSettings", enabled, threshold)
      .then(() => user.reload())
      .catch(notice);
  const setStatus = (p: any, status: string) =>
    void call("updateClassificationPattern", p.id, { status })
      .then(() => {
        toast(status === "auto_apply" ? "Used automatically" : "Not used");
        return patterns.reload();
      })
      .catch(notice);
  return (
    <Screen refreshControl={<RefreshControl refreshing={patterns.loading && !!patterns.data} onRefresh={patterns.reload} />}>
      <Heading subtitle={learnedSummary(all)} />
      <Txt muted size={13} style={{ paddingHorizontal: 4 }}>
        Patterns Fortuna picked up from entries you reviewed. Rules and the AI come first; these only fill the gaps.
      </Txt>
      {u && (
        <Card style={{ gap: 10 }}>
          <View style={styles.between}>
            <Txt style={{ flex: 1 }}>Fill in imported entries from these patterns</Txt>
            <Switch
              accessibilityLabel="Fill in imported entries from these patterns"
              value={!!u.autoLabelEnabled}
              onValueChange={(v) => saveAutoFill(v, Number(u.autoLabelThreshold ?? 0.5))}
            />
          </View>
          {u.autoLabelEnabled ? (
            <>
              <Txt muted size={12}>When Fortuna is at least this sure:</Txt>
              <Chips
                values={["0.5", "0.7", "0.8", "0.9"]}
                labels={{ "0.5": "50%", "0.7": "70%", "0.8": "80%", "0.9": "90%" }}
                value={String(u.autoLabelThreshold)}
                onChange={(v: string) => saveAutoFill(true, Number(v))}
              />
            </>
          ) : (
            <Txt muted size={12}>Off: they're shown as suggestions.</Txt>
          )}
        </Card>
      )}
      <Chips values={Object.keys(FILTERS)} value={filter} onChange={setFilter} counts={counts} />
      <State {...patterns} />
      {patterns.data && shown.length === 0 && (
        <Card>
          <Empty icon="bulb-outline" title="Nothing here" message="Patterns appear once you've reviewed a few entries." />
        </Card>
      )}
      {shown.map((p) => {
        const state = learnedState(p);
        return (
          <Card key={p.id} style={{ gap: 8 }}>
            <View style={[styles.between, { gap: 8 }]}>
              <Txt bold numberOfLines={2} style={{ flex: 1 }}>
                {p.patternValue}
                {state === "unclear" ? "" : ` → ${ruleOutcomeText({ setCategoryName: p.category?.name, setLabel: p.label, markInternal: p.markInternal })}`}
              </Txt>
              <Pill label={LEARNED_STATE_LABELS[state]} tone={STATE_TONE[state]} />
            </View>
            <Txt muted size={12}>
              {[
                `seen ${p.supportCount}×`,
                p.conflictCount > 0 ? `${p.conflictCount} disagree` : null,
                p.appliedCount > 0 ? `filled in ${p.appliedCount}×` : null,
                state === "unclear" ? null : `${Math.round(Number(p.confidence) * 100)}% sure`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Txt>
            {state !== "unclear" && (
              <View style={styles.row}>
                {state === "auto" ? (
                  <Button title="Don't use" compact secondary icon="pause-outline" style={{ flex: 1 }} onPress={() => setStatus(p, "disabled")} />
                ) : (
                  <Button title="Use automatically" compact secondary icon="flash-outline" style={{ flex: 1 }} onPress={() => setStatus(p, "auto_apply")} />
                )}
                <Button title="Edit" compact ghost icon="create-outline" style={{ flex: 1 }} onPress={() => navigation.navigate("ManageEditor", { kind: "patterns", item: p })} />
              </View>
            )}
          </Card>
        );
      })}
      <Button
        title="Learn again from my entries"
        secondary
        icon="refresh"
        onPress={() =>
          confirm("Learn again?", "Fortuna learns its patterns again from the entries you've reviewed.", async () => {
            const r = await call("rebuildClassificationPatterns");
            toast(`Learned ${r?.rebuiltCount ?? 0} patterns`);
            await patterns.reload();
          })
        }
      />
    </Screen>
  );
}
