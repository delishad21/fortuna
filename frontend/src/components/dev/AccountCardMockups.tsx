"use client";

/**
 * Design exploration: quieter account cards for the dashboard, under a copy
 * of its hero cards, on the user's real month. Variant 0 is today's solid
 * cards; A tints the card, B fills it in a deeper, greyer shade, C keeps the
 * normal card with a coloured edge. Only the dev route /dev/account-cards
 * renders this; the dashboard is unchanged.
 */

import { useEffect, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { Bus, ChevronRight, CreditCard, Landmark, Wallet } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { SolidCard } from "@/components/ui/SolidCard";
import { CompositionBar, DeltaBadge, StatCard, formatCurrency, formatDay, formatMonth } from "@/components/analytics/parts";
import type { DailyOverviewData } from "@/components/analytics/DailyOverview";
import type { Account } from "@/lib/accountTypes";
import { waitingForReview } from "@/lib/glossary";
import { FILL_INK_SOFT } from "@/lib/tint";
import { useThemeStore } from "@/lib/stores/themeStore";
import { cn } from "@/lib/utils";
import {
  buildAccountCards,
  iconFill,
  quietFill,
  sharePercent,
  softTint,
  type AccountCardModel,
  type AccountKind,
  type WaitingEntry,
} from "../../../shared/dev/accountCards";

export const CARD_VARIANTS = ["Today", "A · Soft tint", "B · Deeper solid", "C · Outlined"] as const;

const muted = "text-dark-5 dark:text-dark-6";
/** Quieter than muted: the card digits under the name. */
const faint = "text-gray-6 dark:text-gray-5";
/** The card surfaces: Card's white and dark (gray-dark). */
const SURFACE = { light: "#FFFFFF", dark: "#0A1320" };

const KIND_ICON: Record<AccountKind, typeof CreditCard> = { card: CreditCard, bank: Landmark, wallet: Wallet, transit: Bus };
const KIND_LABEL: Record<AccountKind, string> = { card: "Credit card", bank: "Bank account", wallet: "Wallet", transit: "Transit" };

// ---------------------------------------------------------------- hero (a copy of the dashboard's)

function Hero({ data }: { data: DailyOverviewData }) {
  const mtd = data.monthToDate;
  const previous = mtd.previous;
  const waiting = mtd.waiting;
  const monthName = formatMonth(mtd.month, "MMMM");
  const sub = (main: string, w: { count: number; amountOut: number }) => (
    <>
      <div>{main}</div>
      {w.count > 0 ? <span className="mt-0.5 block text-primary">{waitingForReview(formatCurrency(w.amountOut), true)}</span> : null}
    </>
  );
  return (
    <div className="grid grid-cols-3 gap-3 sm:gap-4 xl:grid-cols-[2fr_1fr_1fr_1fr]">
      <Card className="col-span-3 flex flex-col gap-4 p-6 xl:col-span-1">
        <p className={`label-caps ${muted}`}>
          {monthName} so far · day {mtd.dayOfMonth} of {mtd.daysInMonth}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="figure text-figure-xl text-dark dark:text-white">{formatCurrency(mtd.spent)}</p>
          {previous.hasData ? (
            <DeltaBadge value={mtd.change} previous={previous.spentSameDay} suffix={`vs 1–${formatDay(previous.sameDay)}`} />
          ) : null}
        </div>
        {waiting.count > 0 ? (
          <p className="-mt-2 text-xs text-primary">{waitingForReview(formatCurrency(waiting.amountOut), false)}</p>
        ) : null}
        <CompositionBar rows={mtd.categories.map((c) => ({ key: c.key, name: c.name, color: c.color, value: c.spent }))} />
      </Card>
      <StatCard
        label="Today"
        value={formatCurrency(mtd.todaySpent)}
        empty={mtd.todaySpent ? null : "Nothing yet today"}
        sub={sub(formatDay(mtd.today, "EEE d MMM"), waiting.today)}
      />
      <StatCard
        label="This week"
        value={formatCurrency(mtd.weekSpent)}
        empty={mtd.weekSpent ? null : "Nothing yet this week"}
        sub={sub(`Since ${formatDay(mtd.weekStart, "EEE d MMM")}`, waiting.week)}
      />
      <StatCard
        label="Income so far"
        value={formatCurrency(mtd.income)}
        tone="good"
        empty={mtd.income ? null : "No income yet"}
        sub={`In ${monthName}`}
      />
    </div>
  );
}

// ---------------------------------------------------------------- today's cards (variant 0)

function TodayStrip({ data }: { data: DailyOverviewData }) {
  const month = formatMonth(data.monthToDate.month, "MMM");
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      {(data.monthToDate.accounts ?? []).map((account) => (
        <SolidCard key={account.key} color={account.color} className="py-2.5 sm:py-3">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-semibold">{account.name}</p>
            <span className="shrink-0 text-xs font-medium" style={{ color: FILL_INK_SOFT }}>
              {month}
            </span>
          </div>
          <p className="figure mt-1 text-lg font-semibold sm:text-xl">{formatCurrency(account.spent)}</p>
        </SolidCard>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the new cards

/**
 * How a variant colours one card. Colours that differ by theme come as
 * [light, dark] and are set as CSS variables, so hover and dark mode stay in
 * Tailwind classes.
 */
type Look = {
  card: string;
  vars: Record<string, string>;
  /** A 3px edge in the account colour (variant C). */
  edge?: boolean;
  icon: { background: string; color: string };
  name: string;
  sub: string;
  amount: string;
  waiting: string;
  footer: string;
  chevron: string;
  track: string;
  bar: string;
};

const lookOf = (variant: number, color: string): Look => {
  if (variant === 1) {
    const light = softTint(color, SURFACE.light, false);
    const dark = softTint(color, SURFACE.dark, true);
    return {
      card:
        "border bg-[var(--bg)] border-[var(--bd)] hover:bg-[var(--bg-hover)] hover:border-[var(--c)] dark:bg-[var(--bg-d)] dark:border-[var(--bd-d)] dark:hover:bg-[var(--bg-hover-d)] dark:hover:border-[var(--c)]",
      vars: {
        "--c": color,
        "--bg": light.background,
        "--bg-hover": light.hover,
        "--bd": light.border,
        "--bg-d": dark.background,
        "--bg-hover-d": dark.hover,
        "--bd-d": dark.border,
        "--track": light.track,
        "--track-d": dark.track,
      },
      icon: { background: iconFill(color), color: "#FFFFFF" },
      name: muted,
      sub: faint,
      amount: "text-dark dark:text-white",
      waiting: "text-primary",
      footer: muted,
      chevron: "text-gray-5 group-hover:text-dark dark:text-gray-6 dark:group-hover:text-white",
      track: "bg-[var(--track)] dark:bg-[var(--track-d)]",
      bar: "bg-[var(--c)]",
    };
  }
  if (variant === 2) {
    return {
      card: "border border-transparent bg-[var(--fill)] hover:bg-[var(--fill-hover)] dark:bg-[var(--fill-d)] dark:hover:bg-[var(--fill-hover-d)]",
      vars: {
        "--c": color,
        "--fill": quietFill(color, 0.03),
        "--fill-hover": quietFill(color, 0.07),
        "--fill-d": quietFill(color),
        "--fill-hover-d": quietFill(color, 0.04),
      },
      icon: { background: "rgba(255, 255, 255, 0.14)", color: "#FFFFFF" },
      name: "text-white/80",
      sub: "text-white/60",
      amount: "text-white",
      waiting: "text-white",
      footer: "text-white/70",
      chevron: "text-white/60 group-hover:text-white",
      track: "bg-white/15",
      bar: "bg-white/85",
    };
  }
  return {
    card: "border border-stroke bg-white hover:border-[var(--c)] dark:border-stroke-dark dark:bg-gray-dark dark:hover:border-[var(--c)]",
    vars: { "--c": color },
    edge: true,
    icon: { background: iconFill(color), color: "#FFFFFF" },
    name: muted,
    sub: faint,
    amount: "text-dark dark:text-white",
    waiting: "text-primary",
    footer: muted,
    chevron: "text-gray-5 group-hover:text-dark dark:text-gray-6 dark:group-hover:text-white",
    track: "bg-gray-3 dark:bg-dark-3",
    bar: "bg-[var(--c)]",
  };
};

function AccountIcon({ kind, look, size }: { kind: AccountKind; look: Look; size: number }) {
  const Icon = KIND_ICON[kind];
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, backgroundColor: look.icon.background, color: look.icon.color }}
    >
      <Icon className={size < 28 ? "size-3.5" : "size-4"} strokeWidth={2} />
    </span>
  );
}

/**
 * One account: the icon, name and card digits, the month's figure, what's
 * waiting for review, its share of the month and when its statement closes.
 * A link-styled card (it will open Transactions for the account and month).
 */
function AccountTile({ card, variant, phone, monthName }: { card: AccountCardModel; variant: number; phone: boolean; monthName: string }) {
  const look = lookOf(variant, card.color);
  const sub = card.last4 ? `·· ${card.last4}` : KIND_LABEL[card.kind];
  return (
    <a
      href={`#${card.key}`}
      onClick={(event) => event.preventDefault()}
      aria-label={`${card.name}: ${formatCurrency(card.spent)} in ${monthName}`}
      className={cn(
        "group relative flex min-w-0 flex-col overflow-hidden rounded-xl shadow-card transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        phone ? "snap-start p-3" : "p-4",
        look.card,
      )}
      style={look.vars as CSSProperties}
    >
      {look.edge ? <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-[var(--c)]" /> : null}
      <div className={cn("flex items-center", phone ? "gap-2" : "gap-2.5")}>
        <AccountIcon kind={card.kind} look={look} size={phone ? 24 : 32} />
        <div className="min-w-0 flex-1 leading-tight">
          <p className={cn("truncate text-xs font-medium", look.name)} title={card.name}>
            {card.name}
          </p>
          <p className={cn("mt-0.5 truncate text-xs", look.sub, card.last4 && "figure tracking-wide")}>{sub}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className={cn("figure font-semibold leading-none", phone ? "text-xl" : "text-[22px]", look.amount)}>
          {formatCurrency(card.spent)}
        </p>
        <ChevronRight className={cn("size-4 shrink-0 transition-transform group-hover:translate-x-0.5", look.chevron)} />
      </div>
      <p className={cn("mt-1.5 h-4 truncate text-xs", look.waiting, variant === 2 && "font-medium")}>
        {card.waiting > 0 ? waitingForReview(formatCurrency(card.waiting), phone) : ""}
      </p>
      <div className="mt-3 flex items-center gap-2" title={`${sharePercent(card.share)} of ${monthName}'s spending`}>
        <div className={cn("h-1.5 flex-1 overflow-hidden rounded-full", look.track)}>
          <div className={cn("h-full rounded-full", look.bar)} style={{ width: `${Math.max(card.share * 100, 2)}%` }} />
        </div>
        <span className={cn("figure w-8 shrink-0 text-right text-xs", look.footer)}>{sharePercent(card.share)}</span>
      </div>
      <div className={cn("mt-auto space-y-0.5 pt-2.5 text-xs", look.footer)}>
        {card.includes ? (
          <p className="truncate">
            incl. {card.includes.name} {formatCurrency(card.includes.amount)}
          </p>
        ) : null}
        <p className="truncate">{card.closes ? (phone ? card.closes.replace("Statement closes", "Closes") : card.closes) : "No statement yet"}</p>
      </div>
    </a>
  );
}

/**
 * The accounts in one row: as many equal columns as accounts, never under
 * 196 px, scrolling sideways when they don't fit. On a phone, a sideways
 * scroller of fixed-width cards that snap, the next one peeking in.
 */
function AccountRow({ cards, variant, phone, monthName }: { cards: AccountCardModel[]; variant: number; phone: boolean; monthName: string }) {
  return (
    <div
      className={cn(
        "no-scrollbar grid grid-flow-col overflow-x-auto",
        phone ? "-mx-4 auto-cols-[162px] snap-x snap-mandatory scroll-px-4 gap-2.5 px-4 py-1" : "-m-1 auto-cols-[minmax(196px,1fr)] gap-4 p-1",
      )}
    >
      {cards.map((card) => (
        <AccountTile key={card.key} card={card} variant={variant} phone={phone} monthName={monthName} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- page

function Switcher({ variant, dark, phone, fold }: { variant: number; dark: boolean; phone: boolean; fold: boolean }) {
  const href = (next: Partial<{ variant: number; dark: boolean; phone: boolean; fold: boolean }>) => {
    const v = { variant, dark, phone, fold, ...next };
    const query = new URLSearchParams({ variant: String(v.variant) });
    if (v.dark) query.set("theme", "dark");
    if (v.phone) query.set("width", "phone");
    if (v.fold) query.set("simplygo", "fold");
    return `/dev/account-cards?${query.toString()}`;
  };
  const item = (label: string, active: boolean, to: string) => (
    <Link key={label} href={to} className={active ? "font-semibold text-primary" : `${muted} hover:text-dark dark:hover:text-white`}>
      {label}
    </Link>
  );
  const sep = (key: string) => (
    <span key={key} aria-hidden className="text-gray-4 dark:text-dark-3">
      |
    </span>
  );
  return (
    <nav className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {CARD_VARIANTS.map((name, index) => item(name, index === variant, href({ variant: index })))}
      {sep("s1")}
      {item("Light", !dark, href({ dark: false }))}
      {item("Dark", dark, href({ dark: true }))}
      {sep("s2")}
      {item("Desktop", !phone, href({ phone: false }))}
      {item("Phone", phone, href({ phone: true }))}
      {sep("s3")}
      {item("SimplyGo apart", !fold, href({ fold: false }))}
      {item("SimplyGo in UOB", fold, href({ fold: true }))}
    </nav>
  );
}

/**
 * The dashboard's top at a 1440 px window (1110 px beside the sidebar) or a
 * 390 px phone: the hero cards, then the account cards in the chosen look.
 */
export function AccountCardMockups({
  data,
  accounts,
  waiting,
  variant,
  dark,
  phone,
  foldSimplyGo,
}: {
  data: DailyOverviewData;
  accounts: Account[];
  waiting: WaitingEntry[];
  variant: number;
  dark: boolean;
  phone: boolean;
  foldSimplyGo: boolean;
}) {
  const setTheme = useThemeStore((s) => s.setTheme);
  useEffect(() => setTheme(dark ? "dark" : "light"), [dark, setTheme]);
  const index = Math.min(Math.max(variant, 0), CARD_VARIANTS.length - 1);
  const cards = buildAccountCards(data.monthToDate, accounts, waiting, { foldSimplyGo });
  const monthName = formatMonth(data.monthToDate.month, "MMMM");
  let strip: ReactNode;
  if (index === 0) strip = <TodayStrip data={data} />;
  else strip = <AccountRow cards={cards} variant={index} phone={phone} monthName={monthName} />;
  return (
    <div className="min-h-screen bg-gray-2 py-6 dark:bg-dark-bg">
      <div className={cn("mx-auto", phone ? "w-[390px] px-4" : "w-[1110px]")}>
        <Switcher variant={index} dark={dark} phone={phone} fold={foldSimplyGo} />
        <div id="mock" className="flex flex-col gap-6">
          <Hero data={data} />
          {strip}
        </div>
      </div>
    </div>
  );
}
