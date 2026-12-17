import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDay, formatDayRange, formatMonthShort } from "../../shared/dates";

test("formats a day as d MMM yyyy from the calendar day", () => {
  assert.equal(formatDay("2026-11-28"), "28 Nov 2026");
  assert.equal(formatDay("2026-12-06T23:30:00.000Z"), "6 Dec 2026");
  assert.equal(formatDay("2026-12-06", false), "6 Dec");
  assert.equal(formatDay(new Date(Date.UTC(2026, 0, 3))), "3 Jan 2026");
  // A Date is read by its UTC day, whatever zone this runs in.
  assert.equal(formatDay(new Date("2026-12-16T23:30:00.000Z")), "16 Dec 2026");
  assert.equal(formatDay(null), "");
  assert.equal(formatDay("soon"), "soon");
});

test("drops the first year of a range within one year", () => {
  assert.equal(formatDayRange("2026-11-28", "2026-12-06"), "28 Nov – 6 Dec 2026");
  assert.equal(formatDayRange("2026-12-28", "2027-01-03"), "28 Dec 2026 – 3 Jan 2027");
  assert.equal(formatDayRange("2026-11-28", null), "28 Nov 2026");
});

test("formats a month as MMM yyyy", () => {
  assert.equal(formatMonthShort("2026-11"), "Nov 2026");
  assert.equal(formatMonthShort(""), "");
});
