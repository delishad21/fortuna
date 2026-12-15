/**
 * Dates as both apps show them: "28 Nov 2026" (d MMM yyyy), or "28 Nov"
 * without the year. A "YYYY-MM-DD…" string is read as that calendar day, so
 * the day doesn't shift with the time zone.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const parts = (value: string | Date): [number, number, number] | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : [value.getFullYear(), value.getMonth(), value.getDate()];
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (m) return [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : [d.getFullYear(), d.getMonth(), d.getDate()];
};

/** "28 Nov 2026", or "28 Nov" with withYear false; "" for nothing, and the text itself when it isn't a date. */
export function formatDay(value: string | Date | null | undefined, withYear = true): string {
  if (value == null || value === "") return "";
  const p = parts(value);
  if (!p) return String(value);
  const [year, month, day] = p;
  return `${day} ${MONTHS[month]}${withYear ? ` ${year}` : ""}`;
}

/** "28 Nov – 6 Dec 2026", or "28 Dec 2026 – 3 Jan 2027" across a year. */
export function formatDayRange(from: string | Date | null | undefined, to: string | Date | null | undefined): string {
  if (!from) return formatDay(to);
  if (!to) return formatDay(from);
  const a = parts(from);
  const b = parts(to);
  const sameYear = a && b && a[0] === b[0];
  return `${formatDay(from, !sameYear)} – ${formatDay(to)}`;
}

/** "Nov 2026" from "2026-11" or a date. */
export function formatMonthShort(value: string | Date | null | undefined): string {
  if (value == null || value === "") return "";
  const text = value instanceof Date ? "" : String(value);
  const m = /^(\d{4})-(\d{2})/.exec(text);
  const p = m ? [Number(m[1]), Number(m[2]) - 1] : parts(value);
  if (!p) return text;
  return `${MONTHS[p[1]]} ${p[0]}`;
}
