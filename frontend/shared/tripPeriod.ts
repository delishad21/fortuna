// Statements use calendar dates. Keep the day printed by the parser, even on
// a phone in a different time zone.
export function inTripPeriod(date: string, trip: { startDate: string; endDate?: string | null }) {
  const day = date.slice(0, 10);
  return day >= trip.startDate.slice(0, 10) && (!trip.endDate || day <= trip.endDate.slice(0, 10));
}
