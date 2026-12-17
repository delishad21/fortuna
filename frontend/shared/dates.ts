/**
 * Dates as both apps show them: "28 Nov 2026" (d MMM yyyy), or "28 Nov"
 * without the year. These are calendar days (transaction, statement and trip
 * dates, stored as midnight UTC): a "YYYY-MM-DD…" string is read as that day
 * and a Date by its UTC day, so the day is the same on the server, in every
 * browser and on the phone. For a moment in time (when something was
 * staged, synced or expires) use formatDayIn in timezone.ts with the user's
 * zone.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const parts = (value: string | Date): [number, number, number] | null => {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : [value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()];
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (m) return [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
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
