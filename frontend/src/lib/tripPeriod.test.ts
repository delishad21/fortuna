import { test } from "node:test";
import assert from "node:assert/strict";
import { inTripPeriod } from "../../shared/tripPeriod";

test("statement rows keep the trip's first and last day and drop home days", () => {
  const trip = { startDate: "2026-09-01T00:00:00.000Z", endDate: "2026-09-05T00:00:00.000Z" };
  assert.deepEqual(
    ["2026-08-31", "2026-09-01T23:59:00", "2026-09-05", "2026-09-06"].map((d) => inTripPeriod(d, trip)),
    [false, true, true, false],
  );
  assert.equal(inTripPeriod("2027-01-01", { startDate: "2026-09-01", endDate: null }), true, "ongoing trip");
});
