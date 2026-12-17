/**
 * Design exploration for the dashboard's account cards (web and phone): the
 * month's spending per account from the daily overview, joined with each
 * account's card and statement cycle (the accounts API) and its entries still
 * to review (the review queue). Only the dev mockups use this; the live
 * dashboard is unchanged.
 */

import { contrastRatio, deepFill, FILL_INK } from "../tint";

/** monthToDate from the daily overview, as much as the cards need. */
export type MonthAccounts = {
  month: string;
  today: string;
  spent: number;
  accounts?: Array<{ key: string; name: string; color: string; spent: number; transactionCount: number }>;
};

/** An account from the accounts API, as much as the cards need. */
export type AccountFacts = {
  id: string;
  name: string;
  type: string;
  cards: Array<{ last4: string }>;
  statementCycle?: { nextClosing: string } | null;
};

/** An entry from the review queue. */
export type WaitingEntry = { accountId: string | null; amountOut: number | string | null; date: string };

export type AccountKind = "card" | "bank" | "wallet" | "transit";

export type AccountCardModel = {
  key: string;
  name: string;
  color: string;
  kind: AccountKind;
  spent: number;
  /** Share of the month's spending, 0–1. */
  share: number;
  last4: string | null;
  /** "Statement closes ~6 Jan", when the next closing is known and not past. */
  closes: string | null;
  /** Spending still to review this month on the account. */
  waiting: number;
  /** "incl. SimplyGo $13.59": another account's spending folded into this one. */
  includes: { name: string; amount: number } | null;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayMonth = (value: string) => {
  const [, month, day] = value.slice(0, 10).split("-").map(Number);
  return `${day} ${MONTHS[month - 1]}`;
};

/** "SimplyGo (UOB Credit Card)" → "UOB Credit Card": a SimplyGo account named after the card it charges. */
const simplyGoParent = (name: string) => name.match(/^SimplyGo \((.+)\)$/)?.[1] ?? null;

const kindOf = (name: string, type: string | undefined): AccountKind =>
  /simplygo/i.test(name) ? "transit" : type === "credit_card" ? "card" : type === "savings" || type === "current" ? "bank" : "wallet";

/**
 * One card per account with spending this month, largest first (as the
 * dashboard). The SimplyGo account is its own account in Fortuna, so its
 * spending is not in its card's account; `foldSimplyGo` adds it there and
 * says so ("incl. SimplyGo $13.59"); otherwise it stays a card of its own,
 * named "SimplyGo on UOB".
 */
export function buildAccountCards(
  month: MonthAccounts,
  accounts: AccountFacts[],
  waiting: WaitingEntry[],
  { foldSimplyGo = false }: { foldSimplyGo?: boolean } = {},
): AccountCardModel[] {
  const facts = new Map(accounts.map((a) => [a.id, a]));
  const byName = new Map(accounts.map((a) => [a.name, a]));
  const monthStart = `${month.month}-01`;
  const waitingBy = new Map<string, number>();
  for (const entry of waiting) {
    if (!entry.accountId || entry.date.slice(0, 10) < monthStart || entry.date.slice(0, 10) > month.today) continue;
    waitingBy.set(entry.accountId, (waitingBy.get(entry.accountId) ?? 0) + (Number(entry.amountOut) || 0));
  }
  const total = month.spent || (month.accounts ?? []).reduce((sum, a) => sum + a.spent, 0) || 1;

  let cards: AccountCardModel[] = (month.accounts ?? []).map((a) => {
    const fact = facts.get(a.key);
    const next = fact?.statementCycle?.nextClosing;
    const parent = simplyGoParent(a.name);
    const parentFact = parent ? byName.get(parent) : undefined;
    const last4 = fact?.cards[0]?.last4 ?? parentFact?.cards[0]?.last4 ?? null;
    return {
      key: a.key,
      name: parent ? `SimplyGo on ${parent.split(" ")[0]}` : a.name,
      color: a.color,
      kind: kindOf(a.name, fact?.type),
      spent: a.spent,
      share: a.spent / total,
      last4,
      closes: next && next >= month.today ? `Statement closes ~${dayMonth(next)}` : null,
      waiting: Math.round((waitingBy.get(a.key) ?? 0) * 100) / 100,
      includes: null,
    };
  });

  if (foldSimplyGo) {
    for (const a of month.accounts ?? []) {
      const parent = simplyGoParent(a.name);
      const target = parent ? cards.find((c) => c.name === parent) : undefined;
      const own = cards.find((c) => c.key === a.key);
      if (!target || !own) continue;
      target.spent = Math.round((target.spent + own.spent) * 100) / 100;
      target.share = target.spent / total;
      target.waiting = Math.round((target.waiting + own.waiting) * 100) / 100;
      target.includes = { name: "SimplyGo", amount: own.spent };
      cards = cards.filter((c) => c !== own);
    }
    cards.sort((x, y) => y.spent - x.spent);
  }
  return cards;
}

// ---------------------------------------------------------------- colour

const parseHex = (color: string) => {
  const hex = color.trim().replace(/^#/, "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
};
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

/** `color` laid over `base` at `amount` opacity, as an opaque hex (works on both apps). */
export const mixHex = (color: string, base: string, amount: number) => {
  const a = parseHex(color);
  const b = parseHex(base);
  if (!a || !b) return base;
  return toHex(a.map((v, i) => v * amount + b[i] * (1 - amount)));
};

const toHsl = ([r, g, b]: [number, number, number]) => {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255];
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l] as const;
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
  return [h / 6, s, l] as const;
};
const fromHsl = (h: number, s: number, l: number) => {
  const hue = (t: number) => {
    const p = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const q = 2 * l - p;
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return q + (p - q) * 6 * u;
    if (u < 1 / 2) return p;
    if (u < 2 / 3) return q + (p - q) * (2 / 3 - u) * 6;
    return q;
  };
  return toHex((s === 0 ? [l, l, l] : [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)]).map((v) => v * 255));
};

/**
 * Variant B's fill: the account's hue, its saturation cut to about 60% and
 * its lightness lowered (darker colours stay darker, so two blues stay
 * apart), deep enough that white text is well past AA (7:1).
 */
export const quietFill = (color: string, lift = 0) => {
  const rgb = parseHex(color);
  if (!rgb) return color;
  const [h, s, l] = toHsl(rgb);
  let fill = fromHsl(h, Math.min(s * 0.62, 0.6), Math.min(Math.max(l * 0.52, 0.17), 0.3) + lift);
  for (let step = 1; contrastRatio(fill, FILL_INK) < 7 && step < 40; step++)
    fill = fromHsl(h, Math.min(s * 0.62, 0.6), Math.max(0, Math.min(Math.max(l * 0.52, 0.17), 0.3) + lift - step / 200));
  return fill;
};

/** A solid circle in the account's colour with a white icon on it (AA for the icon). */
export const iconFill = (color: string) => deepFill(color);

/**
 * Variant A's colours on a card surface (white, or the dark card colour):
 * the background tint, its hover tint, the border and the bar's track.
 */
export const softTint = (color: string, surface: string, isDark: boolean) => ({
  background: mixHex(color, surface, isDark ? 0.13 : 0.07),
  hover: mixHex(color, surface, isDark ? 0.2 : 0.12),
  border: mixHex(color, surface, isDark ? 0.28 : 0.22),
  track: mixHex(color, surface, isDark ? 0.24 : 0.18),
});

/** "50%"; under 1% reads "<1%". */
export const sharePercent = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);
