import { formatDay, formatDayRange } from "../../shared/dates";

/**
 * A trip date as "d MMM yyyy" ("28 Nov 2026"), or "d MMM" without the year.
 * Reads the calendar day from ISO strings so the day doesn't shift with the time zone.
 */
export const formatTripDay = (value: string | Date | null | undefined, withYear = true): string =>
  formatDay(value, withYear);

/** "28 Nov – 6 Dec 2026", "28 Dec 2026 – 3 Jan 2027", or "28 Nov 2026 · Ongoing". */
export function formatTripRange(trip: { startDate: string; endDate?: string | null }): string {
  if (!trip.endDate) return `${formatDay(trip.startDate)} · Ongoing`;
  return formatDayRange(trip.startDate, trip.endDate);
}
