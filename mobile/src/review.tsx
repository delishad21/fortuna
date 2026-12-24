import { REVIEW, RULES, entryCount } from "../../frontend/shared/glossary";
import { entryTitle } from "../../frontend/shared/reimbursables";
import React, { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, RefreshControl, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi, usePaged, useResource } from "./api";
import {
  BRAND,
  Button,
  Card,
  Checkbox,
  Choice,
  confirm,
  DateField,
  Group,
  Input,
  ListItem,
  money,
  notice,
  plural,
  RADIUS,
  Screen,
  SearchBar,
  Section,
  Segmented,
  Sheet,
  State,
  styles,
  toast,
  TransactionRow,
  Txt,
  useTheme,
} from "./ui";
import { TransactionThumb } from "./images";
import { PersonChip, ReimbursableSheet } from "./reimbursables";
import { AccountThumb } from "./accounts";
import type { Account } from "../../frontend/shared/accountTypes";
import { autoCreatedFromDisplay } from "../../frontend/shared/accountTypes";
import { isOpenDraft, stagedSummary } from "../../frontend/shared/stagedDrafts";
import {
  ENTRY_SOURCE_LABELS,
  ENTRY_SOURCES,
  NEEDS_YOU_GROUP_REASONS,
  isNeedsYouReason,
  needsYouReasons,
  reviewReasonCount,
  reviewReasonLabel,
} from "../../frontend/shared/entrySource";
import {
  REVIEW_REASONS,
  ruleEffectText,
  suggestRuleMatch,
  type PublicRule,
  type ReviewEntry,
  type ReviewQueue,
} from "../../frontend/shared/reviewTypes";
import { reviewAfterLabels } from "./labelDrafts";
import { useLabelDrafts } from "./labelInput";
import { ReviewEntryDetails } from "./reviewEntryDetails";
import { EntryCard, entryOfReview, foreignAmountDetail, useEntryChoices, type EntryData } from "./entry";

/**
 * To review: entries the assistant logged (and anything put back in the
 * queue), the accounts Fortuna created for them, and corrections that can
 * become rules. It uses the same review routes as twee, so both work one queue.
 */

const STATUS_LABELS: Record<string, string> = { to_review: REVIEW.toReview, reviewed: REVIEW.reviewed, all: REVIEW.all };

/** Accounts Fortuna created for entries that matched none: keep them, or merge into an existing one. */
function NewAccounts({ accounts, onChanged }: { accounts: Account[]; onChanged: () => Promise<any> | void }) {
  const { call } = useApi();
  const [merging, setMerging] = useState<Account | null>(null);
  const created = accounts.filter((a) => a.autoCreated);
  const targets = accounts.filter((a) => a.id !== merging?.id && !a.archived && !a.autoCreated);
  if (!created.length) return null;
  return (
    <Section title="New accounts" hint="Fortuna created these for entries that matched none of your accounts.">
      <Group>
        {created.map((a) => (
          <ListItem
            key={a.id}
            left={<AccountThumb account={a} size={32} />}
            title={a.name}
            subtitle={`${autoCreatedFromDisplay(a.autoCreatedFrom)} · ${plural(a.transactionCount, "transaction")}`}
            right={
              <View style={[styles.row, { gap: 6 }]}>
                <Button
                  title="Keep"
                  compact
                  secondary
                  onPress={() =>
                    void call("confirmReviewAccount", a.id)
                      .then(() => {
                        toast(`${a.name} kept`);
                        return onChanged();
                      })
                      .catch(notice)
                  }
                />
                <Button title="Merge…" compact secondary onPress={() => setMerging(a)} />
              </View>
            }
          />
        ))}
      </Group>
      <Sheet visible={!!merging} onClose={() => setMerging(null)} title={merging ? `Merge ${merging.name} into` : undefined}>
        {targets.length ? (
          <Group>
            {targets.map((target) => (
              <ListItem
                key={target.id}
                left={<AccountThumb account={target} size={32} />}
                title={target.name}
                subtitle={target.institution || undefined}
                onPress={() => {
                  const source = merging;
                  if (!source) return;
                  setMerging(null);
                  // Let the sheet close before the alert (iOS drops alerts over a closing modal).
                  setTimeout(
                    () =>
                      confirm(
                        `Merge into ${target.name}?`,
                        `${source.name}'s cards, statement identifiers and entries move to ${target.name}, and ${source.name} is deleted.`,
                        async () => {
                          await call("mergeReviewAccount", source.id, target.id);
                          toast(`Merged into ${target.name}`);
                          await onChanged();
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
          <Txt muted>No other accounts to merge into.</Txt>
        )}
      </Sheet>
    </Section>
  );
}

/** Rules the assistant created by itself since the last review; undoing one puts its entries back in the queue. */
function NewRules({ rules, onChanged }: { rules: PublicRule[]; onChanged: () => Promise<any> | void }) {
  const { call } = useApi();
  if (!rules.length) return null;
  return (
    <Section title={RULES.newRules} hint="The assistant created these from entries it logged.">
      <Group>
        {rules.map((rule) => (
          <ListItem
            key={rule.id}
            icon="git-branch-outline"
            title={rule.name}
            subtitle={[
              ruleEffectText(rule),
              rule.reason,
              rule.examples.length ? plural(rule.examples.length, "example") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            right={
              <Button
                title="Undo"
                compact
                secondary
                onPress={() =>
                  confirm(
                    `Undo “${rule.name}”?`,
                    "The rule is turned off and the entries it classified go back in the queue.",
                    async () => {
                      const result = await call<{ reopened: number }>("undoReviewRule", rule.id);
                      toast(result?.reopened ? `Undone · ${plural(result.reopened, "entry", "entries")} back in review` : "Rule undone");
                      await onChanged();
                    },
                    "Undo",
                  )
                }
              />
            }
          />
        ))}
      </Group>
    </Section>
  );
}

/** Category, account and label for the selected entries, optionally saved as a rule. */
function CorrectSheet({
  entries,
  accounts,
  visible,
  onClose,
  onDone,
}: {
  entries: ReviewEntry[];
  accounts: Account[];
  visible: boolean;
  onClose: () => void;
  onDone: () => Promise<any> | void;
}) {
  const { call } = useApi();
  const categories = useResource("getCategories", { scope: "main" });
  const [category, setCategory] = useState("");
  const [account, setAccount] = useState("");
  const [label, setLabel] = useState("");
  const [makeRule, setMakeRule] = useState(false);
  const [matchValue, setMatchValue] = useState("");
  const [accountOnly, setAccountOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const descriptions = entries.map((e) => e.description);
  const suggestion = useMemo(() => suggestRuleMatch(descriptions), [descriptions.join("\n")]);
  const reset = () => {
    setCategory("");
    setAccount("");
    setLabel("");
    setMakeRule(false);
    setMatchValue("");
    setAccountOnly(false);
  };
  const nothing = !category && !account && !label.trim();
  const ruleProblem = makeRule
    ? !category && !label.trim()
      ? "A rule needs a category or a label to set."
      : matchValue.trim().length < 2
        ? "Give at least two characters the descriptions contain."
        : descriptions.some((d) => !d.toLowerCase().includes(matchValue.trim().toLowerCase()))
          ? "Every selected description must contain this text."
          : null
    : null;
  const apply = async () => {
    setSaving(true);
    try {
      const result = await call<{ transactions: ReviewEntry[]; rule?: { name: string } }>("correctReviewEntries", {
        ids: entries.map((e) => e.id),
        ...(category ? { category } : {}),
        ...(account ? { account } : {}),
        ...(label.trim() ? { label: label.trim() } : {}),
        markReviewed: true,
        ...(makeRule ? { createRule: { matchValue: matchValue.trim(), accountOnly } } : {}),
      });
      toast(result.rule ? `Saved, with rule “${result.rule.name}”` : `${plural(result.transactions.length, "entry", "entries")} corrected`);
      reset();
      onClose();
      await onDone();
    } catch (error) {
      notice(error);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={`Correct ${plural(entries.length, "entry", "entries")}`}
      subtitle="Corrected entries are marked reviewed."
      footer={<Button title="Apply" loading={saving} disabled={nothing || !!ruleProblem || saving} onPress={() => void apply()} />}
    >
      <Choice
        label="Category"
        value={category}
        placeholder="Keep as is"
        options={[
          { label: "Keep as is", value: "" },
          ...(categories.data || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null })),
        ]}
        onChange={(v) => setCategory(v || "")}
      />
      <Choice
        label="Account"
        value={account}
        placeholder="Keep as is"
        options={[
          { label: "Keep as is", value: "" },
          ...accounts.filter((a) => !a.archived).map((a) => ({ label: a.name, value: a.id, color: a.color })),
        ]}
        onChange={(v) => setAccount(v || "")}
      />
      <Input label="Label" value={label} onChangeText={setLabel} placeholder="Keep as is" />
      <Card style={{ gap: 10 }}>
        <View style={[styles.row, { gap: 10 }]}>
          <Checkbox
            checked={makeRule}
            label="Make a rule from this correction"
            onChange={(on) => {
              setMakeRule(on);
              if (on && !matchValue) setMatchValue(suggestion);
            }}
          />
          <Txt style={{ flex: 1 }}>Make a rule from this correction</Txt>
        </View>
        {makeRule && (
          <>
            <Input
              label="When the description contains"
              value={matchValue}
              onChangeText={setMatchValue}
              autoCapitalize="none"
              error={ruleProblem || undefined}
            />
            <View style={[styles.row, { gap: 10 }]}>
              <Checkbox checked={accountOnly} label="Only for this account" onChange={setAccountOnly} />
              <Txt style={{ flex: 1 }}>Only for this account</Txt>
            </View>
            <Txt muted size={12}>
              Future entries and imports that match get the same category and label.
            </Txt>
          </>
        )}
      </Card>
    </Sheet>
  );
}

/**
 * Statements staged for import wait here too: open them all in one review,
 * or pick some under Import's Staged tab.
 */
function StagedImports({ navigation }: any) {
  const drafts = useResource("getAgentDrafts");
  const staged = ((drafts.data as any)?.drafts || []).filter(isOpenDraft);
  if (!staged.length) return null;
  const summary = stagedSummary(staged);
  const labelling = staged.reduce((n: number, d: any) => n + Number(d.reviewSummary?.labelling || 0), 0);
  return (
    <Card style={{ gap: 10 }}>
      <View style={[styles.row, { gap: 8 }]}>
        <Ionicons name="layers-outline" size={18} color={BRAND} />
        <Txt bold>Staged imports</Txt>
      </View>
      <Txt muted size={13}>
        {summary.text}
        {labelling ? ` · ${labelling} to label` : ""}
      </Txt>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button
            title="Review all"
            compact
            icon="albums-outline"
            onPress={() => navigation.navigate("Draft", { ids: staged.map((d: any) => d.id), fromReview: true })}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            title="Choose…"
            compact
            secondary
            onPress={() => navigation.navigate("Main", { screen: "Import", params: { openTab: "Staged", refreshKey: Date.now() } })}
          />
        </View>
      </View>
    </Card>
  );
}
const PAGE = 50;
/** The width of the dot between the summary line's reasons. */
const SEPARATOR = 14;

/** A needs-you reason on a row: a small chip in the primary tint. */
function ReasonChip({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ borderRadius: RADIUS.chip, paddingHorizontal: 6, paddingVertical: 1, backgroundColor: colors.tint }}>
      <Txt bold size={11} style={{ color: colors.purple }}>
        {label}
      </Txt>
    </View>
  );
}

/**
 * A row's one meta line under its name: what needs a decision, as chips, then
 * quiet details (the card when the account is in question, a foreign charge,
 * who owes it). The routine reasons stay off the row.
 */
function reviewMeta(item: ReviewEntry, account?: Account) {
  const reasons = item.reviewStatus === "to_review" ? needsYouReasons(item.reviewReasons) : [];
  const accountInQuestion = reasons.includes("new_account") || reasons.includes("unknown_account");
  const details = [
    // The card's edge is the account's colour; name it only when there is none.
    account && !account.color ? account.name : null,
    accountInQuestion && item.card?.last4 ? `Card ·· ${item.card.last4}` : null,
    foreignAmountDetail(item),
    // Who owes it gets a chip of its own (below).
    item.reimbursable && !item.reimbursable.owedBy ? `Reimbursable ${money(item.reimbursable.owed)}` : null,
    item.reimbursementResolvedAt ? "Resolved manually" : null,
  ].filter(Boolean);
  const chips = [...reasons.map(reviewReasonLabel), ...(item.reimbursementProposal ? ["Looks like a repayment"] : [])];
  const owedBy = item.reimbursable?.owedBy;
  if (!chips.length && !details.length && !owedBy) return null;
  return (
    <>
      {chips.map((chip) => (
        <ReasonChip key={chip} label={chip} />
      ))}
      {!!owedBy && !!item.reimbursable && <PersonChip name={owedBy} amount={money(item.reimbursable.owed)} />}
      {details.length > 0 && (
        <Txt muted size={12} style={{ flexShrink: 1 }}>
          {details.join(" · ")}
        </Txt>
      )}
    </>
  );
}

/** A reason to filter by, with its count; several can be on at once. */
function ReasonToggle({ label, count, on, onPress }: { label: string; count: number; on: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 40,
        borderRadius: RADIUS.control,
        paddingHorizontal: 12,
        backgroundColor: on ? colors.tint : colors.card,
        borderWidth: 1,
        borderColor: on ? colors.purple : colors.line,
      }}
    >
      <Txt bold size={13} style={{ color: on ? colors.purple : colors.text }}>
        {label}
      </Txt>
      <Txt size={12} style={{ color: on ? colors.purple : colors.muted, fontVariant: ["tabular-nums"] }}>
        {count}
      </Txt>
    </Pressable>
  );
}

/** More filters: the routine reasons, source, account and dates. Each change applies at once. */
function FiltersSheet({
  visible,
  onClose,
  reasons,
  counts,
  onToggleReason,
  source,
  onSource,
  account,
  onAccount,
  accounts,
  dateFrom,
  onDateFrom,
  dateTo,
  onDateTo,
}: {
  visible: boolean;
  onClose: () => void;
  reasons: string[];
  counts: Record<string, number> | undefined;
  onToggleReason: (reason: string) => void;
  source: string;
  onSource: (value: string) => void;
  account: string;
  onAccount: (value: string) => void;
  accounts: Account[];
  dateFrom: string;
  onDateFrom: (value: string) => void;
  dateTo: string;
  onDateTo: (value: string) => void;
}) {
  const routine = REVIEW_REASONS.filter((r) => !isNeedsYouReason(r) && ((counts?.[r] ?? 0) > 0 || reasons.includes(r)));
  return (
    <Sheet visible={visible} onClose={onClose} title="More filters" footer={<Button title="Done" onPress={onClose} />}>
      {routine.length > 0 && (
        <View style={{ gap: 8 }}>
          <Txt muted size={13} bold>
            Reason
          </Txt>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {routine.map((r) => (
              <ReasonToggle key={r} label={reviewReasonLabel(r)} count={counts?.[r] ?? 0} on={reasons.includes(r)} onPress={() => onToggleReason(r)} />
            ))}
          </View>
        </View>
      )}
      <Choice
        label="Source"
        value={source}
        options={[{ label: "All sources", value: "" }, ...ENTRY_SOURCES.map((s) => ({ label: ENTRY_SOURCE_LABELS[s], value: s }))]}
        onChange={(v) => onSource(v || "")}
      />
      <Choice
        label="Account"
        value={account}
        options={[{ label: "All accounts", value: "" }, ...accounts.map((a) => ({ label: a.name, value: a.id, color: a.color }))]}
        onChange={(v) => onAccount(v || "")}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <View style={{ flex: 1 }}>
          <DateField label="From" value={dateFrom} onChange={onDateFrom} />
        </View>
        <View style={{ flex: 1 }}>
          <DateField label="To" value={dateTo} onChange={onDateTo} />
        </View>
      </View>
    </Sheet>
  );
}

export function ReviewScreen({ navigation }: any) {
  const { call } = useApi();
  const { colors } = useTheme();
  const [status, setStatus] = useState("to_review");
  const [search, setSearch] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [needsYou, setNeedsYou] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [source, setSource] = useState("");
  const [account, setAccount] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [reimbursing, setReimbursing] = useState(false);
  const accounts = useResource<Account[]>("getAccounts", { includeArchived: false });
  const choices = useEntryChoices();
  // A date only once it is a whole day (the web build types it).
  const day = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
  const base = {
    status,
    ...(source ? { entrySource: [source] } : {}),
    ...(account ? { account } : {}),
    ...(day(dateFrom) ? { dateFrom } : {}),
    ...(day(dateTo) ? { dateTo } : {}),
  };
  // Reason and Needs you counts and new rules; the counts leave the reason
  // filter out, so each says what it holds.
  const counts = useResource<ReviewQueue>("getReviewQueue", { ...base, limit: 1 });
  const filters = { ...base, ...(reasons.length ? { reasons } : {}), ...(needsYou ? { group: "needs_you" } : {}) };
  // One list in date order; the Needs you filter narrows it.
  const queue = usePaged<ReviewEntry>(
    "getReviewQueue",
    (offset, limit) => [{ ...filters, offset, limit: Math.min(limit, 200) }],
    (data) => ({ items: data?.transactions || [], total: data?.total || 0 }),
    [filters],
    PAGE,
  );
  useEffect(() => { setSelected([]); setSelecting(false); }, [status, needsYou, reasons.join(","), source, account, dateFrom, dateTo]);
  const byId = useMemo(() => new Map((accounts.data || []).map((a) => [a.id, a])), [accounts.data]);
  // The search narrows what is loaded, as on the web.
  const needle = search.trim().toLowerCase();
  const matches = (e: ReviewEntry) => !needle || `${e.description} ${e.label ?? ""}`.toLowerCase().includes(needle);
  const shown = queue.items.filter(matches);
  const chosen = shown.filter((e) => selected.includes(e.id));
  const toggle = (id: string) =>
    setSelected((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  /** A reimbursement's expenses, or the money in that paid an expense back. */
  const pickLinks = (entry: EntryData, mode: "expenses" | "reimbursements") =>
    navigation.navigate("LinkPicker", {
      subject: { transactionId: entry.id },
      mode,
      title: entryTitle({ label: entry.label, description: entry.description, owedBy: entry.reimbursable?.owedBy }),
    });
  const reload = async () => {
    await Promise.all([queue.reload(), counts.reload(), accounts.reload()]);
  };
  const drafts = useLabelDrafts({
    save: (id, text) => call("updateTransaction", id, { label: text || null }),
    onSaved: (id, text) => queue.setItems((items) => items.map((e) => (e.id === id ? { ...e, label: text || null } : e))),
    refresh: reload,
  });
  const markReviewed = async (ids: string[]) => {
    try {
      if (!(await reviewAfterLabels(drafts, ids, (reviewed) => call("setReviewEntriesStatus", reviewed, "reviewed")))) return;
      toast(ids.length === 1 ? REVIEW.markedReviewed : `${entryCount(ids.length)} ${REVIEW.markedReviewed.toLowerCase()}`);
      setSelected((now) => now.filter((id) => !ids.includes(id)));
      await reload();
    } catch (error) {
      notice(error);
    }
  };
  const done = () => {
    setSelected([]);
    setSelecting(false);
  };
  const countOf = (r: string) => (counts.data?.reasons as Record<string, number> | undefined)?.[r] ?? 0;
  const needsYouCount = counts.data?.groups?.needs_you ?? 0;
  const toggleReason = (r: string) => setReasons((now) => (now.includes(r) ? now.filter((x) => x !== r) : [...now, r]));
  // The reasons that need a decision are the summary line; the routine ones are under More filters.
  const summaryReasons = NEEDS_YOU_GROUP_REASONS.filter((r) => countOf(r) > 0 || reasons.includes(r));
  const showSummary = needsYouCount > 0 || needsYou || summaryReasons.length > 0;
  const moreActive = Boolean(source || account || dateFrom || dateTo || reasons.some((r) => !isNeedsYouReason(r)));
  const filtersActive = Boolean(needle || needsYou || reasons.length || moreActive || status !== "to_review");
  const clearFilters = () => {
    setSearch("");
    setNeedsYou(false);
    setReasons([]);
    setSource("");
    setAccount("");
    setDateFrom("");
    setDateTo("");
    setStatus("to_review");
  };
  const autoCreated = (accounts.data || []).filter((a) => a.autoCreated);
  const newRules = counts.data?.newRules || [];
  const hasDecisions = autoCreated.length > 0 || newRules.length > 0;
  // Mark all reviewed covers the loaded entries waiting for review that the
  // search shows; with more to load (or hidden by the search), it says how many.
  const toReview = shown.filter((e) => e.reviewStatus === "to_review");
  const coversAll =
    queue.items.length >= queue.total && toReview.length === queue.items.filter((e) => e.reviewStatus === "to_review").length;

  const renderEntry = (item: ReviewEntry) => {
    const entryAccount = item.accountId ? byId.get(item.accountId) : undefined;
    return (
      <EntryCard
        key={item.id}
        entry={entryOfReview(item)}
        categories={choices.categories}
        accounts={choices.accounts}
        onSaved={reload}
        drafts={drafts}
        linkControls
        onPickExpenses={(entry) => pickLinks(entry, "expenses")}
        onPickReimbursedBy={(entry) => pickLinks(entry, "reimbursements")}
        tone={item.reimbursementProposal ? "purple" : undefined}
        accountColor={entryAccount?.color}
        selecting={selecting}
        selected={selected.includes(item.id)}
        onToggle={() => toggle(item.id)}
        badges={reviewMeta(item, entryAccount)}
      >
        {(controls) => (
          <ReviewEntryDetails
            item={item}
            account={entryAccount}
            controls={controls}
            navigation={navigation}
            selecting={selecting}
            onReload={reload}
            onMarkReviewed={() => void markReviewed([item.id])}
          />
        )}
      </EntryCard>
    );
  };

  const toolbar = (
    <Card style={{ gap: 12 }}>
      <SearchBar value={search} onChangeText={setSearch} placeholder="Search label or description" />
      <Segmented values={Object.keys(STATUS_LABELS)} labels={STATUS_LABELS} value={status} onChange={setStatus} />
      <View style={[styles.row, { gap: 4, marginHorizontal: -8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="More filters"
          onPress={() => setShowFilters(true)}
          style={[styles.row, { gap: 6, minHeight: 44, paddingHorizontal: 8 }]}
        >
          <Ionicons name="options-outline" size={18} color={colors.purple} />
          <Txt bold size={14} style={{ color: colors.purple }}>
            More filters{moreActive ? " · on" : ""}
          </Txt>
        </Pressable>
        {filtersActive && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear filters"
            onPress={clearFilters}
            style={[styles.row, { gap: 4, minHeight: 44, paddingHorizontal: 8 }]}
          >
            <Ionicons name="close" size={18} color={colors.muted} />
            <Txt bold size={14} muted>
              Clear
            </Txt>
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        {!selecting && shown.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Select entries"
            onPress={() => setSelecting(true)}
            style={[styles.row, { gap: 6, minHeight: 44, paddingHorizontal: 8 }]}
          >
            <Ionicons name="checkbox-outline" size={18} color={colors.purple} />
            <Txt bold size={14} style={{ color: colors.purple }}>
              Select
            </Txt>
          </Pressable>
        )}
      </View>
      {showSummary && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6, rowGap: 6 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${REVIEW.needsYou}, ${needsYouCount}`}
            accessibilityState={{ selected: needsYou }}
            onPress={() => setNeedsYou((on) => !on)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 34,
              paddingHorizontal: 12,
              borderRadius: RADIUS.chip,
              borderWidth: 1,
              borderColor: needsYou ? colors.purple : colors.line,
              backgroundColor: needsYou ? colors.tint : "transparent",
            }}
          >
            <Txt bold size={14} style={{ color: needsYou ? colors.purple : colors.text }}>
              {REVIEW.needsYou}
            </Txt>
            <Txt size={13} style={{ color: needsYou ? colors.purple : colors.muted, fontVariant: ["tabular-nums"] }}>
              {needsYouCount}
            </Txt>
          </Pressable>
          {summaryReasons.length > 0 && (
            // Each reason carries the dot before it; the dot of a reason that
            // starts a line falls outside the box and is clipped.
            <View style={{ flexGrow: 1, flexBasis: 240, overflow: "hidden" }}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", rowGap: 2, marginLeft: -SEPARATOR }}>
                {summaryReasons.map((r) => {
                  const on = reasons.includes(r);
                  return (
                    <View key={r} style={{ flexDirection: "row", alignItems: "center" }}>
                      <Txt muted size={14} accessibilityElementsHidden importantForAccessibility="no" style={{ width: SEPARATOR, textAlign: "center" }}>
                        ·
                      </Txt>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${reviewReasonLabel(r)}, ${countOf(r)}`}
                        accessibilityState={{ selected: on }}
                        hitSlop={{ top: 8, bottom: 8 }}
                        onPress={() => toggleReason(r)}
                        style={{ borderRadius: RADIUS.chip, paddingHorizontal: 5, paddingVertical: 4, backgroundColor: on ? colors.tint : "transparent" }}
                      >
                        <Txt size={14} bold={on} style={{ color: on ? colors.purple : colors.muted, fontVariant: ["tabular-nums"] }}>
                          {reviewReasonCount(r, countOf(r))}
                        </Txt>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            </View>
          )}
        </View>
      )}
    </Card>
  );

  const empty = (
    <Card style={{ alignItems: "center", gap: 10, paddingVertical: 36 }}>
      {!filtersActive && (
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.greenTint, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="checkmark-done" size={28} color={colors.green} />
        </View>
      )}
      <Txt bold size={18}>
        {filtersActive ? "No entries match these filters" : REVIEW.allCaughtUp}
      </Txt>
      {!filtersActive && (
        <Txt muted size={14}>
          {REVIEW.nothingWaiting}.
        </Txt>
      )}
    </Card>
  );

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={queue.loading && queue.loaded} onRefresh={() => void reload()} />}
      footer={
        selecting ? (
          <>
            <Txt bold size={14}>
              {selected.length ? `${selected.length} selected` : "Tap entries to select them"}
            </Txt>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button title="Correct…" compact disabled={!chosen.length}
                  // Its label replaces theirs, so theirs save before it, never after.
                  onPress={() => void drafts.flush(chosen.map((e) => e.id)).then((saved) => saved && setCorrecting(true))} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title="Reimbursable…" compact secondary disabled={!chosen.length} onPress={() => setReimbursing(true)} />
              </View>
              {status !== "reviewed" && (
                <View style={{ flex: 1 }}>
                  <Button
                    title={REVIEW.markReviewed}
                    compact
                    secondary
                    disabled={!chosen.length}
                    onPress={() => void markReviewed(chosen.map((e) => e.id))}
                  />
                </View>
              )}
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Button
                  title={chosen.length === shown.length ? "Select none" : "Select all shown"}
                  compact
                  ghost
                  onPress={() => setSelected(chosen.length === shown.length ? [] : shown.map((e) => e.id))}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Button title="Done" compact ghost onPress={done} />
              </View>
            </View>
          </>
        ) : undefined
      }
    >
      <StagedImports navigation={navigation} />
      {hasDecisions && (
        <>
          <NewRules rules={newRules} onChanged={reload} />
          <NewAccounts accounts={accounts.data || []} onChanged={reload} />
        </>
      )}
      {toolbar}
      {!queue.loaded || queue.error ? (
        <State loading={queue.loading} error={queue.error} reload={reload} data={queue.loaded || null} />
      ) : !shown.length ? (
        empty
      ) : (
        <View style={{ gap: 12 }}>
          {!selecting && toReview.length > 0 && (
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
              <Button
                // Only what's loaded and shown: otherwise say how many.
                title={coversAll ? REVIEW.markAllReviewed : `Mark ${toReview.length} reviewed`}
                compact
                secondary
                icon="checkmark-done"
                onPress={() => void markReviewed(toReview.map((e) => e.id))}
              />
            </View>
          )}
          {shown.map(renderEntry)}
          {queue.items.length < queue.total && (
            <Button
              title={`Load more (${queue.total - queue.items.length} left)`}
              secondary
              compact
              loading={queue.loadingMore}
              onPress={queue.loadMore}
            />
          )}
        </View>
      )}
      <FiltersSheet
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        reasons={reasons}
        counts={counts.data?.reasons as Record<string, number> | undefined}
        onToggleReason={toggleReason}
        source={source}
        onSource={setSource}
        account={account}
        onAccount={setAccount}
        accounts={accounts.data || []}
        dateFrom={dateFrom}
        onDateFrom={setDateFrom}
        dateTo={dateTo}
        onDateTo={setDateTo}
      />
      <CorrectSheet
        entries={chosen}
        accounts={accounts.data || []}
        visible={correcting}
        onClose={() => setCorrecting(false)}
        onDone={async () => {
          done();
          await reload();
        }}
      />
      <ReimbursableSheet
        visible={reimbursing}
        current={chosen.length === 1 ? chosen[0].reimbursable : null}
        ids={chosen.map((e) => e.id)}
        amountOut={chosen.length === 1 ? Number(chosen[0].amountOut || 0) : undefined}
        onClose={() => setReimbursing(false)}
        onSaved={async () => {
          done();
          await reload();
        }}
      />
    </Screen>
  );
}
