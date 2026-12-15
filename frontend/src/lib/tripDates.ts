const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A trip date as "d MMM yyyy" ("28 Nov 2026"), or "d MMM" without the year.
 * Reads the calendar day from ISO strings so the day doesn't shift with the time zone.
 */
export function formatTripDay(value: string | Date | null | undefined, withYear = true): string {
  if (!value) return "";
  const text = value instanceof Date ? "" : String(value);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const [year, month, day] = m
    ? [Number(m[1]), Number(m[2]) - 1, Number(m[3])]
    : (() => {
        const d = value instanceof Date ? value : new Date(text);
        return [d.getFullYear(), d.getMonth(), d.getDate()];
      })();
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return text;
  return `${day} ${MONTHS[month]}${withYear ? ` ${year}` : ""}`;
}

/** "28 Nov – 6 Dec 2026", "28 Dec 2026 – 3 Jan 2027", or "28 Nov 2026 · Ongoing". */
export function formatTripRange(trip: { startDate: string; endDate?: string | null }): string {
  if (!trip.endDate) return `${formatTripDay(trip.startDate)} · Ongoing`;
  const sameYear = trip.startDate.slice(0, 4) === trip.endDate.slice(0, 4);
  return `${formatTripDay(trip.startDate, !sameYear)} – ${formatTripDay(trip.endDate)}`;
}
