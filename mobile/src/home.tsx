import { EXPORT, TABS, entriesWaiting, waitingForReview } from "../../frontend/shared/glossary";
import { entryTitle } from "../../frontend/shared/reimbursables";
import React, { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useResource } from "./api";
import { usePullToCheck } from "./pullToCheck";
import {
  RADIUS,
  BRAND,
  Button,
  Card,
  Choice,
  CompositionBar,
  IconBubble,
  toneColors,
  DateField,
  Empty,
  fmtDate,
  fmtMonth,
  Group,
  Dot,
  ListItem,
  Tabs,
  money,
  notice,
  Pill,
  plural,
  Screen,
  Section,
  Segmented,
  Sheet,
  Stat,
  StatGrid,
  State,
  styles,
  tap,
  TransactionRow,
  Txt,
  useTheme,
} from "./ui";
import {
  CategoryDonut,
  ColumnChart,
  Donut,
  FlowBars,
  PaceChart,
  CompareBars,
  DivergingBars,
  RankedList,
  SmallTag,
  type DonutSlice,
  type RankedRow,
} from "./charts";
import {
  OTHER_KEY,
  REIMBURSEMENT_LEFTOVER_KEY,
  comparisonWords,
  otherName,
  paceRows,
  splitTop,
  type FlowPoint,
} from "../../frontend/shared/analyticsReport";
import {
  INSIGHTS_LIMIT,
  averageName,
  changeRows,
  insightsTitle,
  paceBars,
  shortMonth,
  versus,
  bigSpendings,
  bigSpendingTags,
} from "../../frontend/shared/monthInsights";
import { CalendarRow } from "./calendarRows";
import { shareCsv } from "./sharing";
import { RemoteImage, TransactionThumb } from "./images";
import { categoryIonicon } from "../../frontend/shared/categoryIcons";
import { deepFill, UNCATEGORIZED_COLOR } from "../../frontend/shared/tint";
import {
  ACCOUNT_KIND_LABEL,
  accountChange,
  accountChangeText,
  accountHasList,
  accountKind,
  type AccountKind,
  type MonthAccount,
} from "../../frontend/shared/accountCards";
import { useWorkflow } from "./workflow";
import { WORKFLOW_OPTIONS } from "../../frontend/shared/workflow";
import { userToday } from "./timezone";
import { cardDisplay } from "../../frontend/shared/accountTypes";
import { statementDay } from "../../frontend/shared/entrySource";
import { txFilterParams, UNCATEGORIZED_FILTER, type TxFilters } from "../../frontend/shared/transactionFilters";

/** "2026-10" → "2026-11" */
const nextMonth = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
};

const signed = (n: number, currency?: string) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${money(Math.abs(n), currency)}`;

/** Income, spending and net flow cards, as on the web analytics page. */
export function Summary({
  summary,
  currency = "SGD",
  title,
  footer,
}: {
  summary: any;
  currency?: string;
  title?: string;
  footer?: React.ReactNode;
}) {
  const net = Number(summary?.net ?? Number(summary?.totalIn || 0) - Number(summary?.totalOut || 0));
  return (
    <View style={{ gap: 8 }}>
      {!!title && (
        <Txt muted bold size={13}>
          {title}
        </Txt>
      )}
      <StatGrid>
        <Stat label="Income" tone="green" value={money(summary?.totalIn, currency)} />
        <Stat label="Spending" tone="red" value={money(summary?.totalOut, currency)} />
        <Stat label="Net flow" tone={net >= 0 ? "green" : "red"} value={money(net, currency)} />
        {summary?.transactionCount != null && (
          <Stat label="Transactions" value={String(summary.transactionCount)} />
        )}
      </StatGrid>
      {footer}
    </View>
  );
}
/** Horizontal month chips; newest first. */
export function MonthStrip({
  months,
  value,
  onChange,
}: {
  months: string[];
  value?: string;
  onChange: (m: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingRight: 8 }}
    >
      {months.map((m) => {
        const on = m === value;
        return (
          <Pressable
            key={m}
            accessibilityRole="button"
            accessibilityLabel={fmtMonth(m)}
            accessibilityState={{ selected: on }}
            onPress={() => {
              tap();
              onChange(m);
            }}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: RADIUS.control,
              backgroundColor: on ? colors.tint : colors.card,
              borderWidth: 1,
              borderColor: on ? colors.purple : colors.line,
              alignItems: "center",
            }}
          >
            <Txt bold size={13} style={{ color: on ? colors.purple : colors.text }}>
              {fmtMonth(m, true)}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
function ImportSummaryCard({ item, onPress }: any) {
  return (
    <Card onPress={onPress} accessibilityLabel={item.filename} style={{ gap: 8 }}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Txt bold numberOfLines={1}>
            {item.filename}
          </Txt>
          <Txt muted size={12}>
            {item.transactionCount} transactions ·{" "}
            {fmtDate(item.startDate, false)} – {fmtDate(item.endDate)}
          </Txt>
        </View>
      </View>
      <View style={[styles.row, { gap: 16 }]}>
        <Txt mono size={13} tone="green">
          +{money(item.totalIn)}
        </Txt>
        <Txt mono size={13} tone="red">
          -{money(item.totalOut)}
        </Txt>
        {item.topCategory && (
          <View style={[styles.row, { gap: 5 }]}>
            <Dot color={item.topCategory.color || BRAND} size={8} />
            <Txt muted size={12}>
              {item.topCategory.name}
            </Txt>
          </View>
        )}
      </View>
    </Card>
  );
}
export { ImportSummaryCard };
const around = <T,>(items: T[], index: number, radius: number) => {
  const size = Math.min(items.length, radius * 2 + 1);
  const start = Math.min(Math.max(index - radius, 0), Math.max(items.length - size, 0));
  return items.slice(start, start + size);
};

/** "↑ $12.68 (+20%)": more spending is red, less is green (`invert` for income). */
const changeText = (value: number, previous: number | null | undefined, currency: string) => {
  if (Math.abs(value) < 0.005) return "No change";
  const percent = previous ? Math.round((value / previous) * 100) : null;
  return `${value > 0 ? "↑" : "↓"} ${money(Math.abs(value), currency)}${
    percent != null && Number.isFinite(percent) ? ` (${value > 0 ? "+" : ""}${percent}%)` : ""
  }`;
};
const changeTone = (value: number, invert = false): "red" | "green" | undefined =>
  Math.abs(value) < 0.005 ? undefined : (value > 0) !== invert ? "red" : "green";

/** "‹ October 2026 ›"; tap the title to pick any month. Months newest first. */
function MonthHeader({
  months,
  value,
  onChange,
  partialMonth,
  titleOf,
  detail,
}: {
  months: string[];
  value?: string | null;
  onChange: (month: string) => void;
  /** The running month, labelled "so far". */
  partialMonth?: string | null;
  /** The title for a month instead of "October 2026"; undefined keeps it. */
  titleOf?: (month: string) => string | undefined;
  /** A muted line under the title ("day 17 of 31"). */
  detail?: string | null;
}) {
  const title = (m?: string | null) => `${fmtMonth(m)}${m && m === partialMonth ? " (so far)" : ""}`;
  const heading = (m?: string | null) => (m && titleOf?.(m)) || title(m);
  const { colors } = useTheme();
  const [picking, setPicking] = useState(false);
  const index = value ? months.indexOf(value) : -1;
  const older = index >= 0 ? months[index + 1] : undefined;
  const newer = index > 0 ? months[index - 1] : undefined;
  const arrow = (icon: any, target: string | undefined, label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={!target}
      onPress={() => {
        if (!target) return;
        tap();
        onChange(target);
      }}
      style={{
        width: 40,
        height: 40,
        borderRadius: RADIUS.control,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.card,
        alignItems: "center",
        justifyContent: "center",
        opacity: target ? 1 : 0.35,
      }}
    >
      <Ionicons name={icon} size={18} color={colors.text} />
    </Pressable>
  );
  return (
    <View style={[styles.row, { gap: 8 }]}>
      {arrow("chevron-back", older, "Previous month")}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Month: ${title(value)}`}
        onPress={() => setPicking(true)}
        style={[styles.row, { flex: 1, justifyContent: "center", gap: 6 }]}
      >
        <View style={{ alignItems: "center", flexShrink: 1 }}>
          <Txt bold size={18} numberOfLines={1} adjustsFontSizeToFit>
            {heading(value)}
          </Txt>
          {!!detail && (
            <Txt muted size={12}>
              {detail}
            </Txt>
          )}
        </View>
        <Ionicons name="chevron-down" size={16} color={colors.muted} />
      </Pressable>
      {arrow("chevron-forward", newer, "Next month")}
      <Sheet visible={picking} onClose={() => setPicking(false)} title="Month">
        <Group>
          {months.map((m) => (
            <ListItem
              key={m}
              title={title(m)}
              value={m === value ? "Showing" : undefined}
              onPress={() => {
                setPicking(false);
                onChange(m);
              }}
            />
          ))}
        </Group>
      </Sheet>
    </View>
  );
}

/** The month's spending up top, with income and net underneath. */
function MonthCard({
  summary,
  currency,
  label,
  lines = [],
  onOpen,
}: {
  summary: any;
  currency: string;
  label: string;
  lines?: Array<{ text: string; tone?: "red" | "green" }>;
  /** Opens the figure's entries: spending, income or the whole month. */
  onOpen?: (type: "expense" | "income" | "") => void;
}) {
  const { colors } = useTheme();
  const net = Number(summary.totalIn || 0) - Number(summary.totalOut || 0);
  const kept = summary.totalIn > 0 ? Math.round((net / summary.totalIn) * 100) : null;
  /** A figure that opens its entries when the card links. */
  const Figure = ({ type, a11y, style, children }: { type: "expense" | "income" | ""; a11y: string; style?: any; children: React.ReactNode }) =>
    onOpen ? (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`${a11y}. Show its transactions`}
        onPress={() => onOpen(type)}
        style={({ pressed }) => [style, { opacity: pressed ? 0.6 : 1 }]}
      >
        {children}
      </Pressable>
    ) : (
      <View style={style}>{children}</View>
    );
  return (
    <Card style={{ gap: 8 }}>
      <Figure type="expense" a11y={`${label}: ${money(summary.totalOut, currency)}`} style={{ gap: 8 }}>
        <View style={styles.between}>
          <Txt caps muted style={{ flexShrink: 1 }}>
            {label}
          </Txt>
          {onOpen ? <Ionicons name="chevron-forward" size={14} color={colors.faint} /> : null}
        </View>
        <Txt figure size={36} tone="red" numberOfLines={1} adjustsFontSizeToFit>
          {money(summary.totalOut, currency)}
        </Txt>
        {lines.map((line) => (
          <Txt key={line.text} size={13} tone={line.tone} muted={!line.tone}>
            {line.text}
          </Txt>
        ))}
      </Figure>
      <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 6 }} />
      <View style={{ flexDirection: "row", gap: 12 }}>
        <Figure type="income" a11y={`Income: ${money(summary.totalIn, currency)}`} style={{ flex: 1, gap: 2 }}>
          <Txt caps muted>
            Income
          </Txt>
          <Txt figure size={18} tone="green" numberOfLines={1} adjustsFontSizeToFit>
            {money(summary.totalIn, currency)}
          </Txt>
        </Figure>
        <Figure type="" a11y={`Net: ${signed(net, currency)}`} style={{ flex: 1, gap: 2 }}>
          <Txt caps muted>
            Net{kept != null ? ` · ${kept}% kept` : ""}
          </Txt>
          <Txt figure size={18} tone={net >= 0 ? "green" : "red"} numberOfLines={1} adjustsFontSizeToFit>
            {signed(net, currency)}
          </Txt>
        </Figure>
      </View>
    </Card>
  );
}

const useAccountColors = () => {
  const accounts = useResource("getAccountNumbers");
  return useMemo(
    () => Object.fromEntries((accounts.data || []).map((a: any) => [a.accountIdentifier, a.color])),
    [accounts.data],
  );
};

/** Pick how you mainly work; shown until a choice is saved. Only emphasis changes. */
function WorkflowPrompt() {
  const workflow = useWorkflow();
  if (!workflow.loaded || workflow.chosen) return null;
  return (
    <Card style={{ gap: 10 }}>
      <Txt bold size={16}>
        How do you use Fortuna?
      </Txt>
      <Txt muted size={13}>
        This sets what the dashboard and tabs show first. You can change it in Settings.
      </Txt>
      {WORKFLOW_OPTIONS.map((option) => (
        <Button
          key={option.value}
          title={option.label}
          secondary={option.value !== workflow.mode}
          compact
          onPress={() => void workflow.choose(option.value).catch(notice)}
        />
      ))}
    </Card>
  );
}

/** "+$X waiting for review" under a figure, when anything is waiting. */
function WaitingLine({ waiting, amount, currency, short, onPress }: any) {
  if (!waiting?.count) return null;
  return (
    <Txt size={12} tone="purple" onPress={onPress}>
      {waitingForReview(money(amount ?? waiting.amountOut ?? 0, currency), short)}
    </Txt>
  );
}

/** One banner for everything waiting for review, at the top of the dashboard. */
function ReviewBanner({ attention, navigation }: any) {
  if (!attention?.toReview) return null;
  const sgd = attention.sgdAmounts ?? { missing: 0, estimated: 0 };
  const accounts = attention.autoCreatedAccounts?.length || 0;
  const details = [
    accounts > 0 && plural(accounts, "new account"),
    sgd.missing > 0 && `${sgd.missing} without an SGD amount`,
    sgd.missing === 0 && sgd.estimated > 0 && `${sgd.estimated} estimated SGD`,
  ].filter(Boolean);
  return (
    <Group>
      <ListItem
        icon="checkmark-done-outline"
        tone="amber"
        title={entriesWaiting(attention.toReview)}
        subtitle={details.length ? details.join(" · ") : undefined}
        chevron
        onPress={() => navigation.navigate("Review")}
      />
    </Group>
  );
}

/** "↑ $136.00 (+7%)" as a small tinted badge: more spending red, less green. */
function ChangeBadge({
  value,
  previous,
  currency,
  invert = false,
}: {
  value: number;
  previous?: number | null;
  currency: string;
  /** More is good (income, net flow): up is green. */
  invert?: boolean;
}) {
  const tone = changeTone(value, invert);
  const { colors } = useTheme();
  const t = tone ? toneColors(colors, tone) : { fg: colors.muted, bg: colors.inset };
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: RADIUS.chip, paddingHorizontal: 6, paddingVertical: 2 }}>
      <Txt bold size={12} style={{ color: t.fg }}>
        {changeText(value, previous, currency)}
      </Txt>
    </View>
  );
}

/** A bar against last month's total, with a tick where last month was by this day. */
function TickBar({ spent, total, tick, color }: { spent: number; total: number; tick: number | null; color: string }) {
  const { colors } = useTheme();
  const scale = Math.max(total, spent, 0.01);
  const pct = (value: number) => `${Math.min((value / scale) * 100, 100)}%` as const;
  return (
    <View style={{ height: 12, justifyContent: "center" }}>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.inset, overflow: "hidden" }}>
        <View style={{ height: 6, borderRadius: 3, width: pct(Math.max(spent, scale * 0.02)), backgroundColor: color }} />
      </View>
      {tick != null && tick > 0 && (
        <View style={{ position: "absolute", left: pct(tick), top: 0, width: 2, height: 12, marginLeft: -1, borderRadius: 1, backgroundColor: colors.text }} />
      )}
    </View>
  );
}

const ACCOUNT_ICON: Record<AccountKind, keyof typeof Ionicons.glyphMap> = {
  card: "card-outline",
  bank: "business-outline",
  wallet: "wallet-outline",
  transit: "bus-outline",
};
const ACCOUNT_CARD_WIDTH = 164;
const ACCOUNT_CARD_GAP = 10;

/**
 * This month's spending per account, as the web's: the normal card with a
 * 3px edge and a round icon in the account's colour, the name and card
 * digits, the figure, what waits for review, the change against the same
 * days of last month and when the statement closes. A sideways scroller of
 * fixed-width cards that snap, the next one peeking in.
 */
function AccountCards({
  accounts,
  currency,
  sameDays,
  onOpen,
}: {
  accounts: MonthAccount[];
  currency: string;
  /** "1–17 Nov": last month's same days. */
  sameDays: string;
  /** Opens an account's transactions this month. */
  onOpen?: (accountId: string) => void;
}) {
  if (!accounts.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={ACCOUNT_CARD_WIDTH + ACCOUNT_CARD_GAP}
      decelerationRate="fast"
      style={{ marginHorizontal: -16 }}
      contentContainerStyle={{ gap: ACCOUNT_CARD_GAP, paddingHorizontal: 16, paddingVertical: 2 }}
    >
      {accounts.map((a) => (
        <AccountCard key={a.key} account={a} currency={currency} sameDays={sameDays} onOpen={onOpen} />
      ))}
    </ScrollView>
  );
}

function AccountCard({
  account: a,
  currency,
  sameDays,
  onOpen,
}: {
  account: MonthAccount;
  currency: string;
  sameDays: string;
  onOpen?: (accountId: string) => void;
}) {
  const { colors } = useTheme();
  const kind = accountKind(a.name, a.type);
  const waiting = a.waiting?.amountOut ?? 0;
  const change = accountChange(a.spent, a.previousSameDay);
  const changeTone = change && (change.kind === "up" || change.kind === "down") ? (change.good ? colors.green : colors.red) : colors.muted;
  const closes = a.statementCloses ? `Closes ~${fmtDate(a.statementCloses, false)}` : "No statement yet";
  const linked = !!onOpen && accountHasList(a);
  const label = [
    `${a.name}: ${money(a.spent, currency)} this month`,
    waiting > 0 && waitingForReview(money(waiting, currency)),
    change && `${accountChangeText(change)}${change.kind === "new" ? "" : ` vs ${sameDays}`}`,
    closes,
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <Pressable
      accessibilityRole={linked ? "link" : undefined}
      accessibilityLabel={linked ? `${label}. Show its transactions` : label}
      disabled={!linked}
      onPress={() => onOpen?.(a.key)}
      style={({ pressed, hovered, focused }: any) => ({
        width: ACCOUNT_CARD_WIDTH,
        padding: 12,
        paddingLeft: 14,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: hovered && linked ? a.color : colors.line,
        backgroundColor: pressed ? colors.sunken : colors.card,
        overflow: "hidden",
        outlineStyle: focused ? "solid" : undefined,
        outlineWidth: focused ? 2 : undefined,
        outlineColor: BRAND,
        outlineOffset: 2,
      })}
    >
      <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, backgroundColor: a.color }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: deepFill(a.color), alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={ACCOUNT_ICON[kind]} size={14} color="#FFFFFF" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt bold size={12} numberOfLines={1} style={{ color: colors.muted, lineHeight: 15 }}>
            {a.name}
          </Txt>
          <Txt size={12} numberOfLines={1} style={{ color: colors.faint, lineHeight: 15, letterSpacing: a.last4 ? 0.5 : 0 }}>
            {a.last4 ? `·· ${a.last4}` : ACCOUNT_KIND_LABEL[kind]}
          </Txt>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12 }}>
        <Txt figure size={20} numberOfLines={1} style={{ flexShrink: 1 }}>
          {money(a.spent, currency)}
        </Txt>
        {linked ? <Ionicons name="chevron-forward" size={14} color={colors.faint} /> : null}
      </View>
      <Txt size={12} tone="purple" numberOfLines={1} style={{ height: 16, lineHeight: 16, marginTop: 4 }}>
        {waiting > 0 ? waitingForReview(money(waiting, currency), true) : ""}
      </Txt>
      <Txt size={12} muted numberOfLines={1} style={{ height: 16, lineHeight: 16, marginTop: 8 }}>
        {change ? (
          <Txt size={12} bold={change.kind === "up" || change.kind === "down"} style={{ color: changeTone }}>
            {accountChangeText(change)}
          </Txt>
        ) : null}
        {change && change.kind !== "new" ? ` vs ${sameDays}` : ""}
      </Txt>
      <Txt size={12} muted numberOfLines={1} style={{ marginTop: 8 }}>
        {closes}
      </Txt>
    </Pressable>
  );
}

/**
 * A latest entry: the category tile (or merchant logo), label, category and
 * date, the amount. The left stripe is the account's colour, so the row names
 * the card, not the account; entries with no account colour keep the name.
 */
function LatestRow({ item, currency, onPress }: any) {
  const { colors } = useTheme();
  const amountIn = Number(item.originalAmountIn ?? item.amountIn) || 0;
  const amountOut = Number(item.originalAmountOut ?? item.amountOut) || 0;
  const stripe = item.account?.color;
  const extra = item.card ? cardDisplay(item.card) : stripe ? null : item.account?.name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entryTitle(item)}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 12,
        paddingLeft: 13,
        paddingRight: 14,
        borderLeftWidth: 3,
        borderLeftColor: stripe || "transparent",
        backgroundColor: pressed ? colors.sunken : "transparent",
      })}
    >
      <TransactionThumb item={item} size={36} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt bold numberOfLines={1}>
          {entryTitle(item)}
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
          <Dot color={item.category?.color || UNCATEGORIZED_COLOR} size={8} />
          <Txt size={12} muted numberOfLines={1} style={{ flexShrink: 1 }}>
            {item.category?.name || "Uncategorized"}
            {[fmtDate(item.date, false), extra].filter(Boolean).map((part) => ` · ${part}`).join("")}
          </Txt>
        </View>
      </View>
      <Txt mono size={14} tone={amountIn > 0 ? "green" : undefined}>
        {amountIn > 0 ? `+${money(amountIn, currency)}` : `-${money(amountOut, currency)}`}
      </Txt>
    </Pressable>
  );
}

/**
 * Today, this week and the month so far, from reviewed entries only; what's
 * still to review is shown next to each figure.
 */
function DailyView({ data, currency, navigation }: any) {
  const { colors } = useTheme();
  const m = data.monthToDate;
  const attention = data.attention;
  const previous = m.previous;
  const waiting = m.waiting;
  const openReview = () => navigation.navigate("Review");
  // The Transactions tab, filtered: the same params as the web's URL ("at" makes each tap a fresh visit).
  const openTransactions = (filters: Partial<TxFilters>, place: { entry?: string } = {}) =>
    navigation.navigate("Transactions", { ...txFilterParams(filters, place), at: String(Date.now()) });
  const categoryFilter = (key: string) => (key === "uncategorized" ? UNCATEGORIZED_FILTER : key);
  const sameDayLabel = `vs ${fmtDate(previous.sameDay, false)}`;
  const categories = (m.categories || []) as any[];
  const unreconciled = attention.unreconciledPastMonths;
  const notOnStatement = attention.notOnStatement ?? { count: 0, groups: [] };
  const overdue = attention.overdueStatements ?? [];
  const monthStart = `${m.month}-01`;
  const dayBefore = (() => {
    const d = new Date(`${monthStart}T12:00:00`);
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  })();
  // Statement items only; everything to review is in the banner.
  const items = [
    notOnStatement.count > 0 && (
      <ListItem
        key="not-on-statement"
        icon="document-text-outline"
        tone="amber"
        title="Missing from their statement"
        subtitle={notOnStatement.groups
          .slice(0, 3)
          .map((group: any) => `${group.accountName}, closing ${statementDay(group.statementClosing)} (${group.count})`)
          .join(", ")}
        value={String(notOnStatement.count)}
        chevron
        onPress={() => openTransactions({ statement: "unreconciled" })}
      />
    ),
    ...overdue.map((item: any) => (
      <ListItem
        key={`overdue-${item.accountId}`}
        icon="time-outline"
        tone="amber"
        title={item.label}
        subtitle={`${item.waiting} ${item.waiting === 1 ? "entry" : "entries"} waiting for it`}
        chevron
        onPress={() => navigation.navigate("Import")}
      />
    )),
    unreconciled.count > 0 && (
      <ListItem
        key="unreconciled"
        icon="document-text-outline"
        tone="amber"
        title="Not matched by a statement"
        subtitle={unreconciled.months
          .slice(0, 4)
          .map((x: any) => `${fmtMonth(x.month, true)} (${x.count})`)
          .join(", ")}
        value={String(unreconciled.count)}
        chevron
        onPress={() =>
          openTransactions({ statement: "unreconciled", to: dayBefore })
        }
      />
    ),
    attention.stagedImports > 0 && (
      <ListItem
        key="staged"
        icon="layers-outline"
        title="Imports waiting to commit"
        value={String(attention.stagedImports)}
        chevron
        onPress={() => navigation.navigate("Import")}
      />
    ),
  ].filter(Boolean);
  return (
    <>
      <Card style={{ gap: 10 }}>
        <Txt caps muted>
          {fmtMonth(m.month)} so far · day {m.dayOfMonth} of {m.daysInMonth}
        </Txt>
        <Txt figure size={36} numberOfLines={1} adjustsFontSizeToFit>
          {money(m.spent, currency)}
        </Txt>
        {previous.hasData ? (
          <View style={[styles.row, { gap: 6, flexWrap: "wrap" }]}>
            <ChangeBadge value={m.change} previous={previous.spentSameDay} currency={currency} />
            <Txt muted size={12}>
              {sameDayLabel} ({money(previous.spentSameDay, currency)})
            </Txt>
          </View>
        ) : (
          <Txt muted size={13}>
            Nothing last month to compare
          </Txt>
        )}
        <WaitingLine waiting={waiting} currency={currency} onPress={openReview} />
        <CompositionBar
          data={categories.map((c) => ({ key: c.key, label: c.name, value: c.spent, color: c.color }))}
          onPressItem={(key) => {
            if (!key.startsWith("__")) openTransactions({ categories: [categoryFilter(key)], month: m.month });
          }}
        />
      </Card>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Stat
          label="Today"
          size={18}
          style={{ minWidth: 0, padding: 12 }}
          value={money(m.todaySpent, currency)}
          empty={m.todaySpent ? null : "Nothing yet today"}
          detail={`${fmtDate(m.today, false)}${waiting?.today?.count ? `\n+${money(waiting.today.amountOut, currency)} waiting` : ""}`}
        />
        <Stat
          label="This week"
          size={18}
          style={{ minWidth: 0, padding: 12 }}
          value={money(m.weekSpent, currency)}
          empty={m.weekSpent ? null : "Nothing yet this week"}
          detail={`Since ${fmtDate(m.weekStart, false)}${waiting?.week?.count ? `\n+${money(waiting.week.amountOut, currency)} waiting` : ""}`}
        />
        <Stat
          label="Income"
          tone="green"
          size={18}
          style={{ minWidth: 0, padding: 12 }}
          value={money(m.income, currency)}
          empty={m.income ? null : "No income yet"}
          detail="So far"
        />
      </View>
      <AccountCards
        accounts={m.accounts || []}
        currency={currency}
        sameDays={`1–${fmtDate(previous.sameDay, false)}`}
        onOpen={(account) => openTransactions({ account, month: m.month })}
      />
      {categories.length > 0 && (
        <Section
          title="Categories so far"
          hint={previous.hasData ? `Bars show this month against all of ${fmtMonth(previous.month, true).split(" ")[0]}.` : undefined}
          action="Details"
          onAction={() => navigation.navigate("Analytics")}
        >
          <Card style={{ gap: 14 }}>
            {categories.slice(0, 8).map((c) => (
              <Pressable
                key={c.key}
                accessibilityRole="button"
                accessibilityLabel={`${c.name}: ${money(c.spent, currency)}. Show its transactions`}
                onPress={() => openTransactions({ categories: [categoryFilter(c.key)], month: m.month })}
                style={({ pressed }) => [styles.row, { gap: 12, alignItems: "flex-start", opacity: pressed ? 0.7 : 1 }]}
              >
                <IconBubble solid icon={categoryIonicon(c)} color={c.color} size={34} />
                <View style={{ gap: 6, flex: 1 }}>
                  <View style={styles.between}>
                    <Txt numberOfLines={1} style={{ flex: 1 }}>
                      {c.name}
                    </Txt>
                    <Txt mono size={14}>
                      {money(c.spent, currency)}
                      {c.previousTotal ? ` / ${money(c.previousTotal, currency)}` : ""}
                    </Txt>
                  </View>
                  {c.previousTotal > 0 && (
                    <TickBar
                      spent={c.spent}
                      total={c.previousTotal}
                      tick={previous.hasData ? c.previousSameDay : null}
                      color={c.spent > c.previousTotal ? colors.red : c.color}
                    />
                  )}
                  <Txt muted size={12}>
                    {previous.hasData
                      ? c.previousSameDay
                        ? `${changeText(c.spent - c.previousSameDay, c.previousSameDay, currency)} ${sameDayLabel}`
                        : `Nothing by ${fmtDate(previous.sameDay, false)}`
                      : plural(c.transactionCount, "transaction")}
                  </Txt>
                </View>
              </Pressable>
            ))}
            {categories.length > 8 && (
              <Txt muted size={12} onPress={() => navigation.navigate("Analytics")}>
                {categories.length - 8} more in Analytics
              </Txt>
            )}
          </Card>
        </Section>
      )}
      <Section title="Latest" action="See all" onAction={() => navigation.navigate("Transactions")}>
        <Group>
          {data.recent.length === 0 && <Empty title="No reviewed entries yet" />}
          {data.recent.slice(0, 8).map((item: any) => (
            <LatestRow
              key={item.id}
              item={item}
              currency={currency}
              onPress={() => openTransactions({}, { entry: item.id })}
            />
          ))}
        </Group>
      </Section>
      {items.length > 0 && (
        <Section title="Statements">
          <Group>{items}</Group>
        </Section>
      )}
    </>
  );
}

/** Reimbursements has its own screen; the dashboard shows what's owed and opens it. */
function ReimbursementsRow({ navigation, currency }: any) {
  const data = useResource("getOutstandingReimbursements");
  const totals = data.data?.totals;
  return (
    <Group>
      <ListItem
        icon="cash-outline"
        title="Reimbursements"
        subtitle={
          totals
            ? totals.owed > 0
              ? `${money(totals.owed, currency)} owed to you`
              : "Nothing owed to you"
            : undefined
        }
        chevron
        onPress={() => navigation.navigate("Reimbursements")}
      />
    </Group>
  );
}

const HOME_TABS = {
  daily: ["month", "statement"],
  statements: ["statement", "month"],
} as const;

export function HomeScreen({ navigation }: any) {
  const workflow = useWorkflow();
  const [month, setMonth] = useState<string | undefined>();
  const [chosenTab, setTab] = useState<string | null>(null);
  // Daily trackers open on the month so far, statement uploaders on the last full month.
  const tab = chosenTab ?? HOME_TABS[workflow.mode][0];
  const todayKey = userToday();
  const overview = useResource("getDashboardOverview", month, todayKey);
  const daily = useResource("getDailyOverview", todayKey);
  const review = useResource("getStatementCoverage");
  const user = useResource("getCurrentUser");
  const accountColors = useAccountColors();
  const resource = tab === "statement" ? overview : daily;
  const o = overview.data;
  const d = daily.data;
  const uploadMonth = o?.latestStatementMonth ? nextMonth(o.latestStatementMonth) : null;
  const showUpload = !!uploadMonth && uploadMonth < todayKey.slice(0, 7);
  const r = review.data;
  const currency = user.data?.baseCurrency || "SGD";
  const { colors } = useTheme();
  // Pulling down also asks the email reader and SimplyGo for new entries (pullToCheck.tsx).
  const pull = usePullToCheck(() =>
    Promise.all([resource.reload(), resource !== daily && daily.reload(), review.reload(), user.reload(), workflow.reload()]),
  );
  // The Transactions tab, filtered, as the month tab opens it ("at" makes each tap a fresh visit).
  const openTransactions = (filters: Partial<TxFilters>, place: { entry?: string } = {}) =>
    navigation.navigate("Transactions", { ...txFilterParams(filters, place), at: String(Date.now()) });

  const months: string[] = (o?.importedMonths || []).map((m: any) => m.month);
  const selected: string | undefined = o?.selectedMonth || undefined;
  const previous = o?.summary?.previousMonth;
  const trendIndex = (o?.trend || []).findIndex((t: any) => t.month === selected);
  const trend = around(o?.trend || [], trendIndex >= 0 ? trendIndex : (o?.trend?.length || 1) - 1, 3);
  const categoriesSpent = (o?.spendingByCategory || []) as any[];
  const missing = ((r?.coverage?.accounts || []) as any[]).filter((a) => a.missingMonths?.length);

  return (
    <Screen
      refreshControl={
        <RefreshControl refreshing={pull.refreshing || (resource.loading && !!resource.data)} onRefresh={() => void pull.onRefresh()} />
      }
    >
      <Tabs
        values={[...HOME_TABS[workflow.mode]]}
        labels={{
          month: TABS.dashboard.month,
          statement: workflow.mode === "daily" ? TABS.dashboard.statements : TABS.dashboard.overview,
        }}
        value={tab}
        onChange={setTab}
      />
      <WorkflowPrompt />
      <ReviewBanner attention={d?.attention} navigation={navigation} />
      <State {...resource} />
      {tab === "month" && d && !d.hasTransactions && (
        <Card>
          {workflow.mode === "daily" ? (
            <Empty
              title="No entries yet"
              message="What the assistant logs shows up here as it happens. You can also import a statement."
            />
          ) : (
            <Empty title="No transactions yet" message="Import a statement, or let the assistant log spending as it happens." />
          )}
          <Button title="Import statement" icon="cloud-upload-outline" secondary onPress={() => navigation.navigate("Import")} />
        </Card>
      )}
      {tab === "month" && d?.hasTransactions && (
        <DailyView data={d} currency={d.monthToDate.currency || currency} navigation={navigation} />
      )}
      {tab === "statement" && o && !o.hasTransactions && (
        <Card>
          <Empty title="No transactions yet" message="Import a statement to see your month." />
          <Button title="Import statement" icon="cloud-upload-outline" onPress={() => navigation.navigate("Import")} />
        </Card>
      )}
      {tab === "statement" && o?.hasTransactions && showUpload && (
        <Card style={{ gap: 8 }}>
          <Txt bold size={16}>
            Upload your {fmtMonth(uploadMonth)} statement
          </Txt>
          <Txt muted size={13}>
            The latest statement covers {fmtMonth(o.latestStatementMonth)}.
          </Txt>
          <Button title="Upload statement" icon="cloud-upload-outline" compact onPress={() => navigation.navigate("Import")} />
        </Card>
      )}
      {tab === "statement" && o?.hasTransactions && selected && (
        <>
          <MonthHeader months={months} value={selected} onChange={setMonth} />
          <MonthCard
            summary={o.summary}
            currency={currency}
            label={`Spent in ${fmtMonth(selected)}`}
            onOpen={(type) => openTransactions({ month: selected, type })}
            lines={
              previous
                ? [
                    {
                      text: `${changeText(previous.spendingDelta, previous.totalOut, currency)} vs ${fmtMonth(previous.month, true)}`,
                      tone: changeTone(previous.spendingDelta),
                    },
                  ]
                : []
            }
          />
          {trend.length > 1 && (
            <Card>
              <Txt bold size={16}>
                Income and spending
              </Txt>
              <ColumnChart
                currency={currency}
                primaryLabel="Spending"
                secondaryLabel="Income"
                color={colors.red}
                secondaryColor={colors.green}
                selectedKey={selected}
                data={trend.map((t: any) => ({
                  key: t.month,
                  label: fmtMonth(t.month, true),
                  value: t.totalOut,
                  secondary: t.totalIn,
                }))}
                onSelect={(d) => d.key && d.key !== selected && setMonth(d.key)}
              />
            </Card>
          )}
          {categoriesSpent.length > 0 && (
            <Section title="Where it went" action="Details" onAction={() => navigation.navigate("Analytics")}>
              <Card>
                <Donut
                  currency={currency}
                  centerLabel="Spent"
                  limit={5}
                  onSelect={(slice) => {
                    const key = String(slice.key ?? "");
                    if (key && !key.startsWith("__"))
                      openTransactions({ categories: [key === "uncategorized" ? UNCATEGORIZED_FILTER : key], month: selected });
                  }}
                  data={categoriesSpent.map((c) => {
                    const change = c.totalOut - (c.previousTotalOut || 0);
                    return {
                      key: c.key,
                      label: c.name,
                      value: c.totalOut,
                      color: c.color,
                      note: previous
                        ? c.previousTotalOut
                          ? changeText(change, c.previousTotalOut, currency)
                          : "New this month"
                        : undefined,
                      noteTone: previous && c.previousTotalOut ? changeTone(change) : undefined,
                    };
                  })}
                />
              </Card>
            </Section>
          )}
          {(o.largestExpenses || []).length > 0 && (
            <Section title="Largest expenses" action="See all" onAction={() => openTransactions({ month: selected, type: "expense" })}>
              <Card style={{ paddingVertical: 6, gap: 0 }}>
                {o.largestExpenses.slice(0, 3).map((item: any) => (
                  <TransactionRow
                    key={item.id}
                    item={{ ...item, accountColor: item.account?.color || accountColors[item.accountIdentifier] }}
                    leading={<TransactionThumb item={item} />}
                    showDate
                    onPress={() => openTransactions({}, { entry: item.id })}
                  />
                ))}
              </Card>
            </Section>
          )}
        </>
      )}
      {tab === "statement" && missing.length > 0 && (
        <Section title="Possibly missing statements" hint="Months with no transactions after an account's first statement.">
          <Group>
            {missing.map((account: any) => (
              <ListItem
                key={account.label}
                color={account.color}
                title={account.label}
                subtitle={account.missingMonths.map((m: string) => fmtMonth(m, true)).join(", ")}
                onPress={() => navigation.navigate("Import")}
              />
            ))}
          </Group>
        </Section>
      )}
      <ReimbursementsRow navigation={navigation} currency={currency} />
    </Screen>
  );
}

type Period = "month" | "last3" | "last12" | "ytd" | "custom";
const PERIODS: Record<Period, string> = {
  month: "One month",
  last3: "3 months",
  last12: "12 months",
  ytd: "Year to date",
  custom: "Custom",
};
const METRICS: Record<string, string> = {
  spending: "Spending",
  income: "Income",
  inOut: "Income and spending",
  net: "Net flow",
};
const csvCell = (v: any) => JSON.stringify(String(v ?? ""));
const daysBetween = (from?: string, to?: string) =>
  from && to ? (Date.parse(to) - Date.parse(from)) / 86400000 : Infinity;

type Focus = "spending" | "income" | "net";

/** One figure in the hero card's row under the total. */
function HeroStat({ label, value, lines = [] }: { label: string; value: string; lines?: string[] }) {
  return (
    <View style={{ width: "50%", paddingRight: 12, marginBottom: 12, gap: 2 }}>
      <Txt caps muted numberOfLines={1}>
        {label}
      </Txt>
      <Txt figure size={17} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Txt>
      {lines.map((line) => (
        <Txt key={line} muted size={11} numberOfLines={2}>
          {line}
        </Txt>
      ))}
    </View>
  );
}

/** "↑ 12% vs last month" for the small figures; nothing without a previous figure. */
const quietChange = (value: number, previous: number, suffix: string) => {
  if (!(previous > 0)) return null;
  const percent = Math.round((value / previous) * 100);
  if (percent === 0) return `Same as ${suffix}`;
  return `${percent > 0 ? "↑" : "↓"} ${Math.abs(percent)}% vs ${suffix}`;
};

/** "View transactions →": a report's entries on the Transactions screen. */
function ViewTransactions({ label, accessibilityLabel, onPress }: { label: string; accessibilityLabel?: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { gap: 4, minHeight: 32, opacity: pressed ? 0.6 : 1 }]}
    >
      <Txt bold size={13} tone="purple">
        {label}
      </Txt>
      <Ionicons name="arrow-forward" size={14} color={colors.purple} />
    </Pressable>
  );
}

function ReportTab({ navigation, currency }: any) {
  const { colors } = useTheme();
  const [period, setPeriod] = useState<Period>("month");
  const [month, setMonth] = useState<string | undefined>();
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [metric, setMetric] = useState("spending");
  const [categoryId, setCategoryId] = useState("");
  const [merchantKey, setMerchantKey] = useState("");
  const [accountId, setAccountId] = useState("");
  const [cardId, setCardId] = useState("");
  const [rankBy, setRankBy] = useState<"merchant" | "account" | "card">("merchant");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [lastTap, setLastTap] = useState<string | null>(null);

  const custom = period === "custom";
  const interval = period === "month" || (custom && daysBetween(dateFrom, dateTo) <= 62) ? "day" : "month";
  const params = useMemo(
    () => ({
      month,
      range: custom ? "month" : period,
      ...(custom && dateFrom ? { dateFrom } : {}),
      ...(custom && dateTo ? { dateTo } : {}),
      metric,
      groupBy: interval,
      interval,
      ...(categoryId ? { categoryId } : {}),
      ...(merchantKey ? { merchantKey } : {}),
      ...(accountId ? { accountId } : {}),
      ...(cardId ? { cardId } : {}),
      today: userToday(),
    }),
    [month, period, custom, dateFrom, dateTo, metric, interval, categoryId, merchantKey, accountId, cardId],
  );
  const report = useResource("getAnalyticsReport", params);
  // With a category filter: the same report without it, so the donut keeps every category.
  const contextParams = useMemo(() => {
    const { categoryId: _category, ...rest } = params as any;
    return rest;
  }, [params]);
  const context = useResource(categoryId ? "getAnalyticsReport" : "", contextParams);
  const r = report.data;

  /** First tap reads a bar; tapping it again zooms in (month → days, day → that day). */
  const onBar = (key: string) => {
    if (lastTap !== key) {
      setLastTap(key);
      return;
    }
    setLastTap(null);
    if (interval === "month") {
      setPeriod("month");
      setMonth(key);
    } else {
      setPeriod("custom");
      setDateFrom(key);
      setDateTo(key);
    }
  };
  const clearFilters = () => {
    setCategoryId("");
    setMerchantKey("");
    setAccountId("");
    setCardId("");
  };

  // The server's calendar days; the raw dates can shift a day across timezones.
  const periodFrom = r ? r.period.from ?? String(r.period.start).slice(0, 10) : "";
  const periodTo = r ? r.period.to ?? String(r.period.end).slice(0, 10) : "";
  const activeFilters = [
    categoryId && {
      key: "category",
      label: r?.categories?.find((c: any) => c.id === categoryId)?.name || "Category",
      clear: () => setCategoryId(""),
    },
    merchantKey && {
      key: "merchant",
      label: r?.merchants?.find((m: any) => m.key === merchantKey)?.name || "Merchant",
      clear: () => setMerchantKey(""),
    },
    accountId && {
      key: "account",
      label: r?.accounts?.find((a: any) => a.id === accountId)?.name || "Account",
      clear: () => {
        setAccountId("");
        setCardId("");
      },
    },
    cardId && {
      key: "card",
      label: cardId === "none" ? "No card" : r?.cards?.find((c: any) => c.id === cardId)?.name || "Card",
      clear: () => setCardId(""),
    },
  ].filter(Boolean) as Array<{ key: string; label: string; clear: () => void }>;
  const sheetFilters = [categoryId, accountId, cardId].filter(Boolean).length;

  const filters = (
    <>
      <View style={[styles.row, { gap: 8 }]}>
        <View style={{ flex: 1 }}>
          <Choice
            compact
            label="Period"
            value={period}
            options={Object.entries(PERIODS).map(([value, label]) => ({ value, label }))}
            onChange={(next) => {
              setLastTap(null);
              if (next === "custom" && r) {
                setDateFrom(periodFrom);
                setDateTo(periodTo);
              }
              setPeriod(next as Period);
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Choice
            compact
            label="Show"
            value={metric}
            options={Object.entries(METRICS).map(([value, label]) => ({ value, label }))}
            onChange={setMetric}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={sheetFilters ? `Filters, ${sheetFilters} on` : "Filters"}
          onPress={() => setFiltersOpen(true)}
          style={({ pressed }) => [
            styles.row,
            {
              gap: 6,
              minHeight: 44,
              minWidth: 44,
              justifyContent: "center",
              paddingHorizontal: 11,
              borderRadius: RADIUS.control,
              borderWidth: 1,
              borderColor: sheetFilters ? colors.purple : colors.line,
              backgroundColor: sheetFilters ? colors.tint : pressed ? colors.sunken : colors.card,
            },
          ]}
        >
          <Ionicons name="options-outline" size={20} color={sheetFilters ? colors.purple : colors.muted} />
          {sheetFilters > 0 && (
            <Txt bold size={13} style={{ color: colors.purple }}>
              {sheetFilters}
            </Txt>
          )}
        </Pressable>
      </View>
      {period === "month" && r?.importedMonths?.length > 0 && (
        <MonthHeader months={r.importedMonths} value={r.selectedMonth} onChange={setMonth} partialMonth={r.currentMonth} />
      )}
      {custom && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <DateField label="From" value={dateFrom} onChange={setDateFrom} />
          </View>
          <View style={{ flex: 1 }}>
            <DateField label="To" value={dateTo} onChange={setDateTo} />
          </View>
        </View>
      )}
      {activeFilters.length > 0 && (
        <View style={[styles.row, { gap: 8, flexWrap: "wrap" }]}>
          {activeFilters.map((filter) => (
            <Pressable
              key={filter.key}
              accessibilityRole="button"
              accessibilityLabel={`Remove filter ${filter.label}`}
              onPress={() => {
                tap();
                filter.clear();
              }}
              hitSlop={6}
            >
              <Pill label={filter.label} tone="purple" icon="close" />
            </Pressable>
          ))}
          {activeFilters.length > 1 && (
            <Txt bold size={13} tone="purple" onPress={clearFilters} style={{ paddingVertical: 6 }}>
              Clear filters
            </Txt>
          )}
        </View>
      )}
      <Sheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        footer={
          <View style={styles.row}>
            {sheetFilters > 0 && (
              <Button
                title="Clear"
                secondary
                style={{ flex: 1 }}
                onPress={() => {
                  setCategoryId("");
                  setAccountId("");
                  setCardId("");
                }}
              />
            )}
            <Button title="Done" style={{ flex: 2 }} onPress={() => setFiltersOpen(false)} />
          </View>
        }
      >
        <Choice
          label="Category"
          value={categoryId}
          options={[
            { label: "All categories", value: "" },
            ...(r?.categories || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color || "#9ca3af", icon: c.icon ?? null })),
          ]}
          onChange={(id) => setCategoryId(id || "")}
        />
        {(r?.accounts || []).length > 0 && (
          <Choice
            label="Account"
            value={accountId}
            options={[
              { label: "All accounts", value: "" },
              ...(r?.accounts || []).map((a: any) => ({ label: a.name, value: a.id, color: a.color })),
            ]}
            onChange={(id) => {
              setAccountId(id || "");
              setCardId("");
            }}
          />
        )}
        {(r?.cards || []).length > 0 && (
          <Choice
            label="Card"
            value={cardId}
            options={[
              { label: "All cards", value: "" },
              ...(r?.cards || []).map((c: any) => ({ label: c.name, value: c.id, color: c.color })),
              { label: "No card", value: "none" },
            ]}
            onChange={(id) => setCardId(id || "")}
          />
        )}
      </Sheet>
    </>
  );

  if (!r) return (
    <>
      {filters}
      <State {...report} />
    </>
  );

  const oneMonth = period === "month";
  const today: string = r.today ?? userToday();
  const partial = r.partial;
  const previous = r.previousPeriod?.summary;
  const hasPrevious = !!previous && previous.transactionCount > 0;
  const words = comparisonWords({ sameDays: r.previousPeriod?.sameDays, oneMonth });

  /** Income for "Income", net flow for "Net flow", else spending. */
  const focus: Focus = metric === "income" ? "income" : metric === "net" ? "net" : "spending";
  const flowOf = (point: { totalIn: number; totalOut: number }) => (focus === "income" ? point.totalIn : point.totalOut);
  const netOf = (totals: any) => Number(totals.net ?? Number(totals.totalIn || 0) - Number(totals.totalOut || 0));
  const heroValue = (totals: any) => (focus === "income" ? totals.totalIn : focus === "net" ? netOf(totals) : totals.totalOut);
  const heroLabel = focus === "income" ? "Income" : focus === "net" ? "Net flow" : "Spending";
  const current = heroValue(r.summary);
  const before = previous ? heroValue(previous) : 0;
  // Nothing in yet is not a fall: no income by mid-month says nothing.
  const showDelta = hasPrevious && !(partial && current === 0 && focus !== "spending") && (focus === "net" || before > 0);
  const waitingAmount = focus === "income" ? r.waiting?.amountIn ?? 0 : r.waiting?.amountOut ?? 0;

  // Days (or months) after today are still to come: left off the bars.
  const upTo = interval === "day" ? today : today.slice(0, 7);
  const series: FlowPoint[] = r.timeSeries ?? r.chartSeries ?? [];
  const pastSeries = series.filter((point) => point.key <= upTo);
  const previousSeries: FlowPoint[] = r.previousPeriod?.series ?? [];
  const showPace = series.length > 1 && previousSeries.length > 1;
  const monthName = (key: string) => fmtMonth(key).split(" ")[0];
  const currentName = oneMonth ? monthName(r.selectedMonth) : "This period";
  const previousName = oneMonth && previousSeries[0] ? monthName(previousSeries[0].key.slice(0, 7)) : "Previous period";

  // Category icons from the entries, as the breakdown has none.
  const transactions = (r.transactions || []) as any[];
  const icons = new Map<string, string | null | undefined>();
  for (const tx of [...transactions, ...((categoryId && context.data?.transactions) || [])]) {
    if (tx.category && !icons.has(tx.category.id)) icons.set(tx.category.id, tx.category.icon);
  }
  const donutSource = (categoryId && context.data) || r;
  const categoryRows = ((donutSource.categoryBreakdown ?? donutSource.breakdown ?? []) as any[])
    // A reimbursement's unlinked rest is not in the income total: kept off the donut so it adds up.
    .filter((row) => row.key !== REIMBURSEMENT_LEFTOVER_KEY)
    .map((row) => ({ ...row, value: flowOf(row) }))
    .filter((row) => row.value > 0.004)
    .sort((a, b) => b.value - a.value);
  const { shown: donutHead, rest } = splitTop(categoryRows, categoryId);
  const donutRows: DonutSlice[] = [
    ...donutHead.map((row) => ({
      key: row.key,
      name: row.name,
      color: row.color || UNCATEGORIZED_COLOR,
      icon: icons.get(row.key),
      value: row.value,
      transactionCount: row.transactionCount,
    })),
    ...(rest.length
      ? [
          {
            key: OTHER_KEY,
            name: otherName(rest),
            color: colors.faint,
            value: rest.reduce((sum, row) => sum + row.value, 0),
            transactionCount: rest.reduce((sum, row) => sum + row.transactionCount, 0),
            other: true,
          },
        ]
      : []),
  ];

  // Logos and account images from the entries.
  const merchantLook = new Map<string, any>();
  const accountLook = new Map<string, { color: string; imageId?: string | null }>();
  const cardLook = new Map<string, { color: string; imageId?: string | null }>();
  for (const tx of transactions) {
    const seen = merchantLook.get(tx.merchantKey);
    if (!seen || (!seen.imageId && tx.imageId)) merchantLook.set(tx.merchantKey, { imageId: tx.imageId, category: seen?.category ?? tx.category });
    if (tx.account && !accountLook.has(tx.account.id)) accountLook.set(tx.account.id, tx.account);
    if (tx.card && !cardLook.has(tx.card.id))
      cardLook.set(tx.card.id, { color: tx.account?.color ?? UNCATEGORIZED_COLOR, imageId: tx.card.imageId ?? tx.account?.imageId });
  }
  const rankSource = ({ merchant: r.merchantBreakdown, account: r.accountBreakdown, card: r.cardBreakdown }[rankBy] ?? []) as any[];
  const rankedRows: RankedRow[] = rankSource
    .map((row) => ({ ...row, value: flowOf(row) }))
    .filter((row) => row.value > 0.004)
    .sort((a, b) => b.value - a.value)
    .map((row) => {
      const look = (rankBy === "account" ? accountLook : cardLook).get(row.key);
      const avatar =
        rankBy === "merchant" ? (
          <TransactionThumb item={merchantLook.get(row.key) ?? {}} size={32} />
        ) : (
          <RemoteImage
            path={look?.imageId ? `/api/images/${look.imageId}` : null}
            size={32}
            fallback={<IconBubble icon={rankBy === "account" ? "wallet-outline" : "card-outline"} color={look?.color ?? row.color ?? UNCATEGORIZED_COLOR} size={32} />}
          />
        );
      return { key: row.key, name: row.name, value: row.value, transactionCount: row.transactionCount, avatar };
    });
  const selectedRanked = { merchant: merchantKey, account: accountId, card: cardId }[rankBy];
  const selectRanked = (key: string) => {
    const next = key === selectedRanked ? "" : key;
    if (rankBy === "merchant") setMerchantKey(next);
    else if (rankBy === "account") {
      setAccountId(next);
      setCardId("");
    } else setCardId(next);
  };

  // The report's entries on the Transactions screen, as the web's "View
  // transactions": the same period and filters, and the type it counts.
  const merchantName = merchantKey ? (r.merchants?.find((m: any) => m.key === merchantKey)?.name ?? "") : "";
  const reportFilters: Partial<TxFilters> = {
    ...(oneMonth && r.selectedMonth ? { month: r.selectedMonth } : { from: periodFrom, to: periodTo }),
    type: focus === "income" ? "income" : focus === "spending" ? "expense" : "",
    account: accountId,
    card: cardId,
    q: merchantName,
    categories: categoryId && !categoryId.startsWith("__") ? [categoryId] : [],
  };
  const openReport = (patch: Partial<TxFilters> = {}) =>
    navigation.navigate("Main", { screen: "Transactions", params: { ...txFilterParams({ ...reportFilters, ...patch }), at: String(Date.now()) } });
  const openRanked = (key: string) =>
    rankBy === "merchant"
      ? openReport({ q: rankSource.find((row) => row.key === key)?.name ?? "" })
      : rankBy === "account"
        ? openReport({ account: key, card: "" })
        : openReport({ card: key });
  const categoryName = categoryId ? categoryRows.find((row) => row.key === categoryId)?.name : null;

  const flowWord = focus === "income" ? "Income" : "Spending";
  const barsMode = metric === "inOut" ? "inOut" : focus;
  const barsTitle = `${metric === "inOut" ? "Income and spending" : heroLabel} by ${interval}`;
  const average = pastSeries.length ? pastSeries.reduce((sum, point) => sum + flowOf(point), 0) / pastSeries.length : 0;
  const barsShown = (point: FlowPoint) =>
    barsMode === "income" ? point.totalIn : barsMode === "spending" ? point.totalOut : point.totalIn || point.totalOut;
  const withAverage = (barsMode === "spending" || barsMode === "income") && average > 0 && pastSeries.length > 1;

  const summary = r.summary;
  const reimbursable = r.reimbursable;
  const savingsRate = summary.totalIn > 0 ? Math.round((netOf(summary) / summary.totalIn) * 100) : null;
  const heroStats = [
    focus !== "income" && (
      <HeroStat
        key="income"
        label="Income"
        value={money(summary.totalIn, currency)}
        lines={[
          summary.totalIn === 0
            ? partial
              ? "None yet"
              : "None in this period"
            : hasPrevious
              ? quietChange(summary.totalIn - previous.totalIn, previous.totalIn, words.short)
              : null,
        ].filter(Boolean) as string[]}
      />
    ),
    focus !== "spending" && (
      <HeroStat
        key="spending"
        label="Spending"
        value={money(summary.totalOut, currency)}
        lines={[hasPrevious ? quietChange(summary.totalOut - previous.totalOut, previous.totalOut, words.short) : null].filter(Boolean) as string[]}
      />
    ),
    focus !== "net" && (
      <HeroStat
        key="net"
        label="Net flow"
        value={savingsRate === null ? "—" : signed(netOf(summary), currency)}
        lines={[
          savingsRate === null
            ? partial
              ? "No income yet"
              : "No income in this period"
            : savingsRate >= 0
              ? `${savingsRate}% of income kept`
              : "More out than in",
        ]}
      />
    ),
    reimbursable && reimbursable.spentFor > 0 && (
      <HeroStat
        key="others"
        label="Spent for others"
        value={money(reimbursable.spentFor, currency)}
        lines={[
          reimbursable.outstanding > 0 ? `${money(reimbursable.outstanding, currency)} outstanding` : "All repaid",
          reimbursable.countsAsOwn ? "Counted in your spending" : "Not in your spending",
        ]}
      />
    ),
  ].filter(Boolean);

  return (
    <>
      {filters}
      <State {...report} />
      <Card style={{ gap: 6 }}>
        <Txt caps muted>
          {heroLabel}
        </Txt>
        <Txt figure size={36} numberOfLines={1} adjustsFontSizeToFit>
          {focus === "net" ? signed(current, currency) : money(current, currency)}
        </Txt>
        <Txt muted size={12}>
          {fmtDate(periodFrom, false)} – {fmtDate(periodTo)}
          {partial ? ` · day ${partial.elapsedDays} of ${partial.totalDays}` : ""}
        </Txt>
        {showDelta ? (
          <View style={[styles.row, { gap: 6, flexWrap: "wrap" }]}>
            <ChangeBadge value={current - before} previous={focus === "net" ? null : before} currency={currency} invert={focus !== "spending"} />
            <Txt muted size={12}>
              {words.suffix}
            </Txt>
          </View>
        ) : !hasPrevious ? (
          <Txt muted size={12}>
            No previous period to compare
          </Txt>
        ) : before === 0 && current > 0 ? (
          <Txt muted size={12}>
            {words.none}
          </Txt>
        ) : null}
        <WaitingLine waiting={r.waiting} amount={waitingAmount} currency={currency} onPress={() => navigation.navigate("Review")} />
        {showPace && (
          <View style={{ marginTop: 10 }}>
            <PaceChart
              rows={paceRows(series, previousSeries, focus === "net" ? (point) => point.net : flowOf, upTo)}
              currentName={currentName}
              previousName={previousName}
              currency={currency}
            />
          </View>
        )}
        {heroStats.length > 0 && (
          <>
            <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 8 }} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: -12 }}>{heroStats}</View>
          </>
        )}
      </Card>

      <Card style={{ gap: 12 }}>
        <View style={styles.between}>
          <Txt bold size={16} style={{ flexShrink: 1 }}>
            {flowWord} by category
          </Txt>
          <ViewTransactions
            label="View transactions"
            accessibilityLabel={categoryName ? `View ${categoryName} transactions` : "View transactions"}
            onPress={() => openReport()}
          />
        </View>
        {donutRows.length === 0 ? (
          <Txt muted size={14} style={{ paddingVertical: 12 }}>
            {`No ${flowWord.toLowerCase()} in this period`}
          </Txt>
        ) : (
          <CategoryDonut
            rows={donutRows}
            selectedKey={categoryId}
            currency={currency}
            onSelect={(key) => setCategoryId(key === categoryId ? "" : key)}
          />
        )}
      </Card>

      <Card style={{ gap: 12 }}>
        <View style={styles.between}>
          <Txt bold size={16} style={{ flexShrink: 1 }}>
            {rankBy === "merchant" ? "Top merchants" : rankBy === "account" ? "Top accounts" : "Top cards"}
          </Txt>
          {selectedRanked ? (
            <ViewTransactions
              label="View transactions"
              accessibilityLabel={`View ${rankedRows.find((row) => row.key === selectedRanked)?.name ?? ""} transactions`}
              onPress={() => openRanked(selectedRanked)}
            />
          ) : null}
        </View>
        <Segmented
          values={["merchant", "account", "card"]}
          labels={{ merchant: "Merchant", account: "Account", card: "Card" }}
          value={rankBy}
          onChange={(next) => setRankBy(next as typeof rankBy)}
        />
        {rankedRows.length === 0 ? (
          <Txt muted size={14} style={{ paddingVertical: 12 }}>
            {`No ${flowWord.toLowerCase()} in this period`}
          </Txt>
        ) : (
          <RankedList key={rankBy} rows={rankedRows} selectedKey={selectedRanked} onSelect={selectRanked} currency={currency} />
        )}
      </Card>

      <Card style={{ gap: 12 }}>
        <Txt bold size={16}>
          {barsTitle}
        </Txt>
        {pastSeries.some(barsShown) ? (
          <FlowBars
            data={pastSeries}
            mode={barsMode}
            currency={currency}
            average={withAverage ? average : undefined}
            averageLabel={withAverage ? `Average ${money(average, currency)} a ${interval}` : undefined}
            onSelect={periodFrom === periodTo ? undefined : onBar}
          />
        ) : (
          <Txt muted size={14} style={{ paddingVertical: 12 }}>
            {`No ${metric === "inOut" ? "income or spending" : heroLabel.toLowerCase()} in this period`}
          </Txt>
        )}
      </Card>

      <Button
        title={EXPORT.csv}
        icon="share-outline"
        secondary
        compact
        disabled={transactions.length === 0}
        onPress={() =>
          void shareCsv(
            "fortuna-report.csv",
            [
              "Date,Label,Description,Category,Merchant,In,Out",
              ...transactions.map((t: any) =>
                [String(t.date).slice(0, 10), t.label, t.description, t.category?.name, t.merchant, t.amountIn || 0, t.amountOut || 0]
                  .map(csvCell)
                  .join(","),
              ),
            ].join("\n"),
          )
        }
      />
    </>
  );
}

/** The month's spending against last month and the three-month average, with income and net flow under it. */
function PaceCard({ insights, currency, navigation }: any) {
  const { colors } = useTheme();
  const s = insights.monthlySummary;
  const partial = insights.partial;
  const previousName = s.previousMonth ? shortMonth(s.previousMonth) : null;
  const averageMonths: string[] = s.threeMonthMonths ?? [];
  // One earlier month makes the average last month again: shown once.
  const showAverage = s.threeMonthAverage != null && s.threeMonthDelta != null && averageMonths.length > 1;
  const averageWords = averageName(averageMonths);
  const bars = paceBars(insights.selectedMonth, s);
  const savingsRate = s.totalIn > 0 ? Math.round((s.net / s.totalIn) * 100) : null;
  return (
    <Card style={{ gap: 6 }}>
      <Txt caps muted>
        {partial ? "Spent so far" : "Spending"}
      </Txt>
      <Txt figure size={36} numberOfLines={1} adjustsFontSizeToFit>
        {money(s.totalOut, currency)}
      </Txt>
      {s.spendingDelta != null && previousName ? (
        s.previousTotalOut ? (
          <View style={[styles.row, { gap: 6, flexWrap: "wrap" }]}>
            <ChangeBadge value={s.spendingDelta} previous={s.previousTotalOut} currency={currency} />
            <Txt muted size={12}>
              {versus(previousName, partial)}
            </Txt>
          </View>
        ) : (
          <Txt muted size={12}>
            None in {partial ? `the same days of ${previousName}` : previousName}
          </Txt>
        )
      ) : (
        <Txt muted size={12}>
          No earlier month to compare
        </Txt>
      )}
      {showAverage && (
        <View style={[styles.row, { gap: 6, flexWrap: "wrap" }]}>
          <ChangeBadge value={s.threeMonthDelta} previous={s.threeMonthAverage} currency={currency} />
          <Txt muted size={12}>
            {partial ? `vs ${averageWords}, same days` : `vs ${averageWords}`}
          </Txt>
        </View>
      )}
      <WaitingLine waiting={insights.waiting} currency={currency} onPress={() => navigation.navigate("Review")} />
      {bars.length > 1 && (
        <View style={{ marginTop: 10, gap: 10 }}>
          <Txt muted size={12}>
            {partial ? `Days 1–${partial.elapsedDays} of each month` : "Whole months"}
          </Txt>
          <CompareBars bars={bars} currency={currency} />
        </View>
      )}
      <View style={{ height: 1, backgroundColor: colors.line, marginVertical: 8 }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", marginBottom: -12 }}>
        <HeroStat
          label="Income"
          value={money(s.totalIn, currency)}
          lines={s.totalIn === 0 ? [partial ? "None yet" : "None this month"] : []}
        />
        <HeroStat
          label="Net flow"
          value={savingsRate === null ? "—" : signed(s.net, currency)}
          lines={[
            savingsRate === null
              ? partial
                ? "No income yet"
                : "No income this month"
              : savingsRate >= 0
                ? `${savingsRate}% of income kept`
                : "More out than in",
          ]}
        />
      </View>
    </Card>
  );
}

function InsightsTab({ navigation, currency }: any) {
  const { colors } = useTheme();
  const [month, setMonth] = useState<string | undefined>();
  const [allBig, setAllBig] = useState(false);
  const insights = useResource("getAnalyticsInsights", month, userToday());
  const i = insights.data;
  const s = i?.monthlySummary;
  const changes = changeRows(i?.categoryChanges || []);
  const big = bigSpendings<any>(i?.bigSpendings);
  const previousName = s?.previousMonth ? shortMonth(s.previousMonth) : null;
  const heading = i?.selectedMonth ? insightsTitle(i.selectedMonth, i.partial) : null;
  return (
    <>
      <State {...insights} />
      {i && !i.hasTransactions && (
        <Card>
          <Empty title="No insights yet" message="Import a few months of statements to compare." />
        </Card>
      )}
      {i?.hasTransactions && s && i.selectedMonth && heading && (
        <>
          <MonthHeader
            months={i.importedMonths}
            value={i.selectedMonth}
            onChange={(next) => {
              setAllBig(false);
              setMonth(next);
            }}
            partialMonth={i.currentMonth}
            titleOf={(m) => (m === i.selectedMonth ? heading.title : undefined)}
            detail={heading.detail}
          />
          <PaceCard insights={i} currency={currency} navigation={navigation} />
          <Card style={{ gap: 8 }}>
            <View style={{ gap: 2 }}>
              <Txt bold size={16}>
                {previousName ? `What changed since ${previousName}` : "What changed"}
              </Txt>
              {previousName && changes.length > 0 && (
                <Txt muted size={12}>
                  {i.partial
                    ? `1–${i.partial.elapsedDays} ${shortMonth(i.selectedMonth)} vs 1–${i.partial.elapsedDays} ${previousName}`
                    : `${shortMonth(i.selectedMonth)} vs ${previousName}`}
                </Txt>
              )}
            </View>
            {changes.length === 0 ? (
              <Txt muted size={13}>
                {previousName ? "Category spending is the same as last month." : "Needs an earlier month to compare."}
              </Txt>
            ) : (
              <DivergingBars key={i.selectedMonth} rows={changes} currency={currency} limit={INSIGHTS_LIMIT} />
            )}
          </Card>
          <Section title="Big Spendings">
            {big.length === 0 ? (
              <Card>
                <Txt muted size={13}>
                  No spending this month.
                </Txt>
              </Card>
            ) : (
              <Group>
                {(allBig ? big : big.slice(0, INSIGHTS_LIMIT)).map((entry) => {
                  const tags = bigSpendingTags(entry, (amount) => money(amount, currency));
                  return (
                    <CalendarRow
                      key={entry.id}
                      item={{ ...entry, accountLabel: entry.account?.name || entry.accountIdentifier, accountColor: entry.account?.color }}
                      showDate
                      extra={tags.length ? tags.map((tag) => <SmallTag key={tag} label={tag} />) : null}
                      onPress={() => navigation.navigate("Transaction", { id: entry.id, item: entry })}
                    />
                  );
                })}
                {big.length > INSIGHTS_LIMIT && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      tap();
                      setAllBig(!allBig);
                    }}
                    style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 14 }}
                  >
                    <Txt bold size={14} style={{ color: colors.purple }}>
                      {allBig ? "Show fewer" : `Show all ${big.length}`}
                    </Txt>
                  </Pressable>
                )}
              </Group>
            )}
          </Section>
        </>
      )}
    </>
  );
}

export function AnalyticsScreen({ navigation }: any) {
  const [tab, setTab] = useState<"reports" | "month">("reports");
  const user = useResource("getCurrentUser");
  const currency = user.data?.baseCurrency || "SGD";
  return (
    <Screen>
      <Tabs values={["reports", "month"]} labels={TABS.analytics} value={tab} onChange={(next) => setTab(next as "reports" | "month")} />
      {tab === "reports" && <ReportTab navigation={navigation} currency={currency} />}
      {tab === "month" && <InsightsTab navigation={navigation} currency={currency} />}
    </Screen>
  );
}
