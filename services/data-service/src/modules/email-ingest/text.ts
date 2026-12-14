// Small readers shared by the email templates: an alert body as lines of text,
// the value after "Label:", money, Singapore dates and times, the last 4 digits
// of a card or account, and a payee's name. Nothing here knows a bank: what a
// bank's alert looks like lives in its templates (templates.ts, seed-templates.ts).

export const SGT_OFFSET_MS = 8 * 3600 * 1000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  ndash: "–",
  mdash: "—",
  zwnj: "",
  zwj: "",
  shy: "",
};

function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

const BLOCK =
  "br|p|div|tr|td|th|li|table|tbody|thead|h[1-6]|center|hr|ul|ol|dd|dt|section|article|blockquote";

/** One line per cell or paragraph: zero-width characters out, spaces collapsed, blank lines dropped. */
export function tidyLines(text: string) {
  return text
    .replace(/[​‌‍⁠﻿­]/g, "")
    .replace(/ /g, " ")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** An HTML body as plain text, one table cell or paragraph per line. Comments, styles and scripts go. */
export function htmlToText(markup: string) {
  return tidyLines(
    decodeEntities(
      markup
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<(style|script|head|title|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(new RegExp(`<\\/?(?:${BLOCK})\\b[^>]*>`, "gi"), "\n")
        .replace(/<[^>]*>/g, " "),
    ),
  );
}

/** The body to read: text/plain when it has words in it, else the HTML as text. */
export function bodyText(parts: { plain?: string | null; html?: string | null }) {
  if (parts.plain?.trim()) return tidyLines(parts.plain);
  if (parts.html) return htmlToText(parts.html);
  return "";
}

/** The text as one line, for patterns that run across table cells. */
export const flat = (text: string) => text.replace(/\s+/g, " ").trim();

export const clean = (value: string | null | undefined, max = 200) =>
  (value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** The value after "Label:" on its line, or on the next line when the table splits label and value. */
export function field(text: string, labels: string[]) {
  for (const label of labels) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(`(?:^|\\n)[^\\S\\n]*(?:${label})[^\\S\\n]*:[^\\S\\n]*([^\\n]*)(?:\\n([^\\n]*))?`, "i");
    } catch {
      continue;
    }
    const match = pattern.exec(text);
    const value = (match?.[1] || match?.[2] || "").trim();
    if (value) return value;
  }
  return null;
}

const MONEY = /(S\$|[A-Z]{3}|\$)\s?(\d[\d,]*(?:\.\d+)?)/;

/** 'SGD1,887.53', 'S$4.00', 'JPY 1,030', '20.50 SGD' → amount and currency. */
export function money(text: string | null | undefined): { amount: number; currency: string } | null {
  const value = (text ?? "").trim();
  const number = (raw: string) => Math.round(Number(raw.replace(/,/g, "")) * 100) / 100;
  let match = new RegExp(`^${MONEY.source}`).exec(value);
  if (match) {
    const currency = match[1] === "S$" || match[1] === "$" ? "SGD" : match[1];
    const amount = number(match[2]);
    return Number.isFinite(amount) && amount > 0 ? { amount, currency } : null;
  }
  match = /^(\d[\d,]*(?:\.\d+)?)\s?([A-Z]{3})\b/.exec(value);
  if (match) {
    const amount = number(match[1]);
    return Number.isFinite(amount) && amount > 0 ? { amount, currency: match[2] } : null;
  }
  return null;
}

/** Does the text hold an amount with a currency (S$4.50, SGD 12.00, 20.50 USD)? */
export function hasMoney(text: string) {
  return /(?:S\$|\$|\b[A-Z]{3}\s?)\d[\d,]*\.\d{2}\b|\b\d[\d,]*\.\d{2}\s?[A-Z]{3}\b/.test(text);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The email's own date and time in Singapore. */
export function sgtParts(sent: Date) {
  const at = new Date(sent.getTime() + SGT_OFFSET_MS);
  return {
    date: `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`,
    time: `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`,
    year: at.getUTCFullYear(),
  };
}

function validDay(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day;
}

/** Bodies often give day and month only: the year that puts it closest to when the email came. */
function yearNear(day: number, month: number, sent: Date) {
  const sentSgt = sent.getTime() + SGT_OFFSET_MS;
  const base = new Date(sentSgt).getUTCFullYear();
  let best: { year: number; gap: number } | null = null;
  for (const year of [base - 1, base, base + 1]) {
    if (!validDay(year, month, day)) continue;
    const gap = Math.abs(Date.UTC(year, month, day) - sentSgt);
    if (!best || gap < best.gap) best = { year, gap };
  }
  return best?.year ?? base;
}

const fullYear = (raw: string | undefined) => (raw ? (raw.length === 2 ? 2000 + Number(raw) : Number(raw)) : null);

/**
 * '18 Nov 11:57 (SGT)', '08 Nov 2026 21:55 SGT', '25 Nov at 17:47', '29 Oct 26, 8:20PM' → date and time.
 * Times in the alerts are Singapore time. A missing year is the one nearest the email's own date.
 */
export function sgtDateTime(text: string | null | undefined, sent: Date): { date: string; time: string } | null {
  const match =
    /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?(?:\s+(\d{4}|\d{2})(?!:))?,?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?/i.exec(
      text ?? "",
    );
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].toLowerCase());
  if (month < 0) return null;
  const day = Number(match[1]);
  let hour = Number(match[4]);
  const minute = Number(match[5]);
  if (match[6]) hour = (hour % 12) + (match[6].toUpperCase() === "PM" ? 12 : 0);
  const year = fullYear(match[3]) ?? yearNear(day, month, sent);
  if (!validDay(year, month, day) || hour > 23 || minute > 59) return null;
  return { date: `${year}-${pad(month + 1)}-${pad(day)}`, time: `${pad(hour)}:${pad(minute)}` };
}

/** '27/11/26' → '2026-11-27'; '2026-11-27' and '27 Nov [2026]' work too. */
export function dateOnly(text: string | null | undefined, sent: Date) {
  const value = text ?? "";
  let match = /(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (match && validDay(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) return match[0];
  match = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(value);
  if (match) {
    const year = fullYear(match[3])!;
    const month = Number(match[2]) - 1;
    const day = Number(match[1]);
    return validDay(year, month, day) ? `${year}-${pad(month + 1)}-${pad(day)}` : null;
  }
  match = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?(?:\s+(\d{4}))?/.exec(value);
  if (match) {
    const month = MONTHS.indexOf(match[2].toLowerCase());
    if (month < 0) return null;
    const day = Number(match[1]);
    const year = fullYear(match[3]) ?? yearNear(day, month, sent);
    return validDay(year, month, day) ? `${year}-${pad(month + 1)}-${pad(day)}` : null;
  }
  return null;
}

/** '19:17:20', '8:05 PM' → '19:17', '20:05'. */
export function clockTime(text: string | null | undefined) {
  const match = /(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?/i.exec(text ?? "");
  if (!match) return null;
  let hour = Number(match[1]);
  if (match[3]) hour = (hour % 12) + (match[3].toUpperCase() === "PM" ? 12 : 0);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? `${pad(hour)}:${pad(minute)}` : null;
}

/** The last four digits after 'ending', or of a masked number (XXXX-XXXX-XXXX-1234). */
export function last4(text: string | null | undefined) {
  if (!text) return null;
  const match =
    /ending\s+(?:with\s+)?[x*\-\s]*([0-9]{4})\b/i.exec(text) ??
    /(?:X{4}|\*{4})[-\s]?(?:X{4}|\*{4})[-\s]?(?:X{4}|\*{4})[-\s]?(\d{4})/i.exec(text);
  return match?.[1] ?? null;
}

/** 'ONX KHXX LUXX (MOBILE ending 5521)' → the name, and what the bracket said. */
export function payee(text: string) {
  const extra: Record<string, string> = {};
  let name = text;
  const match = /\((MOBILE|UEN|NRIC|A\/C|ACCOUNT|REF)\s+ending\s+([0-9A-Z]{3,5})\)\s*$/i.exec(text);
  if (match) {
    const key = ({ mobile: "mobileLast4", uen: "uenEnding", ref: "refEnding" } as Record<string, string>)[match[1].toLowerCase()] ?? "accountLast4";
    extra[key] = match[2];
    name = text.slice(0, match.index);
  }
  return { name: clean(name), details: Object.keys(extra).length ? extra : null };
}

/** A forwarded alert ('---------- Forwarded message --------- From: Citibank <alerts@…>'): the original sender. */
export function forwardedSender(text: string) {
  const match = /Forwarded message[\s\S]{0,200}?From:\s*[^\n<]*<([^>\s]+@[^>\s]+)>/i.exec(text);
  return match?.[1]?.toLowerCase() ?? null;
}
