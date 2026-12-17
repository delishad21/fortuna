import { ENTRY_TYPE, EXPORT, PAGES, REVIEW, STATEMENT } from "../../frontend/shared/glossary";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi, usePaged, useResource } from "./api";
import {
  RADIUS,
  ActionMenu,
  Banner,
  BRAND,
  Button,
  Card,
  Checkbox,
  Choice,
  Chips,
  confirm,
  DateField,
  StatementPill,
  statementNote,
  Empty,
  fmtDate,
  Footer,
  Form,
  Group,
  Heading,
  humanize,
  IconButton,
  Input,
  KeyValue,
  ListItem,
  money,
  moneyCode,
  MultiSelect,
  notice,
  Pill,
  plural,
  Screen,
  SearchBar,
  Section,
  Segmented,
  Sheet,
  State,
  styles,
  Dot,
  toast,
  Txt,
  useTheme,
  fmtWhen,
} from "./ui";
import { userToday } from "./timezone";
import { shareCsv } from "./sharing";
import { ReimbursableSection, ReimbursableSheet, useConfirmRepayment } from "./reimbursables";
import { SgdAmountEditor } from "./decision";
import { ActionsSection, AttentionCard, ClassifiedSection, DetailsSection, StatementDataSection, TypeSection } from "./entryDetails";
import { classificationSummary, entryKindOptions, reimbursedByText, reviewAttention, statementDataRows } from "../../frontend/shared/entryDetails";
import {
  emptyPart,
  initialSplitParts,
  leftToAssign,
  partsFromPayload,
  SPLIT,
  splitOriginOf,
  splitOriginText,
  splitPayload,
  splitProblem,
  type SplitPartDraft,
  type SplitPartPayload,
} from "../../frontend/shared/split";
import { pickImage, TransactionThumb } from "./images";
import { CalendarDay, CalendarRow } from "./calendarRows";
import { accountDisplay, accountName } from "../../frontend/shared/accounts";
import { cardDisplay } from "../../frontend/shared/accountTypes";
import { UNCATEGORIZED_COLOR } from "../../frontend/shared/tint";
import { monthOptions } from "../../frontend/shared/months";
import { groupAccounts } from "../../frontend/shared/accountPage";
import type { Account } from "../../frontend/shared/accountTypes";
import {
  activePreset,
  cardShort,
  EMPTY_TX_FILTERS,
  parseTxFilters,
  periodPresets,
  REVIEW_FILTERS,
  REVIEW_FILTER_LABELS,
  SOURCE_FILTERS,
  SOURCE_FILTER_LABELS,
  STATEMENT_FILTERS,
  STATEMENT_FILTER_LABELS,
  summaryParts,
  TYPE_FILTERS,
  TYPE_FILTER_LABELS,
  txFilterChips,
  txFilterCount,
  txListQuery,
  UNCATEGORIZED_FILTER,
  type TxFilterChip,
  type TxFilters,
  type TxSummary,
} from "../../frontend/shared/transactionFilters";
import {
  isAmountMissing,
  isAmountUnknown,
  isEstimated,
  originalAmountText,
  sgdAmountNote,
} from "../../frontend/shared/foreignAmounts";
import {
  ENTRY_SOURCES,
  ENTRY_SOURCE_LABELS,
  entrySourceLabel,
  RECONCILED_FILTER_OPTIONS,
  statementParam,
  statementStatusDetail,
  statementStatusLabel,
  reviewStatusParam,
} from "../../frontend/shared/entrySource";

/**
 * The list's filters as the getTransactions action takes them: the period's
 * days as the start of the first and the end of the last, in UTC like the
 * web (transaction dates are calendar days stored as midnight UTC).
 */
const toQuery = (filters: TxFilters) => {
  const { from, to, ...rest } = txListQuery(filters);
  const q: any = {
    ...rest,
    dateFrom: from ? `${from}T00:00:00.000Z` : undefined,
    dateTo: to ? `${to}T23:59:59.999Z` : undefined,
  };
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== "" && v != null));
};

/** "a:<accountId>" or "c:<accountId>:<cardId>": one choice for the account-or-card picker. */
const accountChoiceValue = (f: Pick<TxFilters, "account" | "card">) =>
  f.card ? `c:${f.account}:${f.card}` : f.account ? `a:${f.account}` : "";

function FilterSheet({ visible, onClose, filters, onApply, categories, accounts }: {
  visible: boolean;
  onClose: () => void;
  filters: TxFilters;
  onApply: (filters: TxFilters) => void;
  categories: any[] | null;
  accounts: Account[] | null;
}) {
  const [draft, setDraft] = useState<TxFilters>(filters);
  const years = useResource<number[]>("getTransactionYears");
  useEffect(() => {
    if (visible) setDraft(filters);
  }, [visible, filters]);
  const set = (patch: Partial<TxFilters>) => setDraft((d) => ({ ...d, ...patch }));
  const today = userToday();
  const preset = activePreset(draft, today);
  // Grouped like Settings › Accounts & cards: each account, then its cards under it.
  const { toConfirm, groups } = groupAccounts(accounts || []);
  const accountOptions = [...toConfirm, ...groups.flatMap((g) => g.accounts)].flatMap((a) => [
    { label: a.name, value: `a:${a.id}`, color: a.color, hint: a.cards.length ? plural(a.cards.length, "card") : undefined },
    ...a.cards.map((card) => ({ label: `${a.name} ${cardShort(card)}`, value: `c:${a.id}:${card.id}`, color: a.color, hint: cardDisplay(card) })),
  ]);
  const months = monthOptions(years.data || [], today);
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Filters"
      footer={
        <View style={styles.row}>
          <Button
            title="Clear all"
            secondary
            style={{ flex: 1 }}
            onPress={() => {
              onApply({ ...EMPTY_TX_FILTERS, q: filters.q });
              onClose();
            }}
          />
          <Button
            title="Apply"
            style={{ flex: 2 }}
            onPress={() => {
              if (draft.min !== "" && !Number.isFinite(Number(draft.min))) return Alert.alert("Minimum amount must be a number");
              if (draft.max !== "" && !Number.isFinite(Number(draft.max))) return Alert.alert("Maximum amount must be a number");
              onApply(draft);
              onClose();
            }}
          />
        </View>
      }
    >
      <Choice
        label="Account or card"
        value={accountChoiceValue(draft)}
        options={[{ label: "All accounts", value: "" }, ...accountOptions]}
        onChange={(value: string) => {
          const [kind, account = "", card = ""] = String(value || "").split(":");
          set(kind === "c" ? { account, card } : { account: kind === "a" ? account : "", card: "" });
        }}
      />
      <Section title="Period">
        <View style={{ gap: 10 }}>
          <Chips
            values={periodPresets(today).map((p) => p.key)}
            labels={Object.fromEntries(periodPresets(today).map((p) => [p.key, p.label]))}
            value={preset ?? ""}
            onChange={(key) => {
              const chosen = periodPresets(today).find((p) => p.key === key);
              if (chosen) set(chosen.patch);
            }}
          />
          <Choice
            label="Month"
            compact
            value={draft.month}
            options={[{ label: draft.from || draft.to ? "Custom range" : "Any month", value: "" }, ...months]}
            onChange={(month: string) => set({ month: month || "", from: "", to: "" })}
          />
          <View style={[styles.row, { alignItems: "flex-start" }]}>
            <View style={{ flex: 1 }}>
              <DateField label="From" value={draft.month ? "" : draft.from} onChange={(from) => set({ month: "", from, to: draft.month ? "" : draft.to })} />
            </View>
            <View style={{ flex: 1 }}>
              <DateField label="To" value={draft.month ? "" : draft.to} onChange={(to) => set({ month: "", to, from: draft.month ? "" : draft.from })} />
            </View>
          </View>
        </View>
      </Section>
      <Section title="Amount">
        <View style={[styles.row, { alignItems: "flex-start" }]}>
          <View style={{ flex: 1 }}>
            <Input label="Min" value={draft.min} keyboardType="decimal-pad" placeholder="0.00" onChangeText={(min: string) => set({ min: min.trim() })} />
          </View>
          <View style={{ flex: 1 }}>
            <Input label="Max" value={draft.max} keyboardType="decimal-pad" placeholder="0.00" onChangeText={(max: string) => set({ max: max.trim() })} />
          </View>
        </View>
      </Section>
      <Section title="Type">
        <Chips
          values={["", ...TYPE_FILTERS]}
          labels={{ "": "All", ...TYPE_FILTER_LABELS }}
          value={draft.type}
          onChange={(type) => set({ type: type as TxFilters["type"] })}
        />
      </Section>
      <Section title="Source">
        <Chips
          values={["", ...SOURCE_FILTERS]}
          labels={{ "": "All", ...SOURCE_FILTER_LABELS }}
          value={draft.source}
          onChange={(source) => set({ source: source as TxFilters["source"] })}
        />
      </Section>
      <Section title="Review">
        {/* Reviewed entries by default: the rest wait in To review, outside the ledger. */}
        <Segmented
          values={[...REVIEW_FILTERS]}
          labels={REVIEW_FILTER_LABELS}
          value={draft.review}
          onChange={(review) => set({ review: review as TxFilters["review"] })}
        />
      </Section>
      <Section title="Statement">
        <Chips
          values={["", ...STATEMENT_FILTERS]}
          labels={{ "": "All", ...STATEMENT_FILTER_LABELS }}
          value={draft.statement}
          onChange={(statement) => set({ statement: statement as TxFilters["statement"] })}
        />
      </Section>
      <Section title="Order">
        <Segmented
          values={["desc", "asc"]}
          labels={{ desc: "Newest first", asc: "Oldest first" }}
          value={draft.order}
          onChange={(order) => set({ order: order === "asc" ? "asc" : "desc" })}
        />
      </Section>
      <Section title="Categories" hint="Leave all unticked to include every category.">
        <MultiSelect
          options={[
            ...(categories || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color })),
            ...((categories || []).some((c: any) => c.name === "Uncategorized")
              ? []
              : [{ label: "Uncategorized", value: UNCATEGORIZED_FILTER, color: UNCATEGORIZED_COLOR }]),
          ]}
          value={draft.categories}
          onChange={(categories) => set({ categories })}
        />
      </Section>
    </Sheet>
  );
}

/** An active filter as a removable chip: its colour dot, its name and a close button. */
function FilterChip({ chip, onRemove }: { chip: TxFilterChip; onRemove: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Remove ${chip.label}`}
      onPress={onRemove}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        maxWidth: 220,
        minHeight: 34,
        paddingLeft: 11,
        paddingRight: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: pressed ? colors.sunken : colors.card,
      })}
    >
      {chip.color ? <Dot color={chip.color} size={8} /> : null}
      <Txt size={13} numberOfLines={1} style={{ flexShrink: 1 }}>
        {chip.label}
      </Txt>
      <Ionicons name="close" size={16} color={colors.muted} />
    </Pressable>
  );
}

function BulkSheet({ visible, onClose, kind, categories, onApply, count }: any) {
  const [categoryId, setCategoryId] = useState("");
  const [date, setDate] = useState("");
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={kind === "date" ? "Change date" : "Set category"}
      subtitle={plural(count, "transaction")}
      footer={
        <Button
          title="Apply"
          disabled={kind === "date" ? !date : !categoryId}
          onPress={() => {
            onApply(kind === "date" ? { date } : { categoryId });
            onClose();
          }}
        />
      }
    >
      {kind === "date" ? (
        <DateField label="New date" value={date} onChange={setDate} />
      ) : (
        <Choice
          label="Category"
          value={categoryId}
          options={(categories || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null }))}
          onChange={setCategoryId}
        />
      )}
    </Sheet>
  );
}
/**
 * Filters from navigation params: the web's URL params (account, card, month,
 * category, q, type, source, review, statement, min, max, from, to, order),
 * plus `search` from older links and `filters` with the old field names.
 */
function filtersFromParams(params: any): TxFilters {
  const flat: Record<string, string> = {};
  for (const [key, value] of Object.entries(params || {})) if (typeof value === "string") flat[key] = value;
  if (flat.search && !flat.q) flat.q = flat.search;
  const old = params?.filters;
  if (old && typeof old === "object") {
    if (old.reconciled) flat.statement = String(old.reconciled);
    if (old.dateFrom) flat.from = String(old.dateFrom).slice(0, 10);
    if (old.dateTo) flat.to = String(old.dateTo).slice(0, 10);
  }
  return parseTxFilters(flat);
}

export function TransactionsScreen({ navigation, route }: any) {
  const { call } = useApi();
  const { colors } = useTheme();
  const [filters, setFilters] = useState<TxFilters>(() => filtersFromParams(route.params));
  const [search, setSearch] = useState(filters.q);
  const [showFilters, setShowFilters] = useState(false);
  // An entry a link opened: the list loads down to it, scrolls there and opens it.
  const [focus, setFocus] = useState<{ id: string; offset: number } | null>(null);
  const [entryNote, setEntryNote] = useState("");
  const [summary, setSummary] = useState<TxSummary | null>(null);
  const listRef = useRef<SectionList<any>>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [allFiltered, setAllFiltered] = useState(false);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [bulk, setBulk] = useState<"" | "category" | "date">("");
  const [reimbursing, setReimbursing] = useState(false);
  // Home, Analytics and other screens open the list filtered (the same
  // params as the web's URL); each visit with params starts from them.
  const paramsKey = JSON.stringify(route.params ?? {});
  const seenParams = useRef(paramsKey);
  useEffect(() => {
    if (seenParams.current === paramsKey) return;
    seenParams.current = paramsKey;
    const next = filtersFromParams(route.params);
    setFilters(next);
    setSearch(next.q);
    setFocus(null);
    setEntryNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramsKey]);
  useEffect(() => {
    const timer = setTimeout(() => setFilters((f) => (f.q === search.trim() ? f : { ...f, q: search.trim() })), 300);
    return () => clearTimeout(timer);
  }, [search]);
  const changeFilters = (patch: Partial<TxFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    if ("q" in patch) setSearch(patch.q ?? "");
    setFocus(null);
    setEntryNote("");
  };
  // entry=<id>: where it sits under these filters. Waiting for review, it is
  // outside the default (reviewed) list, so the list shows every status.
  const entryId = typeof route.params?.entry === "string" ? route.params.entry : "";
  const entryKey = `${paramsKey}`;
  const placed = useRef("");
  useEffect(() => {
    if (!entryId || placed.current === entryKey) return;
    placed.current = entryKey;
    const start = filtersFromParams(route.params);
    void (async () => {
      try {
        let position: any = await call("getTransactionPosition", entryId, toQuery(start));
        let used = start;
        if (position && !position.matches && position.reviewStatus === "to_review" && start.review === "reviewed") {
          used = { ...start, review: "all" };
          position = await call("getTransactionPosition", entryId, toQuery(used));
        }
        if (position?.matches && position.offset != null) {
          setFilters(used);
          setFocus({ id: entryId, offset: position.offset });
        } else setEntryNote(position ? "That entry isn't in this list." : "That entry no longer exists.");
      } catch (err: any) {
        setEntryNote(err.message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryKey]);
  const q = toQuery(filters);
  const list = usePaged(
    "getTransactions",
    (offset, limit) => [{ ...q, limit, offset, includeSummary: offset === 0 }],
    (d) => {
      if (d.summary) setSummary(d.summary);
      return { items: d.transactions || [], total: d.total || 0 };
    },
    [q],
    50,
    focus ? focus.offset + 1 : 0,
  );
  const categories = useResource("getCategories", { scope: "main" });
  const accounts = useResource("getAccountNumbers");
  const financialAccounts = useResource<Account[]>("getAccounts", { includeArchived: false });
  // The list is reviewed entries only; this says how many wait in To review.
  const toReview = useResource<{ total: number }>("getReviewQueue", { limit: 1 });
  const waiting = toReview.data?.total ?? 0;
  const names = useMemo(
    () => Object.fromEntries((accounts.data || []).map((a: any) => [a.accountIdentifier, a.label || a.accountIdentifier])),
    [accounts.data],
  );
  const accountColors = useMemo(
    () => Object.fromEntries((accounts.data || []).map((a: any) => [a.accountIdentifier, a.color])),
    [accounts.data],
  );
  // One card per day: each section holds its day's rows as one item.
  const sections = useMemo(() => {
    const out: { key: string; title: string; data: any[][] }[] = [];
    for (const row of list.items) {
      const key = String(row.date || "").slice(0, 10);
      let last = out[out.length - 1];
      if (last?.key !== key) {
        last = { key, title: "", data: [[]] };
        out.push(last);
      }
      last.data[0].push(row);
    }
    return out;
  }, [list.items]);
  // Once the focused entry is loaded: scroll to its day, then open it.
  const opened = useRef("");
  useEffect(() => {
    if (!focus || opened.current === focus.id) return;
    const sectionIndex = sections.findIndex((section) => section.data[0].some((row: any) => row.id === focus.id));
    if (sectionIndex < 0) return;
    opened.current = focus.id;
    const item = sections[sectionIndex].data[0].find((row: any) => row.id === focus.id);
    const timer = setTimeout(() => {
      try {
        listRef.current?.scrollToLocation({ sectionIndex, itemIndex: 0, viewOffset: 12, animated: false });
      } catch {}
      setTimeout(() => navigation.navigate("Transaction", { id: focus.id, item }), 350);
    }, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, sections]);
  const lookups = useMemo(
    () => ({ accounts: financialAccounts.data || [], categories: (categories.data as any[]) || [] }),
    [financialAccounts.data, categories.data],
  );
  const chips = txFilterChips(filters, lookups);
  const count = allFiltered ? list.total - excluded.length : selected.length;
  const isSelected = (id: string) => (allFiltered ? !excluded.includes(id) : selected.includes(id));
  const toggle = (id: string) => {
    if (allFiltered)
      setExcluded((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));
    else setSelected((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));
  };
  const endSelection = () => {
    setSelecting(false);
    setSelected([]);
    setAllFiltered(false);
    setExcluded([]);
  };
  const runBulk = async (updates: any) => {
    if (allFiltered) await call("bulkUpdateTransactionsByFilter", q, excluded, updates);
    else await call("bulkUpdateTransactionsByIds", selected, updates);
    toast(`Updated ${plural(count, "transaction")}`);
    endSelection();
    await list.reload();
  };
  const exportCsv = (scope: "selection" | "filtered") =>
    void call<string>(
      "exportTransactionsCsv",
      scope === "selection"
        ? allFiltered
          ? { filters: q, excludeIds: excluded }
          : { ids: selected }
        : { filters: q },
    )
      .then((csv) => shareCsv("fortuna-transactions.csv", csv))
      .catch(notice);
  const active = txFilterCount(filters);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SectionList
        ref={listRef}
        sections={sections}
        onScrollToIndexFailed={(info: any) => {
          // Rows further down aren't measured yet: go near, then try again.
          listRef.current?.getScrollResponder?.()?.scrollTo?.({ y: info.averageItemLength * info.index, animated: false });
          setTimeout(() => {
            try {
              listRef.current?.scrollToLocation({ sectionIndex: info.index, itemIndex: 0, viewOffset: 12, animated: false });
            } catch {}
          }, 120);
        }}
        keyExtractor={(rows) => rows[0]?.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={[styles.content, { gap: 0 }]}
        onEndReached={list.loadMore}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl refreshing={list.loading && list.loaded} onRefresh={list.reload} />
        }
        ListHeaderComponent={
          <View style={[styles.stack, { marginBottom: 6 }]}>
            <Heading
              title={list.loaded ? plural(list.total, "transaction") : PAGES.transactions}
              right={
                <View style={[styles.row, { gap: 8 }]}>
                  <IconButton
                    icon={selecting ? "close" : "checkmark-circle-outline"}
                    label={selecting ? "Done selecting" : "Select"}
                    onPress={() => (selecting ? endSelection() : setSelecting(true))}
                  />
                  <ActionMenu
                    actions={[
                      { label: EXPORT.filteredCsv, icon: "share-outline", onPress: () => exportCsv("filtered") },
                      { label: "Analytics", icon: "stats-chart-outline", onPress: () => navigation.navigate("Analytics") },
                      { label: "Import a statement", icon: "cloud-upload-outline", onPress: () => navigation.navigate("Import") },
                    ]}
                  />
                </View>
              }
            />
            <View style={[styles.row, { gap: 8 }]}>
              <View style={{ flex: 1 }}>
                <SearchBar
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Merchant, label or amount"
                  label="Search transactions"
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={active ? `Filters, ${active} on` : "Filters"}
                onPress={() => setShowFilters(true)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  alignSelf: "stretch",
                  paddingHorizontal: 12,
                  borderRadius: RADIUS.control,
                  backgroundColor: active ? colors.tint : pressed ? colors.sunken : colors.card,
                  borderWidth: 1,
                  borderColor: active ? colors.purple : colors.line,
                })}
              >
                <Ionicons name="options-outline" size={17} color={active ? colors.purple : colors.text} />
                <Txt bold size={13} style={{ color: active ? colors.purple : colors.text }}>
                  Filters
                </Txt>
                {active ? (
                  <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: colors.purple, alignItems: "center", justifyContent: "center" }}>
                    <Txt bold size={11} style={{ color: "#FFFFFF" }}>
                      {active}
                    </Txt>
                  </View>
                ) : null}
              </Pressable>
            </View>
            {chips.length > 0 && (
              // One row: the chips scroll sideways, "Clear all" stays at its end.
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={{ flex: 1 }}
                  contentContainerStyle={{ gap: 6, alignItems: "center", paddingRight: 4 }}
                >
                  {chips.map((chip) => (
                    <FilterChip key={chip.key} chip={chip} onRemove={() => changeFilters(chip.without)} />
                  ))}
                </ScrollView>
                <View style={{ width: 1, height: 20, backgroundColor: colors.line }} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear all filters"
                  onPress={() => changeFilters({ ...EMPTY_TX_FILTERS, q: filters.q })}
                  style={({ pressed }) => ({ minHeight: 34, justifyContent: "center", paddingLeft: 8, paddingRight: 2, opacity: pressed ? 0.6 : 1 })}
                >
                  <Txt bold size={13} tone="purple">
                    Clear all
                  </Txt>
                </Pressable>
              </View>
            )}
            {!!entryNote && (
              <Txt muted size={13} style={{ paddingHorizontal: 2 }}>
                {entryNote}
              </Txt>
            )}
            {(summary && list.loaded) || (filters.review === "reviewed" && waiting > 0) ? (
              <View style={{ gap: 6, paddingHorizontal: 2 }}>
                {summary && list.loaded ? (
                  <Txt size={13} muted>
                    {/* The count is the heading; the money in and out of every page follows. */}
                    {summaryParts(summary)
                      .slice(1)
                      .map((part, index) => {
                        const space = part.indexOf(" ");
                        return (
                          <React.Fragment key={part}>
                            {index ? "  ·  " : ""}
                            <Txt size={13} figure>
                              {part.slice(0, space)}
                            </Txt>
                            {part.slice(space)}
                          </React.Fragment>
                        );
                      })}
                  </Txt>
                ) : null}
                {filters.review === "reviewed" && waiting > 0 && (
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`${waiting} ${REVIEW.waiting}. Review`}
                    onPress={() => navigation.navigate("Review")}
                    style={[styles.row, { gap: 8, alignItems: "center" }]}
                  >
                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.amber }} />
                    <Txt size={13} muted>
                      <Txt size={13} bold>
                        {waiting}
                      </Txt>{" "}
                      {REVIEW.waiting}
                    </Txt>
                    <Txt size={13} muted>
                      ·
                    </Txt>
                    <Txt size={13} bold tone="purple">
                      Review
                    </Txt>
                    <Ionicons name="arrow-forward" size={13} color={colors.purple} style={{ marginLeft: -4 }} />
                  </Pressable>
                )}
              </View>
            ) : null}
            {selecting && (
              <Banner
                tone="purple"
                icon="checkmark-done-outline"
                title={`${count} selected`}
                message={allFiltered ? "Every transaction matching these filters, minus the ones you untick." : "Tap rows to select them, or select everything that matches."}
                action={allFiltered ? "Select none" : `Select all ${list.total} matching`}
                onAction={() => {
                  if (allFiltered) {
                    setAllFiltered(false);
                    setExcluded([]);
                    setSelected([]);
                  } else {
                    setAllFiltered(true);
                    setExcluded([]);
                  }
                }}
              />
            )}
            <State {...list} data={list.loaded ? true : null} />
          </View>
        }
        renderItem={({ item: rows }) => (
          <CalendarDay dayKey={String(rows[0]?.date || "").slice(0, 10)} rows={rows}>
            {rows.map((item: any) => (
              <CalendarRow
                key={item.id}
                item={{
                  ...item,
                  accountLabel: item.account?.name || names[item.accountIdentifier],
                  accountColor: item.account?.color || accountColors[item.accountIdentifier],
                }}
                selectable={selecting}
                selected={selecting && isSelected(item.id)}
                highlight={focus?.id === item.id}
                onLongPress={() => {
                  if (!selecting) {
                    setSelecting(true);
                    setSelected([item.id]);
                  }
                }}
                onPress={() =>
                  selecting ? toggle(item.id) : navigation.navigate("Transaction", { id: item.id, item })
                }
              />
            ))}
          </CalendarDay>
        )}
        ListEmptyComponent={
          list.loaded && !list.loading && !list.error ? (
            <Card>
              <Empty
                icon="search-outline"
                title="No transactions"
                message={filters.q || active ? "Nothing matches these filters." : "Import a statement to get started."}
              />
            </Card>
          ) : null
        }
        ListFooterComponent={
          list.loadingMore ? (
            <ActivityIndicator style={{ padding: 20 }} color={BRAND} />
          ) : list.items.length && list.items.length >= list.total ? (
            <Txt muted size={12} style={{ textAlign: "center", padding: 16 }}>
              That’s everything.
            </Txt>
          ) : null
        }
      />
      {selecting && (
        <Footer inTab>
          <View style={[styles.row, { gap: 8 }]}>
            <Button compact secondary icon="pricetag-outline" title="Category" style={{ flex: 1 }} disabled={!count} onPress={() => setBulk("category")} />
            <Button compact secondary icon="calendar-outline" title="Date" style={{ flex: 1 }} disabled={!count} onPress={() => setBulk("date")} />
            <Button compact secondary icon="share-outline" title="Export" style={{ flex: 1 }} disabled={!count} onPress={() => exportCsv("selection")} />
            <ActionMenu
              title="Reimbursable"
              icon="cash-outline"
              label="Reimbursable"
              actions={[
                {
                  label: "Mark reimbursable",
                  icon: "cash-outline",
                  disabled: !count || allFiltered,
                  hint: allFiltered ? "Tick the rows to mark; select all doesn't apply" : undefined,
                  onPress: () => setReimbursing(true),
                },
                {
                  label: "Unmark reimbursable",
                  icon: "close-circle-outline",
                  disabled: !count || allFiltered,
                  onPress: () =>
                    void call("clearTransactionsReimbursable", selected)
                      .then(async () => {
                        toast(`Unmarked ${plural(count, "transaction")}`);
                        endSelection();
                        await list.reload();
                      })
                      .catch(notice),
                },
              ]}
            />
            <IconButton
              icon="trash-outline"
              label="Delete selected"
              tone="red"
              disabled={!count}
              onPress={() =>
                confirm("Delete transactions?", `Permanently delete ${plural(count, "transaction")}.`, async () => {
                  if (allFiltered) await call("bulkDeleteTransactionsByFilter", q, excluded);
                  else await call("bulkDeleteTransactionsByIds", selected);
                  toast(`Deleted ${plural(count, "transaction")}`);
                  endSelection();
                  await list.reload();
                }, "Delete")
              }
            />
          </View>
        </Footer>
      )}
      <ReimbursableSheet
        visible={reimbursing}
        ids={selected}
        onClose={() => setReimbursing(false)}
        onSaved={async () => {
          endSelection();
          await list.reload();
        }}
      />
      <FilterSheet
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        filters={filters}
        onApply={(next) => changeFilters(next)}
        categories={categories.data as any[] | null}
        accounts={financialAccounts.data}
      />
      <BulkSheet
        visible={!!bulk}
        kind={bulk}
        count={count}
        categories={categories.data}
        onClose={() => setBulk("")}
        onApply={(updates: any) =>
          confirm("Update transactions?", `Apply this change to ${plural(count, "transaction")}.`, () => runBulk(updates))
        }
      />
    </View>
  );
}
type LinkKind = "none" | "internal" | "reimbursement";
export function TransactionScreen({ navigation, route }: any) {
  const id = route.params.id || route.params.item?.id;
  const { call } = useApi();
  const { colors } = useTheme();
  const tx = useResource("getTransaction", id);
  const links = useResource("getLinkedTransactions", id);
  const categories = useResource("getCategories", { scope: "main" });
  const accounts = useResource("getAccountNumbers");
  const [editing, setEditing] = useState(false);
  const [logoSheet, setLogoSheet] = useState(false);
  const t = tx.data || route.params.item;
  if (!t)
    return (
      <Screen>
        <State {...tx} />
      </Screen>
    );
  const amountIn = Number(t.amountIn || 0);
  const amountOut = Number(t.amountOut || 0);
  const income = amountIn > 0;
  const kind: LinkKind =
    t.linkage?.type === "internal" ? "internal" : t.linkage?.type === "reimbursement" ? "reimbursement" : "none";
  const reimburses = links.data?.reimburses || [];
  const reimbursedBy = links.data?.reimbursedBy || [];
  const reimbursedTotal = reimbursedBy.reduce((s: number, r: any) => s + Number(r.reimbursementAmount || 0), 0);
  const linkedTotal = reimburses.reduce((s: number, r: any) => s + Number(r.reimbursementAmount || 0), 0);
  const reload = async () => {
    await Promise.all([tx.reload(), links.reload()]);
  };
  const setKind = (next: LinkKind) => {
    if (next === kind) return;
    const linkage =
      next === "internal"
        ? { type: "internal", autoDetected: false }
        : next === "reimbursement"
          ? { type: "reimbursement" }
          : null;
    const apply = async () => {
      await call("updateTransaction", t.id, { linkage });
      toast(next === "none" ? "Link removed" : `Marked as ${next}`);
      await reload();
    };
    if (kind === "reimbursement" && (reimburses.length || linkedTotal))
      confirm("Change link type?", "This removes the expenses this reimbursement is linked to.", apply);
    else void apply().catch(notice);
  };
  const openPicker = (mode: "expenses" | "reimbursements") =>
    navigation.navigate("LinkPicker", {
      subject: { transactionId: t.id },
      mode,
      title: t.label || t.description,
    });
  const category = t.category;
  const account = (accounts.data || []).find((a: any) => a.accountIdentifier === t.accountIdentifier);
  const accountText = t.account?.name
    ? [t.account.name, t.card && cardDisplay(t.card)].filter(Boolean).join(" · ")
    : account
      ? accountDisplay(account)
      : t.accountIdentifier || "No account";
  const setImage = async (base64: string | null) => {
    await call("setTransactionImage", t.id, base64);
    toast(base64 ? "Image saved" : "Image removed");
    await tx.reload();
  };
  const chooseImage = () =>
    void pickImage()
      .then((base64) => (base64 ? setImage(base64) : undefined))
      .catch(notice);
  // The merchant's logo, for all of its entries with an automatic logo.
  const setMerchantLogo = async (domain: string | null) => {
    const result = await call("setMerchantLogo", t.id, domain);
    toast(domain ? `Logo used for ${result.transactions} ${result.transactions === 1 ? "entry" : "entries"}` : "No logo for this merchant");
    setLogoSheet(false);
    await tx.reload();
  };
  const autoLogo = t.imageSource === "auto" && !!t.imageId;
  const meta = (t.metadata || {}) as Record<string, any>;
  const assistantEntry = t.entrySource === "assistant";
  const toReview = t.reviewStatus === "to_review";
  const splitOrigin = splitOriginOf(t);
  const undoSplit = (parentId: string) =>
    confirm(SPLIT.undo, SPLIT.undoConfirm, async () => {
      const result = await call("unsplitTransaction", parentId);
      toast(SPLIT.undone);
      if (result?.warnings?.length) Alert.alert(SPLIT.undo, result.warnings.join("\n"));
      navigation.goBack();
    }, SPLIT.undo);
  const reasons = toReview ? reviewAttention(t.reviewReasons) : [];
  const original = originalAmountText(t);
  const summary = classificationSummary({
    classification: meta.classification,
    decision: meta.classification?.assistant,
    transactionType: assistantEntry ? meta.transactionType : null,
    merchant: assistantEntry ? meta.merchant : null,
    metadata: meta,
    category: t.category?.name ?? null,
  });
  const sgdNote = sgdAmountNote({ ...t, sgdEstimate: meta.sgdEstimate });
  const markReviewed = async () => {
    await call("setTransactionsReviewStatus", [t.id], "reviewed");
    toast(REVIEW.markedReviewed);
    await reload();
  };
  return (
    <Screen refreshControl={<RefreshControl refreshing={tx.loading && !!tx.data} onRefresh={reload} />}>
      <Card style={{ gap: 8, borderLeftWidth: 4, borderLeftColor: t.account?.color || account?.color || colors.line }}>
        <View style={[styles.between, { alignItems: "flex-start" }]}>
          <TransactionThumb item={t} size={40} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt bold size={18}>
              {t.label || t.description}
            </Txt>
            {!!t.label && (
              <Txt muted size={13}>
                {t.description}
              </Txt>
            )}
          </View>
          <View style={{ alignItems: "flex-end", gap: 2 }}>
            <Txt figure size={22} style={{ color: kind === "internal" ? colors.muted : income ? colors.green : colors.red }}>
              {isAmountMissing(t) ? "SGD ?" : `${income ? "+" : "-"}${moneyCode(income ? amountIn : amountOut, t.currency || "SGD")}`}
            </Txt>
            {!!original && (
              <Txt muted size={12}>
                {original}
              </Txt>
            )}
          </View>
        </View>
        <View style={[styles.row, { gap: 6, flexWrap: "wrap" }]}>
          <View style={[styles.row, { gap: 6 }]}>
            <Dot color={category?.color || UNCATEGORIZED_COLOR} size={8} />
            <Txt muted size={13}>
              <Txt bold size={13}>
                {category?.name || "Uncategorized"}
              </Txt>
              {` · ${fmtDate(t.date)}`}
            </Txt>
          </View>
          {!!t.reimbursementResolvedAt && <Pill tone="purple" label="Resolved manually" />}
          {reimbursedBy.length > 0 && <Pill tone="green" label="Reimbursed" />}
          {!!splitOrigin && <Pill tone="amber" label={SPLIT.title} />}
          {!!statementNote(t) && <StatementPill statement={statementNote(t)!} />}
          {toReview && <Pill tone="amber" label={REVIEW.toReview} />}
          {isEstimated(t) && <Pill tone="amber" label="Estimated" />}
          {isAmountMissing(t) && <Pill tone="amber" label="No SGD amount" />}
        </View>
      </Card>
      <AttentionCard
        items={[
          ...reasons.map((item) => ({ key: item.reason, text: item.text })),
          ...(isAmountUnknown(t)
            ? [
                {
                  key: "sgd",
                  text: sgdNote || undefined,
                  body: (
                    <SgdAmountEditor
                      key={`${t.id}:${t.updatedAt}`}
                      title={isAmountMissing(t) ? "Enter the SGD amount" : "Check the SGD amount"}
                      initial={income ? amountIn || null : amountOut || null}
                      onSave={async (amount, source) => {
                        await call("correctReviewEntries", {
                          ids: [t.id],
                          sgdAmount: amount,
                          sgdAmountSource: source,
                          markReviewed: false,
                        });
                        await reload();
                      }}
                    />
                  ),
                },
              ]
            : []),
          ...(t.statementStatus?.state === "missing"
            ? [{ key: "statement", text: `${STATEMENT.missing}: ${statementStatusDetail(t.statementStatus)}` }]
            : []),
        ]}
      />
      <DetailsSection
        rows={[
          { key: "account", label: "Account", value: accountText },
          ...(t.entrySource
            ? [
                {
                  key: "source",
                  label: "Source",
                  value: `${entrySourceLabel(t.entrySource)} · ${
                    t.reconciled
                      ? `${STATEMENT.reconciled}${t.reconciledAt ? ` ${fmtWhen(t.reconciledAt)}` : ""}`
                      : statementStatusLabel(t.statementStatus)
                  }`,
                },
              ]
            : []),
          ...(t.balance != null ? [{ key: "balance", label: "Balance", value: money(t.balance, t.currency), mono: true }] : []),
          ...(original
            ? [{ key: "foreign", label: "Charged", value: isEstimated(t) ? `${original} · SGD estimated` : original, mono: true }]
            : []),
          ...(typeof meta.time === "string" ? [{ key: "time", label: "Time", value: meta.time }] : []),
          ...(splitOrigin ? [{ key: "split", label: SPLIT.splitFrom, value: splitOriginText(splitOrigin) }] : []),
        ]}
      >
        <View style={[styles.row, { gap: 12, alignItems: "flex-start" }]}>
          <TransactionThumb item={t} size={44} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              <Button title={t.imageId ? "Change image" : "Add image"} compact secondary icon="image-outline" onPress={chooseImage} />
              {!!t.imageId && (
                <Button
                  title="Remove"
                  compact
                  secondary
                  danger
                  icon="trash-outline"
                  onPress={() => confirm("Remove image?", "The category icon shows instead.", () => setImage(null), "Remove")}
                />
              )}
            </View>
            {autoLogo && (
              <Txt muted size={12}>
                Logo found for this merchant.
              </Txt>
            )}
            <View style={[styles.row, { flexWrap: "wrap" }]}>
              <Button
                title={autoLogo ? "Another website" : "Logo from website"}
                compact
                ghost
                icon="globe-outline"
                onPress={() => setLogoSheet(true)}
              />
              {autoLogo && (
                <Button
                  title="No logo"
                  compact
                  ghost
                  icon="close-circle-outline"
                  onPress={() =>
                    confirm("No logo for this merchant?", "Its entries show the category icon instead.", () => setMerchantLogo(null), "No logo")
                  }
                />
              )}
            </View>
          </View>
        </View>
        <Sheet visible={logoSheet} onClose={() => setLogoSheet(false)} title="Merchant logo" subtitle="Used for this merchant's entries with an automatic logo">
          <Form
            fields={[{ key: "domain", label: "Website", placeholder: "grab.com", required: true }]}
            submit="Find logo"
            onSave={(value) => setMerchantLogo(String(value.domain || "").trim())}
          />
        </Sheet>
      </DetailsSection>
      <TypeSection
        kind={kind}
        income={income}
        onChange={(next) => setKind(next as LinkKind)}
        note={t.reimbursementResolvedAt ? "Resolved manually" : null}
      >
        {kind === "reimbursement" && (
          <Card style={{ gap: 10 }}>
            <View style={styles.between}>
              <Txt bold>Pays back</Txt>
              <Txt mono size={13} muted>
                {money(linkedTotal)} of {money(amountIn)}
              </Txt>
            </View>
            {reimburses.length === 0 && <Txt muted size={13}>Not linked to any expense yet.</Txt>}
            {reimburses.map((r: any) => (
              <LinkedRow key={r.id} item={r} onPress={() => navigation.push("Transaction", { id: r.id })} />
            ))}
            <Button title={reimburses.length ? "Edit links" : "Choose expenses"} secondary icon="link-outline" onPress={() => openPicker("expenses")} />
          </Card>
        )}
        {!income && kind === "none" && <ReimbursableSection transaction={t} onChanged={reload} />}
        {!income && kind === "none" && (
          <Card style={{ gap: 10 }}>
            <View style={styles.between}>
              <Txt bold>Reimbursed by</Txt>
              <Txt mono size={13} muted>
                {money(reimbursedTotal)} of {money(amountOut)}
              </Txt>
            </View>
            {reimbursedBy.length === 0 && <Txt muted size={13}>Nothing has paid this back yet.</Txt>}
            {reimbursedBy.map((r: any) => (
              <LinkedRow key={r.id} item={r} onPress={() => navigation.push("Transaction", { id: r.id })} />
            ))}
            <Button title={reimbursedByText(reimbursedBy.length)} secondary icon="link-outline" onPress={() => openPicker("reimbursements")} />
          </Card>
        )}
      </TypeSection>
      <ClassifiedSection summary={summary} />
      {(t.tripEntries?.length > 0 || t.tripFundings?.length > 0) && (
        <Section title="Trips">
          <Group>
            {[...(t.tripEntries || []), ...(t.tripFundings || [])].map((e: any) => (
              <ListItem
                key={e.id}
                icon="airplane-outline"
                title={e.trip?.name || "Trip record"}
                subtitle={e.type ? humanize(e.type) : "Funding"}
                onPress={e.tripId || e.trip?.id ? () => navigation.navigate("Trip", { tripId: e.tripId || e.trip?.id }) : undefined}
              />
            ))}
          </Group>
        </Section>
      )}
      <StatementDataSection
        rows={statementDataRows(
          { ...(t.importBatch?.filename && !meta.sourceFilename ? { sourceFilename: t.importBatch.filename } : {}), ...meta },
          { omit: ["time", "accountIdentifier"], omitValues: [t.accountIdentifier] },
        )}
      />
      <ActionsSection>
        {toReview && <Button title={REVIEW.markReviewed} icon="checkmark-done-outline" onPress={() => void markReviewed().catch(notice)} />}
        <Button title="Edit" secondary icon="create-outline" onPress={() => setEditing(true)} />
        {splitOrigin ? (
          <Button title={SPLIT.undo} secondary icon="arrow-undo-outline" onPress={() => undoSplit(splitOrigin.id)} />
        ) : (
          <Button
            title={SPLIT.action}
            secondary
            icon="cut-outline"
            onPress={() => navigation.navigate("Split", { item: t, target: { kind: "saved", id: t.id } })}
          />
        )}
        <Button
          title="Delete"
          secondary
          danger
          icon="trash-outline"
          onPress={() =>
            confirm("Delete transaction?", "This permanently removes the transaction.", async () => {
              await call("deleteTransaction", t.id);
              toast("Transaction deleted");
              navigation.goBack();
            }, "Delete")
          }
        />
      </ActionsSection>
      <Sheet visible={editing} onClose={() => setEditing(false)} title="Edit transaction">
        <Form
          key={`${t.id}:${t.updatedAt}`}
          initial={{
            description: t.description,
            label: t.label || "",
            date: String(t.date).slice(0, 10),
            amountIn: amountIn || "",
            amountOut: amountOut || "",
            categoryId: t.categoryId || t.category?.id || "",
            accountIdentifier: t.accountIdentifier || "",
            balance: t.balance ?? "",
          }}
          fields={[
            { key: "description", label: "Description", required: true },
            { key: "label", label: "Label", placeholder: "A friendlier name" },
            { key: "date", label: "Date", type: "date", required: true },
            { key: "amountIn", label: t.originalCurrency ? "Money in (SGD)" : "Money in", type: "number" },
            { key: "amountOut", label: t.originalCurrency ? "Money out (SGD)" : "Money out", type: "number" },
            {
              key: "categoryId",
              label: "Category",
              hidden: kind !== "none",
              options: [
                { label: "Uncategorized", value: "" },
                ...(categories.data || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null })),
              ],
            },
            {
              key: "accountIdentifier",
              label: "Account",
              options: [
                { label: "No account", value: "" },
                ...(accounts.data || []).map((a: any) => ({ label: accountDisplay(a), value: a.accountIdentifier, color: a.color })),
              ],
            },
            { key: "balance", label: "Balance after (optional)", type: "number" },
          ]}
          onSave={async (v) => {
            const inV = v.amountIn === "" ? 0 : Number(v.amountIn);
            const outV = v.amountOut === "" ? 0 : Number(v.amountOut);
            if (inV < 0 || outV < 0 || (inV > 0 && outV > 0) || !(inV > 0 || outV > 0))
              throw new Error("Enter one positive money-in or money-out amount");
            if (kind === "reimbursement" && outV > 0)
              throw new Error("A reimbursement must stay money in. Remove the reimbursement first.");
            await call("updateTransaction", t.id, {
              description: v.description,
              label: v.label || null,
              date: v.date,
              amountIn: inV || null,
              amountOut: outV || null,
              ...(kind === "none" ? { categoryId: v.categoryId || null } : {}),
              accountIdentifier: v.accountIdentifier || null,
              balance: v.balance === "" || v.balance == null ? null : Number(v.balance),
            });
            setEditing(false);
            toast("Transaction saved");
            await reload();
          }}
        >
          {!income && kind === "none" && <ReimbursableSection transaction={t} onChanged={reload} />}
          {income && kind === "none" && <Button secondary title={ENTRY_TYPE.markReimbursement} onPress={() => { setEditing(false); setKind("reimbursement"); }} />}
          {kind !== "none" && (
            <Txt muted size={12}>
              The category follows the {kind === "internal" ? "internal transfer" : "reimbursement"} link.
            </Txt>
          )}
        </Form>
      </Sheet>
    </Screen>
  );
}
function LinkedRow({ item, onPress }: any) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label || item.description}
      onPress={onPress}
      style={[styles.between, { paddingVertical: 6 }]}
    >
      <View style={{ flex: 1 }}>
        <Txt numberOfLines={1}>{item.label || item.description}</Txt>
        <Txt muted size={12}>
          {fmtDate(item.date)} · {money(item.amountOut || item.amountIn)}
        </Txt>
      </View>
      <Txt mono size={13} tone="green">
        {money(item.reimbursementAmount)}
      </Txt>
    </Pressable>
  );
}
/**
 * Split an entry into parts (full screen). params.item is the original (a
 * saved transaction or a staged row's payload); params.target says where the
 * parts go: { kind: "saved", id, markReviewed } splits it now, { kind:
 * "staged", draftId, rowId } keeps the parts on the row until it is committed.
 * Repays… opens the link picker in pick mode, which comes back with params.picked.
 */
export function SplitScreen({ navigation, route }: any) {
  const { item, target } = route.params;
  const { call } = useApi();
  const categories = useResource("getCategories", { scope: "main" });
  const existing: SplitPartPayload[] | null = route.params.parts || null;
  const [parts, setParts] = useState<SplitPartDraft[]>(() => (existing ? partsFromPayload(existing) : initialSplitParts(item)));
  const [busy, setBusy] = useState(false);
  const picked = route.params.picked;
  useEffect(() => {
    if (!picked) return;
    setParts((old) => old.map((p) => (p.key === picked.key ? { ...p, repays: picked.items } : p)));
  }, [picked]);
  const update = (key: string, patch: Partial<SplitPartDraft>) =>
    setParts((old) => old.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const left = leftToAssign(item, parts);
  const problem = splitProblem(item, parts);
  const net = (Math.abs(Number(item.amountIn || 0) - Number(item.amountOut || 0)) || 0).toFixed(2);
  const original = `${Number(item.amountIn || 0) > 0 ? "+" : "−"}${money(Number(net))}`;
  const options = (categories.data || [])
    .filter((c: any) => !["Internal", "Reimbursement"].includes(c.name))
    .map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null }));
  const addPart = () =>
    setParts((old) => {
      const rest = leftToAssign(item, old);
      const part = emptyPart(item, rest > 0 ? "in" : rest < 0 ? "out" : undefined);
      return [...old, { ...part, amount: rest ? Math.abs(rest).toFixed(2) : "" }];
    });
  const saveStaged = async (splitParts: SplitPartPayload[] | null) => {
    const { draft } = await call("getAgentDraft", target.draftId);
    const row = draft.rows.find((r: any) => r.id === target.rowId);
    if (!row) throw new Error("That row is no longer in the import");
    await call("updateAgentDraftRow", target.draftId, target.rowId, {
      expectedVersion: row.version,
      reviewStatus: "edited",
      currentPayload: {
        ...row.currentPayload,
        splitParts,
        ...(splitParts ? { linkage: null, reimbursable: false, reimbursableAmount: null, reimbursableNote: null } : {}),
      },
    });
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      navigation.goBack();
    } catch (err) {
      notice(err);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const payload = splitPayload(parts);
      if (target.kind === "staged") {
        await saveStaged(payload);
        toast(SPLIT.stagedNote(payload.length));
        return;
      }
      const result = await call("splitTransaction", target.id, payload, { markReviewed: !!target.markReviewed });
      toast(SPLIT.done(payload.length));
      if (result?.warnings?.length) Alert.alert(SPLIT.title, result.warnings.join("\n"));
    });
  return (
    <Screen
      footer={
        <>
          {!!problem && parts.every((p) => p.amount) && (
            <Txt tone="red" size={13}>
              {problem}
            </Txt>
          )}
          <View style={[styles.row, { gap: 8 }]}>
            {target.kind === "staged" && existing && (
              <Button
                title={SPLIT.removeSplit}
                secondary
                style={{ flex: 1 }}
                disabled={busy}
                onPress={() => void run(async () => { await saveStaged(null); toast("Split removed"); })}
              />
            )}
            <Button
              title={busy ? SPLIT.saving : SPLIT.save}
              icon="cut-outline"
              style={{ flex: 2 }}
              loading={busy}
              disabled={busy || !!problem}
              onPress={() => void save()}
            />
          </View>
        </>
      }
    >
      <Heading title={SPLIT.title} subtitle={item.label || item.description} />
      <Card style={{ gap: 8 }}>
        <Txt muted size={13}>
          {SPLIT.intro}
        </Txt>
        <KeyValue label="Original" mono value={original} />
        <KeyValue
          label={SPLIT.leftToAssign}
          mono
          tone={Math.abs(left) < 0.005 ? "green" : "red"}
          value={Math.abs(left) < 0.005 ? SPLIT.allAssigned : `${left > 0 ? "+" : "−"}${money(Math.abs(left))}`}
        />
      </Card>
      {parts.map((part, i) => {
        const income = part.direction === "in";
        const kinds = entryKindOptions(income);
        return (
          <Card key={part.key} style={{ gap: 10 }}>
            <View style={styles.between}>
              <Txt bold size={16}>
                {SPLIT.part(i)}
              </Txt>
              {parts.length > 2 && (
                <IconButton
                  icon="close"
                  size={32}
                  label={`${SPLIT.removePart} ${i + 1}`}
                  onPress={() => setParts((old) => old.filter((p) => p.key !== part.key))}
                />
              )}
            </View>
            <Input label="Description" value={part.description} onChangeText={(v: string) => update(part.key, { description: v })} />
            <Input label="Label" value={part.label} placeholder="Optional" onChangeText={(v: string) => update(part.key, { label: v })} />
            <Segmented
              values={["out", "in"]}
              labels={{ out: "Money out", in: "Money in" }}
              value={part.direction}
              onChange={(v) =>
                update(part.key, {
                  direction: v as SplitPartDraft["direction"],
                  ...(v === "out" && part.kind === "reimbursement" ? { kind: "none", repays: [] } : {}),
                  ...(v === "in" ? { reimbursable: false, owed: "" } : {}),
                })
              }
            />
            <Input
              label="Amount"
              value={part.amount}
              keyboardType="decimal-pad"
              placeholder="0.00"
              onChangeText={(v: string) => update(part.key, { amount: v })}
            />
            <Segmented
              values={kinds.map((k) => k.value)}
              labels={Object.fromEntries(kinds.map((k) => [k.value, k.label]))}
              value={part.kind}
              onChange={(v) =>
                update(part.key, {
                  kind: v as SplitPartDraft["kind"],
                  ...(v !== "reimbursement" ? { repays: [] } : {}),
                  ...(v !== "none" ? { reimbursable: false, owed: "" } : {}),
                })
              }
            />
            {part.kind === "none" && (
              <Choice
                label="Category"
                value={part.categoryId}
                options={[{ label: "Uncategorized", value: "" }, ...options]}
                onChange={(v) => update(part.key, { categoryId: v })}
              />
            )}
            {part.kind === "reimbursement" && (
              <>
                {part.repays.map((r) => (
                  <View key={r.transactionId} style={styles.between}>
                    <Txt size={13} numberOfLines={1} style={{ flex: 1 }}>
                      {r.label || r.description || "Expense"}
                      {r.date ? ` · ${fmtDate(r.date)}` : ""}
                    </Txt>
                    <Txt mono size={13} tone="green">
                      {money(Number(r.amount))}
                    </Txt>
                  </View>
                ))}
                <Button
                  title={part.repays.length ? SPLIT.repaysCount(part.repays.length) : SPLIT.repays}
                  secondary
                  icon="link-outline"
                  disabled={!(Number(part.amount) > 0)}
                  onPress={() =>
                    navigation.navigate("LinkPicker", {
                      subject: target.kind === "staged" ? { draftRowId: target.rowId } : { transactionId: target.id },
                      mode: "expenses",
                      title: part.label || part.description,
                      pick: { key: part.key, amount: Number(part.amount), selected: part.repays },
                    })
                  }
                />
              </>
            )}
            {part.kind === "none" && part.direction === "out" && (
              <>
                <Checkbox checked={part.reimbursable} label={SPLIT.owedBack} onChange={(v) => update(part.key, { reimbursable: v, owed: v ? part.owed : "" })} />
                {part.reimbursable && (
                  <Input
                    label="Amount owed"
                    value={part.owed}
                    keyboardType="decimal-pad"
                    placeholder="All of it"
                    onChangeText={(v: string) => update(part.key, { owed: v })}
                  />
                )}
              </>
            )}
          </Card>
        );
      })}
      <Button
        title={SPLIT.addPart}
        secondary
        icon="add"
        disabled={parts.length >= 20}
        onPress={addPart}
      />
    </Screen>
  );
}
const EPS = 0.005;
const round2 = (n: number) => Math.round(Number(n || 0) * 100) / 100;
const endOf = (key: string) =>
  key.startsWith("t:") ? { transactionId: key.slice(2) } : { draftRowId: key.slice(2) };
/**
 * Choose what a reimbursement pays back ("expenses"), or what paid an expense
 * back ("reimbursements"). Works for saved transactions and staged rows.
 */
const subjectIdOf = (subject: any): string => subject?.transactionId ?? subject?.draftRowId ?? "";

export function LinkPickerScreen({ navigation, route }: any) {
  const { subject, mode, title, currentDraftId, contextDraftIds } = route.params;
  /** A repayment suggestion to review: its items start ticked, and saving confirms them (asking what the rest is). */
  const initial: Array<{ transactionId: string; amount: number; date: string; description: string; label: string | null; owed?: number; outstanding: number }> =
    route.params.initial || [];
  const confirmMode: { amountIn: number } | undefined = route.params.confirm;
  /** Choosing what a split part repays: nothing is saved, the choice goes back to the Split screen. */
  const pick: { key: string; amount: number; selected: Array<{ transactionId: string; amount: number; description?: string; label?: string | null; date?: string }> } | undefined =
    route.params.pick;
  const repayment = useConfirmRepayment(subjectIdOf(subject), () => navigation.goBack());
  const { call } = useApi();
  const { colors } = useTheme();
  const lookingFor = mode === "expenses" ? "expense" : "reimbursement";
  const subjectIsSaved = "transactionId" in subject;
  const [tab, setTab] = useState(currentDraftId && !subjectIsSaved ? "import" : "saved");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<any>(null);
  const [saved, setSaved] = useState<any[]>([]);
  const [known, setKnown] = useState<Map<string, any>>(
    () =>
      new Map(
        [
          ...initial.map((i): [string, any] => [
            `t:${i.transactionId}`,
            { key: `t:${i.transactionId}`, date: i.date, description: i.description, label: i.label, amount: i.owed ?? i.outstanding, available: i.outstanding },
          ]),
          ...(pick?.selected || []).map((i): [string, any] => [
            `t:${i.transactionId}`,
            { key: `t:${i.transactionId}`, date: i.date, description: i.description, label: i.label ?? null },
          ]),
        ],
      ),
  );
  const [selection, setSelection] = useState<Map<string, number>>(new Map());
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const categories = useResource("getCategories", { scope: "settings" });
  const [narrow, setNarrow] = useState<{ categoryId: string | null; dateFrom: string; dateTo: string; sameAmount: boolean }>(
    { categoryId: null, dateFrom: "", dateTo: "", sameAmount: false },
  );
  const [showFilters, setShowFilters] = useState(false);
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  const load = async (offset: number, q: string) => {
    const id = ++requestId.current;
    const f = narrowRef.current;
    setLoading(true);
    setError("");
    try {
      const result = await call("getReimbursementCandidates", {
        subject,
        lookingFor,
        query: q,
        limit: 30,
        offset,
        contextDraftIds: contextDraftIds?.length ? contextDraftIds : undefined,
        ...(f.categoryId !== null ? { categoryId: f.categoryId } : {}),
        ...(f.dateFrom ? { dateFrom: f.dateFrom } : {}),
        ...(f.dateTo ? { dateTo: f.dateTo } : {}),
        ...(f.sameAmount && data?.subject.amount ? { amountEquals: data.subject.amount } : {}),
      });
      if (id !== requestId.current) return;
      setData(result);
      setSaved((old) => (offset ? [...old, ...result.saved.items] : result.saved.items));
      setKnown((old) => {
        const next = new Map(old);
        [...result.saved.items, ...result.staged].forEach((c: any) => next.set(c.key, c));
        return next;
      });
    } catch (e: any) {
      if (id === requestId.current) setError(e.message);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  };
  useEffect(() => {
    void load(0, "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (search.trim() !== query) {
        setQuery(search.trim());
        void load(0, search.trim());
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);
  useEffect(() => {
    if (data) void load(0, query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow]);
  const readOnly = subjectIsSaved && !pick ? (data?.subject.linked || []).filter((l: any) => l.key.startsWith("r:")) : [];
  useEffect(() => {
    if (!data || initialized) return;
    const start = new Map<string, number>([
      ...(pick ? [] : data.subject.linked)
        .filter((l: any) => !(subjectIsSaved && l.key.startsWith("r:")))
        .map((l: any): [string, number] => [l.key, Number(l.amount)]),
      ...initial.map((i): [string, number] => [`t:${i.transactionId}`, round2(i.amount)]),
      ...(pick?.selected || []).map((i): [string, number] => [`t:${i.transactionId}`, round2(i.amount)]),
    ]);
    setSelection(start);
    setInputs(Object.fromEntries([...start].map(([k, v]) => [k, String(v)])));
    setInitialized(true);
  }, [data, initialized, subjectIsSaved]);
  const subjectAmount = pick ? Number(pick.amount) : Number(data?.subject.amount || 0);
  const allocated = round2([...selection.values()].reduce((s, v) => s + v, 0));
  const remaining = round2(subjectAmount - allocated);
  const capFor = (key: string, current = selection.get(key) || 0) => {
    const c = known.get(key);
    return round2(Math.max(Math.min(c ? Number(c.available) : current, remaining + current), 0));
  };
  const setAmount = (key: string, raw: string) => {
    setInputs((old) => ({ ...old, [key]: raw }));
    const value = Number(raw || 0);
    setSelection((old) => {
      const next = new Map(old);
      next.set(key, Number.isFinite(value) ? Math.max(0, value) : 0);
      return next;
    });
  };
  const toggle = (c: any) => {
    if (selection.has(c.key)) {
      setSelection((old) => {
        const next = new Map(old);
        next.delete(c.key);
        return next;
      });
      return;
    }
    if (c.fullyAllocated) return;
    const amount = round2(Math.max(Math.min(Number(c.available), remaining), 0));
    if (!(amount > 0)) return Alert.alert("Nothing left to link", "The full amount is already allocated.");
    setSelection((old) => new Map(old).set(c.key, amount));
    setInputs((old) => ({ ...old, [c.key]: String(amount) }));
  };
  const staged: any[] = data?.staged || [];
  const inImport = staged.filter((c) => currentDraftId && c.draftId === currentDraftId);
  const elsewhere = staged.filter((c) => !currentDraftId || c.draftId !== currentDraftId);
  const visible = tab === "saved" ? saved : tab === "import" ? inImport : elsewhere;
  const tabs = ["saved", ...(currentDraftId ? ["import"] : []), "staged"];
  // Confirming marks the money in a Reimbursement, so it needn't be one yet.
  const roleProblem = pick
    ? null
    : confirmMode && /not marked as a reimbursement$/.test(data?.subject.roleProblem || "") ? null : data?.subject.roleProblem;
  const overCap = [...selection].some(([k, v]) => {
    const c = known.get(k);
    return c && v > Number(c.available) + EPS;
  });
  return (
    <Screen
      footer={
        <>
          {!!error && <Txt tone="red" size={13}>{error}</Txt>}
          {repayment.sheet}
          <Button
            title={confirmMode || pick ? "Use these links" : "Save links"}
            icon="link-outline"
            loading={busy || repayment.busy}
            disabled={busy || repayment.busy || !data || !!roleProblem || remaining < -EPS || overCap}
            onPress={async () => {
              if (pick) {
                const chosen = [...selection].filter(([, amount]) => amount > 0);
                if (chosen.some(([key]) => !key.startsWith("t:")))
                  return setError("A part can only repay saved expenses; untick the staged ones.");
                return navigation.popTo(
                  "Split",
                  {
                    picked: {
                      key: pick.key,
                      nonce: Date.now(),
                      items: chosen.map(([key, amount]) => {
                        const c = known.get(key);
                        return { transactionId: key.slice(2), amount: round2(amount), description: c?.description, label: c?.label ?? null, date: c?.date };
                      }),
                    },
                  },
                  { merge: true },
                );
              }
              if (confirmMode) {
                const chosen = [...selection].filter(([, amount]) => amount > 0);
                if (chosen.some(([key]) => !key.startsWith("t:")))
                  return setError("Only saved transactions can be linked here; untick the staged ones.");
                if (!chosen.length) return setError("Tick at least one item it pays back.");
                return repayment.choose(
                  chosen.map(([key, amount]) => ({ transactionId: key.slice(2), amount: round2(amount) })),
                  confirmMode.amountIn,
                  true,
                );
              }
              setBusy(true);
              setError("");
              try {
                const result = await call("setReimbursementLinks", {
                  subject,
                  role: mode === "expenses" ? "reimbursement" : "expense",
                  links: [...selection]
                    .filter(([, amount]) => amount > 0)
                    .map(([key, amount]) => ({ other: endOf(key), amount: round2(amount) })),
                  contextDraftIds,
                });
                toast("Links saved");
                if (result.warnings?.length) Alert.alert("Saved with warnings", result.warnings.join("\n"));
                navigation.goBack();
              } catch (e: any) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          />
        </>
      }
    >
      <Heading
        title={mode === "expenses" ? "What does this pay back?" : "What reimbursed this?"}
        subtitle={`${title} · ${money(subjectAmount)}`}
      />
      {!!roleProblem && (
        <Banner tone="amber" icon="warning-outline" message={`${roleProblem}. Save the transaction first, then link it.`} />
      )}
      <Card style={{ gap: 8 }}>
        <KeyValue label={mode === "expenses" ? "Reimbursement" : "Expense"} mono value={money(subjectAmount)} />
        <KeyValue label="Linked" mono value={money(allocated)} />
        <KeyValue
          label={mode === "expenses" ? "Left over" : "Not reimbursed"}
          mono
          tone={remaining < -EPS ? "red" : "purple"}
          value={money(remaining)}
        />
        {(data?.subject.pending || []).map((p: any) => (
          <Txt key={p.filename} size={12} tone="amber">
            {money(p.amount)} pending in {p.filename}
          </Txt>
        ))}
      </Card>
      {(selection.size > 0 || readOnly.length > 0) && (
        <Section title={`Linked (${selection.size})`}>
          {[...selection].map(([key, amount]) => {
            const c = known.get(key);
            const linked = data?.subject.linked.find((l: any) => l.key === key);
            const name = c ? c.label || c.description : linked?.label || linked?.description || "Transaction";
            const cap = capFor(key, amount);
            return (
              <Card key={key} style={{ gap: 10, padding: 14 }}>
                <View style={styles.between}>
                  <View style={{ flex: 1 }}>
                    <Txt bold numberOfLines={1}>
                      {name}
                    </Txt>
                    <Txt muted size={12}>
                      {fmtDate(c?.date || linked?.date)}
                      {c?.filename || linked?.filename ? ` · ${c?.filename || linked?.filename}` : ""}
                      {c ? ` · ${money(c.amount)}` : ""}
                    </Txt>
                  </View>
                  <IconButton
                    icon="close"
                    label={`Remove ${name}`}
                    size={32}
                    onPress={() =>
                      setSelection((old) => {
                        const next = new Map(old);
                        next.delete(key);
                        return next;
                      })
                    }
                  />
                </View>
                <View style={[styles.row, { gap: 8 }]}>
                  <View style={{ flex: 1 }}>
                    <Input
                      value={inputs[key] ?? String(amount)}
                      keyboardType="decimal-pad"
                      accessibilityLabel={`Amount for ${name}`}
                      onChangeText={(v: string) => setAmount(key, v)}
                    />
                  </View>
                  <Button title="Max" compact secondary onPress={() => setAmount(key, String(cap))} />
                </View>
                <Txt muted size={12} tone={c && amount > Number(c.available) + EPS ? "red" : undefined}>
                  Up to {money(cap)}
                </Txt>
              </Card>
            );
          })}
          {readOnly.map((l: any) => (
            <Banner
              key={l.key}
              tone="neutral"
              icon="time-outline"
              title={l.label || l.description}
              message={`${money(l.amount)} pending in ${l.filename || "a staged import"}. Change it in that import.`}
            />
          ))}
        </Section>
      )}
      <Section title="Find transactions">
        <Segmented
          values={tabs}
          labels={{
            saved: `Saved ${data?.saved.total ?? ""}`.trim(),
            import: `This import ${inImport.length}`,
            staged: `${currentDraftId ? "Other staged" : "Staged"} ${elsewhere.length}`,
          }}
          value={tab}
          onChange={setTab}
        />
        <View style={[styles.row, { gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <SearchBar value={search} onChangeText={setSearch} placeholder="Search label or description" />
          </View>
          <IconButton
            icon="options-outline"
            label="Filter candidates"
            tone={narrow.categoryId !== null || narrow.dateFrom || narrow.dateTo ? "purple" : "neutral"}
            onPress={() => setShowFilters(true)}
          />
        </View>
        <Chips
          values={["off", "on"]}
          labels={{ off: "Any amount", on: `Same amount (${money(subjectAmount)})` }}
          value={narrow.sameAmount ? "on" : "off"}
          onChange={(v) => setNarrow((n) => ({ ...n, sameAmount: v === "on" }))}
        />
        {loading && !data && <ActivityIndicator color={BRAND} style={{ padding: 20 }} />}
        {visible.length === 0 && !loading && (
          <Card>
            <Empty
              icon="search-outline"
              title="Nothing to link here"
              message={
                mode === "expenses"
                  ? "No expenses to link here."
                  : "No reimbursements here. Mark the money-in transaction as a reimbursement first."
              }
            />
          </Card>
        )}
        <Group>
          {visible.map((c: any) => {
            const on = selection.has(c.key);
            const blocked = c.fullyAllocated && !on;
            const exact = Math.abs(Number(c.amount) - subjectAmount) < EPS;
            return (
              <Pressable
                key={c.key}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, disabled: blocked || !!roleProblem }}
                accessibilityLabel={c.label || c.description}
                disabled={blocked || !!roleProblem}
                onPress={() => toggle(c)}
                style={{
                  flexDirection: "row",
                  gap: 12,
                  padding: 14,
                  alignItems: "center",
                  opacity: blocked ? 0.5 : 1,
                  backgroundColor: on ? colors.tint : "transparent",
                }}
              >
                <Checkbox checked={on} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt bold numberOfLines={1}>
                    {c.label || c.description}
                  </Txt>
                  {!!c.label && (
                    <Txt muted size={12} numberOfLines={1}>
                      {c.description}
                    </Txt>
                  )}
                  <Txt muted size={12}>
                    {fmtDate(c.date)}
                    {c.filename ? ` · ${c.filename} row ${(c.rowIndex ?? 0) + 1}` : ""}
                  </Txt>
                  {c.pending?.length > 0 && (
                    <Txt size={12} tone="amber">
                      {c.pending.map((p: any) => `${money(p.amount)} pending in ${p.filename}`).join(" · ")}
                    </Txt>
                  )}
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Txt mono size={14}>
                    {money(c.amount)}
                  </Txt>
                  {blocked ? (
                    <Pill label="Fully allocated" />
                  ) : (
                    <Txt muted size={11}>
                      {money(c.available)} free
                    </Txt>
                  )}
                  {exact && <Pill label="Same amount" tone="green" />}
                </View>
              </Pressable>
            );
          })}
        </Group>
        {tab === "saved" && data && saved.length < data.saved.total && (
          <Button title={loading ? "Loading…" : "Show more"} compact ghost disabled={loading} onPress={() => void load(saved.length, query)} />
        )}
      </Section>
      <Sheet
        visible={showFilters}
        onClose={() => setShowFilters(false)}
        title="Filter candidates"
        footer={
          <View style={styles.row}>
            <Button
              title="Reset"
              secondary
              style={{ flex: 1 }}
              onPress={() => {
                setNarrow({ categoryId: null, dateFrom: "", dateTo: "", sameAmount: false });
                setShowFilters(false);
              }}
            />
            <Button title="Done" style={{ flex: 2 }} onPress={() => setShowFilters(false)} />
          </View>
        }
      >
        <Choice
          label="Category"
          value={narrow.categoryId === null ? "__all__" : narrow.categoryId || "__none__"}
          options={[
            { label: "All categories", value: "__all__" },
            { label: "Uncategorized", value: "__none__" },
            ...(categories.data || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color, icon: c.icon ?? null })),
          ]}
          onChange={(v) =>
            setNarrow((n) => ({ ...n, categoryId: v === "__all__" ? null : v === "__none__" ? "" : v }))
          }
        />
        <DateField label="From" value={narrow.dateFrom} onChange={(dateFrom) => setNarrow((n) => ({ ...n, dateFrom }))} />
        <DateField label="To" value={narrow.dateTo} onChange={(dateTo) => setNarrow((n) => ({ ...n, dateTo }))} />
      </Sheet>
    </Screen>
  );
}
