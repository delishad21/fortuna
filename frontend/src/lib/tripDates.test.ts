import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTripDay, formatTripRange } from "./tripDates";

test("formats trip days as d MMM yyyy from the calendar day", () => {
  assert.equal(formatTripDay("2026-11-28"), "28 Nov 2026");
  assert.equal(formatTripDay("2026-12-06T23:30:00.000Z"), "6 Dec 2026");
  assert.equal(formatTripDay("2026-12-06", false), "6 Dec");
  assert.equal(formatTripDay(null), "");
});

test("drops the first year when a trip stays within one year", () => {
  assert.equal(
    formatTripRange({ startDate: "2026-11-28", endDate: "2026-12-06" }),
    "28 Nov – 6 Dec 2026",
  );
  assert.equal(
    formatTripRange({ startDate: "2026-12-28", endDate: "2027-01-03" }),
    "28 Dec 2026 – 3 Jan 2027",
  );
  assert.equal(formatTripRange({ startDate: "2026-11-28", endDate: null }), "28 Nov 2026 · Ongoing");
});
