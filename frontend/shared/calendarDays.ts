/**
 * The Transactions page's Calendar list, shared by web and mobile: each day
 * as a section with a date block (day number, weekday and month, the day's
 * total), a stripe on every row in its category's colour, and the account as
 * a small solid chip in the account's colour, a faint wash of the category's
 * colour on the row and its name in that colour. Only the Transactions page
 * uses it; other lists keep the shared transaction row.
 */
import { deepFill, readableInk, tintHex, UNCATEGORIZED_COLOR } from "./tint";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "YYYY-MM-DD" of a row's date, read as that calendar day so it doesn't shift with the time zone. */
export const dayKey = (date: string | null | undefined) => String(date || "").slice(0, 10);

/**
 * The date block's parts: 15, "Tue", "Dec", and the year when it isn't
 * `currentYear` (older days say which year they're in).
 */
export function dayParts(key: string, currentYear = new Date().getFullYear()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(key);
  if (!m) return { day: "", weekday: "", month: "", year: null as number | null };
  const [year, month, day] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
  return {
    day: String(day),
    weekday: WEEKDAYS[weekday],
    month: MONTHS[month],
    year: year === currentYear ? null : year,
  };
}

interface DayRow {
  amountIn?: number | string | null;
  amountOut?: number | string | null;
  currency?: string | null;
  displayCurrency?: string | null;
  linkage?: { type?: string | null } | null;
}

/**
 * A day's net, money in less money out, leaving out internal transfers; null
 * when nothing counts or the day mixes currencies.
 */
export function dayNet(rows: DayRow[]) {
  const counted = rows.filter((row) => row.linkage?.type !== "internal");
  const currencies = new Set(counted.map((row) => row.displayCurrency || row.currency || "SGD"));
  if (!counted.length || currencies.size !== 1) return null;
  const net = counted.reduce((sum, row) => sum + Number(row.amountIn || 0) - Number(row.amountOut || 0), 0);
  return { net: Math.round(net * 100) / 100, currency: [...currencies][0] };
}

/** "5,850.00" in SGD; another currency keeps its code: "USD 20.00". */
export function plainMoney(value: number, currency = "SGD") {
  let digits = 2;
  try {
    digits = new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    // An unknown code: two decimals.
  }
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return currency === "SGD" ? text : `${currency} ${text}`;
}

/** The day total under the date block: "−39.00", "+23.40", "0.00". */
export function dayTotalText(total: { net: number; currency: string }) {
  const sign = total.net > 0 ? "+" : total.net < 0 ? "−" : "";
  return `${sign}${plainMoney(total.net, total.currency)}`;
}

/** The row's stripe: its category's colour deepened like the solid category tiles; grey without a category. */
export const rowStripe = (category?: { color?: string | null } | null) => deepFill(category?.color || UNCATEGORIZED_COLOR);

/** The card behind the rows: white in light mode, the dark card in dark mode (web dark-2). */
export const ROW_CARD = { light: "#FFFFFF", dark: "#0F1725" } as const;

/**
 * The category name's colour on the row: its own colour, deepened on the
 * light card and lightened on the dark one just enough to read (4.5:1 in
 * light mode, 6:1 in dark so it stands clear of the grey subtext).
 */
export const categoryInk = (category: { color?: string | null } | null | undefined, isDark: boolean) =>
  readableInk(category?.color || UNCATEGORIZED_COLOR, isDark ? ROW_CARD.dark : ROW_CARD.light, isDark ? 6 : 4.5);

/** The row's background wash: its category's colour, barely there (5% light, 8% dark). */
export const rowWash = (category: { color?: string | null } | null | undefined, isDark: boolean) =>
  tintHex(category?.color || UNCATEGORIZED_COLOR, isDark ? 0.08 : 0.05);

/** Whether the day total is money spent, money in or neither: it's red, green or grey. */
export const dayTone = (total: { net: number } | null) =>
  !total || total.net === 0 ? ("neutral" as const) : total.net < 0 ? ("spent" as const) : ("earned" as const);

/** The bank's text under the row's name, when the name replaced it; null when they're the same. */
export const rowDescription = (row: { label?: string | null; description?: string | null }) => {
  const description = (row.description || "").trim();
  const label = (row.label || "").trim();
  if (!description || !label || label.toLowerCase() === description.toLowerCase()) return null;
  return description;
};

/**
 * An account's name short enough for a chip: without a bracketed note or a
 * trailing "Credit Card" / "Account" ("SimplyGo (UOB Credit Card)" → "SimplyGo",
 * "Maribank Credit Card" → "Maribank").
 */
export function shortAccountName(name: string) {
  const short = name
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+(credit card|debit card|card|account)$/i, "")
    .trim();
  return short || name.trim();
}

/** The chip's text: the short account name and the card's last four ("UOB 4265"), or null without an account. */
export function accountChipText(name: string | null | undefined, card?: { last4?: string | null } | null) {
  if (!name) return null;
  return [shortAccountName(name), card?.last4 || null].filter(Boolean).join(" ");
}

/** The chip's fill: the account's colour deepened so white reads on it. */
export const accountChipFill = (color: string | null | undefined) => deepFill(color || UNCATEGORIZED_COLOR);
