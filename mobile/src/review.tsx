import { REVIEW, RULES, entryCount } from "../../frontend/shared/glossary";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, RefreshControl, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi, usePaged, useResource } from "./api";
import {
  BRAND,
  Button,
  Card,
  Checkbox,
  Choice,
  Chips,
  confirm,
  Empty,
  Group,
  Input,
  ListItem,
  money,
  notice,
  Pill,
  plural,
  Screen,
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
import { ReimbursableSheet, RepaymentProposalCard } from "./reimbursables";
import { AccountThumb } from "./accounts";
import type { Account } from "../../frontend/shared/accountTypes";
import { autoCreatedFromDisplay } from "../../frontend/shared/accountTypes";
import { isOpenDraft, stagedSummary } from "../../frontend/shared/stagedDrafts";
import {
  ENTRY_SOURCE_LABELS,
  ENTRY_SOURCES,
  NEEDS_YOU_REASONS,
  REVIEW_REASON_LABELS,
  reviewReasonsText,
} from "../../frontend/shared/entrySource";
import {
  REVIEW_REASONS,
  ruleEffectText,
  suggestRuleMatch,
  type PublicRule,
  type ReviewEntry,
  type ReviewQueue,
} from "../../frontend/shared/reviewTypes";
import { DecisionBlock } from "./decision";
import { EntryCard, entryOfReview, useEntryChoices, type EntryData } from "./entry";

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
export function ReviewScreen({ navigation }: any) {
  const { call } = useApi();
  const { colors } = useTheme();
  const [status, setStatus] = useState("to_review");
  const [showFilters, setShowFilters] = useState(false);
  const [reason, setReason] = useState("");
  const [source, setSource] = useState("");
  const [account, setAccount] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [reimbursing, setReimbursing] = useState(false);
  const [open, setOpen] = useState<string[]>([]);
  const pendingEdits = useRef(new Map<string, Promise<boolean>>());
  const accounts = useResource<Account[]>("getAccounts", { includeArchived: false });
  const choices = useEntryChoices();
  const base = {
    status,
    ...(source ? { entrySource: [source] } : {}),
    ...(account ? { account } : {}),
  };
  // Reason counts ignore the reason filter, so the chips show what each holds.
  const counts = useResource<ReviewQueue>("getReviewQueue", { ...base, limit: 1 });
  const filters = { ...base, ...(reason ? { reasons: [reason] } : {}) };
  const queue = usePaged<ReviewEntry>(
    "getReviewQueue",
    (offset, limit) => [{ ...filters, offset, limit: Math.min(limit, 200) }],
    (data) => ({ items: data.transactions || [], total: data.total || 0 }),
    [filters],
    50,
  );
  useEffect(() => { setSelected([]); setSelecting(false); }, [status, reason, source, account]);
  const byId = useMemo(() => new Map((accounts.data || []).map((a) => [a.id, a])), [accounts.data]);
  const chosen = queue.items.filter((e) => selected.includes(e.id));
  const toggle = (id: string) =>
    setSelected((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  /** A reimbursement's expenses, or the money in that paid an expense back. */
  const pickLinks = (entry: EntryData, mode: "expenses" | "reimbursements") =>
    navigation.navigate("LinkPicker", {
      subject: { transactionId: entry.id },
      mode,
      title: entry.label || entry.description,
    });
  const reload = async () => {
    await Promise.all([queue.reload(), counts.reload(), accounts.reload()]);
  };
  const markReviewed = async (ids: string[]) => {
    try {
      const saved = await Promise.all(ids.map((id) => pendingEdits.current.get(id) ?? true));
      if (saved.some((ok) => !ok)) return;
      await call("setReviewEntriesStatus", ids, "reviewed");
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
  const reasonCounts = counts.data?.reasons;
  // Reasons that need a decision are chips; the routine ones (the AI chose
  // the category, no rule matched) are under More filters.
  const isNeedsYou = (r: string) => (NEEDS_YOU_REASONS as readonly string[]).includes(r);
  const shownReasons: string[] = REVIEW_REASONS.filter((r) => ((reasonCounts as Record<string, number> | undefined)?.[r] ?? 0) > 0 || r === reason);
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
                <Button title="Correct…" compact disabled={!chosen.length} onPress={() => setCorrecting(true)} />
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
                  title={selected.length === queue.items.length ? "Select none" : "Select all shown"}
                  compact
                  ghost
                  onPress={() => setSelected(selected.length === queue.items.length ? [] : queue.items.map((e) => e.id))}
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
      <NewRules rules={counts.data?.newRules || []} onChanged={reload} />
      <NewAccounts accounts={accounts.data || []} onChanged={reload} />
      <Card style={{ gap: 12 }}>
        <View style={styles.between}>
          <View>
            <Txt figure size={36}>
              {queue.loaded ? queue.total : "–"}
            </Txt>
            <Txt caps muted style={{ marginTop: 6 }}>
              {status === "to_review" ? REVIEW.waiting : status === "reviewed" ? REVIEW.reviewed.toLowerCase() : "entries"}
            </Txt>
          </View>
          {!selecting && queue.items.length > 0 && (
            <View style={{ gap: 6, alignItems: "flex-end" }}>
              {status !== "reviewed" && queue.items.some((e) => e.reviewStatus === "to_review") && (
                <Button
                  title={REVIEW.markAllReviewed}
                  compact
                  icon="checkmark-done"
                  onPress={() => void markReviewed(queue.items.filter((e) => e.reviewStatus === "to_review").map((e) => e.id))}
                />
              )}
              <Button title="Select" compact ghost icon="checkbox-outline" onPress={() => setSelecting(true)} />
            </View>
          )}
        </View>
        <Segmented values={Object.keys(STATUS_LABELS)} labels={STATUS_LABELS} value={status} onChange={setStatus} />
        <Chips
          values={["", ...shownReasons.filter(isNeedsYou)]}
          labels={{ "": "All", ...REVIEW_REASON_LABELS }}
          counts={reasonCounts ? { "": counts.data?.total, ...reasonCounts } : undefined}
          value={reason}
          onChange={setReason}
        />
        <Pressable accessibilityRole="button" onPress={() => setShowFilters(!showFilters)} style={[styles.row, { gap: 6 }]}>
          <Ionicons name="options-outline" size={16} color={colors.purple} />
          <Txt bold size={13} style={{ color: colors.purple }}>
            {showFilters ? "Hide filters" : `More filters${source || account || (reason && !isNeedsYou(reason)) ? " · on" : ""}`}
          </Txt>
        </Pressable>
        {showFilters && shownReasons.some((r) => !isNeedsYou(r)) && (
          <Chips
            values={shownReasons.filter((r) => !isNeedsYou(r))}
            labels={REVIEW_REASON_LABELS}
            counts={reasonCounts}
            value={reason}
            onChange={(v) => setReason(v === reason ? "" : v)}
          />
        )}
        {showFilters && (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Choice
                compact
                label="Source"
                value={source}
                options={[
                  { label: "All sources", value: "" },
                  ...ENTRY_SOURCES.map((s) => ({ label: ENTRY_SOURCE_LABELS[s], value: s })),
                ]}
                onChange={(v) => setSource(v || "")}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Choice
                compact
                label="Account"
                value={account}
                options={[
                  { label: "All accounts", value: "" },
                  ...(accounts.data || []).map((a) => ({ label: a.name, value: a.id, color: a.color })),
                ]}
                onChange={(v) => setAccount(v || "")}
              />
            </View>
          </View>
        )}
      </Card>
      <State loading={queue.loading} error={queue.error} reload={queue.reload} data={queue.loaded || null} />
      {queue.loaded &&
        (queue.items.length === 0 ? (
          <Card style={{ alignItems: "center", gap: 10, paddingVertical: 36 }}>
            <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.greenTint, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="checkmark-done" size={28} color={colors.green} />
            </View>
            <Txt bold size={18}>
              {status === "to_review" && !reason && !source && !account ? REVIEW.allCaughtUp : "No entries match these filters"}
            </Txt>
            {status === "to_review" && !reason && !source && !account && (
              <Txt muted size={14}>
                {REVIEW.nothingWaiting}.
              </Txt>
            )}
          </Card>
        ) : (
          <View style={{ gap: 12 }}>
            {queue.items.map((item) => {
              const entryAccount = item.accountId ? byId.get(item.accountId) : undefined;
              // The card's stripe is the account's colour; name the account only without one. The card stays.
              const accountText = [entryAccount?.color ? null : entryAccount?.name || item.account, item.card?.last4 ? `Card ·· ${item.card.last4}` : null]
                .filter(Boolean)
                .join(" · ");
              const why = item.reviewStatus === "to_review" ? reviewReasonsText(item.reviewReasons) : "";
              const hasDecision = !!(item.decision || item.classification?.decidedBy || item.precedents?.length);
              const showing = hasDecision && open.includes(item.id);
              return (
                <EntryCard
                  key={item.id}
                  entry={entryOfReview(item)}
                  categories={choices.categories}
                  accounts={choices.accounts}
                  onSaved={reload}
                  pendingEdits={pendingEdits}
                  linkControls
                  onPickExpenses={(entry) => pickLinks(entry, "expenses")}
                  onPickReimbursedBy={(entry) => pickLinks(entry, "reimbursements")}
                  tone={item.reimbursementProposal ? "purple" : undefined}
                  accountColor={entryAccount?.color}
                  selecting={selecting}
                  selected={selected.includes(item.id)}
                  onToggle={() => toggle(item.id)}
                  badges={
                    <>
                      {!!(accountText || item.reimbursable || item.reimbursementResolvedAt) && (
                        <Txt muted size={12} style={{ width: "100%" }}>
                          {[
                            accountText || null,
                            item.reimbursable ? `Reimbursable · ${money(item.reimbursable.owed)}${item.reimbursable.note ? ` ${item.reimbursable.note}` : ""}` : null,
                            item.reimbursementResolvedAt ? "Resolved manually" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Txt>
                      )}
                      {!!why && (
                        <Txt muted size={12} style={{ width: "100%" }}>
                          <Txt bold size={12}>Why: </Txt>
                          {why}
                        </Txt>
                      )}
                      {!!item.reimbursementProposal && <Pill tone="purple" label="Looks like a repayment" />}
                    </>
                  }
                >
                  {!!item.reimbursementProposal && !selecting && (
                    <RepaymentProposalCard proposal={item.reimbursementProposal} title={item.label || item.description} navigation={navigation} onConfirmed={reload} />
                  )}
                  {showing && (
                    <DecisionBlock
                      classification={item.classification}
                      decision={item.decision}
                      merchant={item.merchant}
                      transactionType={item.transactionType}
                      precedents={item.precedents}
                    />
                  )}
                  {!selecting && (
                    <View style={[styles.between, { gap: 8 }]}>
                      {hasDecision ? (
                        <Button
                          title={showing ? "Hide decision" : "How it was decided"}
                          label={showing ? "Hide decision" : "Show decision"}
                          compact
                          ghost
                          onPress={() =>
                            setOpen((now) => (now.includes(item.id) ? now.filter((x) => x !== item.id) : [...now, item.id]))
                          }
                        />
                      ) : (
                        <View />
                      )}
                      {item.reviewStatus === "to_review" && (
                        <Button title={REVIEW.markReviewed} compact icon="checkmark" onPress={() => void markReviewed([item.id])} />
                      )}
                    </View>
                  )}
                </EntryCard>
              );
            })}
            {queue.items.length < queue.total && (
              <Button title={`Load more (${queue.total - queue.items.length})`} secondary compact loading={queue.loadingMore} onPress={queue.loadMore} />
            )}
          </View>
        ))}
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
