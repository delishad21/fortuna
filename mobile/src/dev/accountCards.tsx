/**
 * Design exploration for the Home tab's account cards: today's solid cards
 * (0) and three quieter looks (1 soft tint, 2 deeper solid, 3 outlined) as a
 * sideways scroller under a copy of the month summary, on the signed-in
 * user's real month (daily overview, accounts, review queue). App.tsx shows
 * it only in a dev web build at /dev/account-cards (?variant=0..3,
 * ?theme=dark, ?simplygo=fold); sign in at / first. Nothing in the app uses it.
 */
import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useApi } from "../api";
import { Card, CompositionBar, SolidCard, Stat, Txt, fmtDate, fmtMonth, money, toneColors, useTheme, RADIUS } from "../ui";
import { solidFill } from "../../../frontend/shared/tint";
import { waitingForReview } from "../../../frontend/shared/glossary";
import {
  buildAccountCards,
  iconFill,
  quietFill,
  sharePercent,
  softTint,
  type AccountCardModel,
  type AccountKind,
  type WaitingEntry,
} from "../../../frontend/shared/dev/accountCards";

const NAMES = ["Today", "A · Soft tint", "B · Deeper solid", "C · Outlined"];
const ICON: Record<AccountKind, any> = { card: "card-outline", bank: "business-outline", wallet: "wallet-outline", transit: "bus-outline" };
const KIND_LABEL: Record<AccountKind, string> = { card: "Credit card", bank: "Bank account", wallet: "Wallet", transit: "Transit" };
const CARD_WIDTH = 162;
const GAP = 10;

// ---------------------------------------------------------------- month summary (a copy of DailyView's)

const changeText = (value: number, previous: number | null | undefined, currency: string) => {
  if (Math.abs(value) < 0.005) return "No change";
  const percent = previous ? Math.round((value / previous) * 100) : null;
  return `${value > 0 ? "↑" : "↓"} ${money(Math.abs(value), currency)}${
    percent != null && Number.isFinite(percent) ? ` (${value > 0 ? "+" : ""}${percent}%)` : ""
  }`;
};

function Summary({ m, currency }: { m: any; currency: string }) {
  const { colors } = useTheme();
  const previous = m.previous;
  const waiting = m.waiting;
  const tone = Math.abs(m.change) < 0.005 ? null : m.change > 0 ? "red" : "green";
  const badge = tone ? toneColors(colors, tone) : { fg: colors.muted, bg: colors.inset };
  return (
    <>
      <Card style={{ gap: 10 }}>
        <Txt caps muted>
          {fmtMonth(m.month)} so far · day {m.dayOfMonth} of {m.daysInMonth}
        </Txt>
        <Txt figure size={36} numberOfLines={1} adjustsFontSizeToFit>
          {money(m.spent, currency)}
        </Txt>
        {previous.hasData && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <View style={{ backgroundColor: badge.bg, borderRadius: RADIUS.chip, paddingHorizontal: 6, paddingVertical: 2 }}>
              <Txt bold size={12} style={{ color: badge.fg }}>
                {changeText(m.change, previous.spentSameDay, currency)}
              </Txt>
            </View>
            <Txt muted size={12}>
              vs {fmtDate(previous.sameDay, false)} ({money(previous.spentSameDay, currency)})
            </Txt>
          </View>
        )}
        {waiting?.count > 0 && (
          <Txt size={12} tone="purple">
            {waitingForReview(money(waiting.amountOut, currency))}
          </Txt>
        )}
        <CompositionBar data={(m.categories || []).map((c: any) => ({ key: c.key, label: c.name, value: c.spent, color: c.color }))} />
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
    </>
  );
}

// ---------------------------------------------------------------- today's cards (variant 0)

function TodayStrip({ m, currency }: { m: any; currency: string }) {
  const month = fmtMonth(m.month, true).split(" ")[0];
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
      {(m.accounts || []).map((a: any) => {
        const { ink, soft } = solidFill(a.color);
        return (
          <SolidCard key={a.key} color={a.color} style={{ width: 156, paddingHorizontal: 12, paddingVertical: 10, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <Txt bold size={13} numberOfLines={1} style={{ flex: 1, color: ink }}>
                {a.name}
              </Txt>
              <Txt bold size={11} style={{ color: soft }}>
                {month}
              </Txt>
            </View>
            <Txt figure size={18} numberOfLines={1} style={{ color: ink }}>
              {money(a.spent, currency)}
            </Txt>
          </SolidCard>
        );
      })}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- the new cards

type Look = {
  background: string;
  pressed: string;
  border: string;
  edge?: string;
  icon: string;
  iconInk: string;
  name: string;
  sub: string;
  amount: string;
  waiting: string;
  footer: string;
  track: string;
  bar: string;
};

function useLook(variant: number, color: string): Look {
  const { colors, isDark } = useTheme();
  if (variant === 1) {
    const t = softTint(color, colors.card, isDark);
    return {
      background: t.background,
      pressed: t.hover,
      border: t.border,
      icon: iconFill(color),
      iconInk: "#FFFFFF",
      name: colors.muted,
      sub: colors.faint,
      amount: colors.text,
      waiting: colors.purple,
      footer: colors.muted,
      track: t.track,
      bar: color,
    };
  }
  if (variant === 2) {
    const fill = quietFill(color, isDark ? 0 : 0.03);
    return {
      background: fill,
      pressed: quietFill(color, isDark ? 0.04 : 0.07),
      border: fill,
      icon: "rgba(255,255,255,0.14)",
      iconInk: "#FFFFFF",
      name: "rgba(255,255,255,0.8)",
      sub: "rgba(255,255,255,0.6)",
      amount: "#FFFFFF",
      waiting: "#FFFFFF",
      footer: "rgba(255,255,255,0.7)",
      track: "rgba(255,255,255,0.15)",
      bar: "rgba(255,255,255,0.85)",
    };
  }
  return {
    background: colors.card,
    pressed: colors.sunken,
    border: colors.line,
    edge: color,
    icon: iconFill(color),
    iconInk: "#FFFFFF",
    name: colors.muted,
    sub: colors.faint,
    amount: colors.text,
    waiting: colors.purple,
    footer: colors.muted,
    track: colors.inset,
    bar: color,
  };
}

function AccountTile({ card, variant, currency, monthName }: { card: AccountCardModel; variant: number; currency: string; monthName: string }) {
  const look = useLook(variant, card.color);
  const sub = card.last4 ? `·· ${card.last4}` : KIND_LABEL[card.kind];
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${card.name}: ${money(card.spent, currency)} in ${monthName}`}
      onPress={() => {}}
      style={({ pressed, hovered, focused }: any) => ({
        width: CARD_WIDTH,
        padding: 12,
        borderRadius: RADIUS.card,
        borderWidth: 1,
        borderColor: hovered && variant !== 2 ? card.color : look.border,
        backgroundColor: pressed || hovered ? look.pressed : look.background,
        overflow: "hidden",
        outlineStyle: focused ? "solid" : undefined,
        outlineWidth: focused ? 2 : undefined,
        outlineColor: "#5750F1",
        outlineOffset: 2,
      })}
    >
      {look.edge && <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 3, backgroundColor: look.edge }} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: look.icon, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={ICON[card.kind]} size={14} color={look.iconInk} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt bold size={12} numberOfLines={1} style={{ color: look.name, lineHeight: 15 }}>
            {card.name}
          </Txt>
          <Txt size={12} numberOfLines={1} style={{ color: look.sub, lineHeight: 15, letterSpacing: card.last4 ? 0.5 : 0 }}>
            {sub}
          </Txt>
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 12 }}>
        <Txt figure size={20} numberOfLines={1} style={{ color: look.amount, flexShrink: 1 }}>
          {money(card.spent, currency)}
        </Txt>
        <Ionicons name="chevron-forward" size={14} color={look.sub} />
      </View>
      <Txt size={12} numberOfLines={1} style={{ color: look.waiting, height: 16, lineHeight: 16, marginTop: 4, fontFamily: variant === 2 ? "DMSans_600SemiBold" : undefined }}>
        {card.waiting > 0 ? waitingForReview(money(card.waiting, currency), true) : ""}
      </Txt>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 }}>
        <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: look.track, overflow: "hidden" }}>
          <View style={{ height: 6, borderRadius: 3, width: `${Math.max(card.share * 100, 2)}%`, backgroundColor: look.bar }} />
        </View>
        <Txt figure size={12} style={{ color: look.footer, width: 32, textAlign: "right" }}>
          {sharePercent(card.share)}
        </Txt>
      </View>
      <View style={{ marginTop: "auto", paddingTop: 10, gap: 2 }}>
        {card.includes && (
          <Txt size={12} numberOfLines={1} style={{ color: look.footer }}>
            incl. {card.includes.name} {money(card.includes.amount, currency)}
          </Txt>
        )}
        <Txt size={12} numberOfLines={1} style={{ color: look.footer }}>
          {card.closes ? card.closes.replace("Statement closes", "Closes") : "No statement yet"}
        </Txt>
      </View>
    </Pressable>
  );
}

function AccountScroller({ cards, variant, currency, monthName }: { cards: AccountCardModel[]; variant: number; currency: string; monthName: string }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={CARD_WIDTH + GAP}
      decelerationRate="fast"
      style={{ marginHorizontal: -16 }}
      contentContainerStyle={{ gap: GAP, paddingHorizontal: 16, paddingVertical: 4 }}
    >
      {cards.map((card) => (
        <AccountTile key={card.key} card={card} variant={variant} currency={currency} monthName={monthName} />
      ))}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- page

export function AccountCardsGallery({ variant, dark, foldSimplyGo }: { variant: number; dark: boolean; foldSimplyGo: boolean }) {
  const { colors, setMode } = useTheme();
  const { ready, session, call } = useApi();
  const [state, setState] = useState<{ daily: any; accounts: any[]; waiting: WaitingEntry[] } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => setMode(dark ? "dark" : "light"), [dark]);
  useEffect(() => {
    if (!ready || !session) return;
    (async () => {
      try {
        const daily = await call<any>("getDailyOverview");
        const m = daily.monthToDate;
        const [accounts, review] = await Promise.all([
          call<any[]>("getAccounts", {}),
          call<any>("getReviewQueue", { status: "to_review", dateFrom: `${m.month}-01`, dateTo: m.today, limit: 200 }),
        ]);
        setState({ daily, accounts, waiting: review.transactions });
      } catch (err: any) {
        setError(err.message);
      }
    })();
  }, [ready, session, call]);
  const index = Math.min(Math.max(variant, 0), NAMES.length - 1);
  const currency = "SGD";
  if (!state)
    return (
      <View style={{ padding: 16, backgroundColor: colors.bg, flex: 1 }}>
        <Txt muted size={13}>
          {error || (ready && !session ? "Sign in at / first; this page shows your own accounts." : "Loading…")}
        </Txt>
      </View>
    );
  const m = state.daily.monthToDate;
  const cards = buildAccountCards(m, state.accounts, state.waiting, { foldSimplyGo });
  return (
    <ScrollView style={{ backgroundColor: colors.bg }}>
      <View nativeID="mock" style={{ backgroundColor: colors.bg, padding: 16, paddingTop: 12, width: 390, gap: 12 }}>
        <Txt muted size={11}>
          {index} · {NAMES[index]} · {foldSimplyGo ? "SimplyGo in UOB" : "SimplyGo apart"} · real data
        </Txt>
        <Summary m={m} currency={currency} />
        {index === 0 ? (
          <TodayStrip m={m} currency={currency} />
        ) : (
          <AccountScroller cards={cards} variant={index} currency={currency} monthName={fmtMonth(m.month)} />
        )}
      </View>
    </ScrollView>
  );
}
