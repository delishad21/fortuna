import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TIME_ZONE,
  cleanTimeZonePreference,
  dayKeyIn,
  effectiveTimeZone,
  formatDateTimeIn,
  formatDayIn,
  formatTimeIn,
  isTimeZone,
  matchesTimeZone,
  offsetLabel,
  requestTimeZone,
  timeZoneSettingsChange,
  timeZoneLabel,
  timeZoneOptions,
  todayIn,
} from "../../shared/timezone";

// 23:30 UTC on 16 Dec: 07:30 on 17 Dec in Singapore, 18:30 on 16 Dec in New York.
const lateUtc = "2026-12-16T23:30:00.000Z";

test("a moment is shown as its day in the zone, the same wherever it runs", () => {
  assert.equal(dayKeyIn(lateUtc, "Asia/Singapore"), "2026-12-17");
  assert.equal(dayKeyIn(lateUtc, "America/New_York"), "2026-12-16");
  assert.equal(dayKeyIn(new Date(lateUtc), "UTC"), "2026-12-16");
  assert.equal(formatDayIn(lateUtc, "Asia/Singapore"), "17 Dec 2026");
  assert.equal(formatDayIn(lateUtc, "America/New_York"), "16 Dec 2026");
  assert.equal(formatDayIn(lateUtc, "Asia/Singapore", false), "17 Dec");
  assert.equal(formatDayIn(Date.parse(lateUtc), "Asia/Singapore"), "17 Dec 2026");
});

test("the year shows only when it isn't this year there", () => {
  const now = new Date("2026-12-20T00:00:00.000Z");
  assert.equal(formatDayIn(lateUtc, "Asia/Singapore", "auto", now), "17 Dec");
  // New Year's Eve in New York is already 1 Jan 2027 in Singapore.
  const newYear = "2027-01-01T03:00:00.000Z";
  assert.equal(formatDayIn(newYear, "America/New_York", "auto", now), "31 Dec");
  assert.equal(formatDayIn(newYear, "Asia/Singapore", "auto", now), "1 Jan 2027");
});

test("times are 24-hour in the zone", () => {
  assert.equal(formatTimeIn(lateUtc, "Asia/Singapore"), "07:30");
  assert.equal(formatTimeIn(lateUtc, "America/New_York"), "18:30");
  assert.equal(formatTimeIn("2026-12-16T16:05:00.000Z", "Asia/Singapore"), "00:05");
  assert.equal(formatDateTimeIn(lateUtc, "Asia/Singapore", false), "17 Dec, 07:30");
  assert.equal(formatDateTimeIn(lateUtc, "Asia/Kolkata"), "17 Dec 2026, 05:00");
});

test("today is the zone's date", () => {
  const now = new Date(lateUtc);
  assert.equal(todayIn("Asia/Singapore", now), "2026-12-17");
  assert.equal(todayIn("America/New_York", now), "2026-12-16");
});

test("nothing, or not a date, stays as it is", () => {
  assert.equal(formatDayIn(null, "Asia/Singapore"), "");
  assert.equal(formatDayIn("soon", "Asia/Singapore"), "soon");
  assert.equal(formatTimeIn(undefined, "Asia/Singapore"), "");
  assert.equal(dayKeyIn("", "Asia/Singapore"), "");
});

test("the zone used: the chosen one, Singapore by default, or the device's when following it", () => {
  assert.equal(DEFAULT_TIME_ZONE, "Asia/Singapore");
  assert.equal(effectiveTimeZone(null, "Europe/London"), "Asia/Singapore");
  assert.equal(effectiveTimeZone({ timezone: "America/New_York", useDevice: false }, "Europe/London"), "America/New_York");
  assert.equal(effectiveTimeZone({ timezone: "America/New_York", useDevice: true }, "Europe/London"), "Europe/London");
  assert.equal(effectiveTimeZone({ timezone: "Nowhere/Else" }, "Europe/London"), "Asia/Singapore");
  assert.deepEqual(cleanTimeZonePreference({ timezone: "Nowhere/Else", useDevice: "yes" }), {
    timezone: "Asia/Singapore",
    useDevice: false,
  });
  assert.equal(isTimeZone("Asia/Singapore"), true);
  assert.equal(isTimeZone("Asia/Nowhere"), false);
  assert.equal(isTimeZone(""), false);
});

test("following the device: each request uses the zone its device sent, the saved one otherwise", () => {
  const following = { timezone: "Asia/Singapore", useDevice: true };
  // Two devices following their own zone see their own "today" at the same moment.
  assert.equal(requestTimeZone(following, "Europe/London"), "Europe/London");
  assert.equal(requestTimeZone(following, "America/New_York"), "America/New_York");
  assert.equal(todayIn(requestTimeZone(following, "Asia/Singapore"), new Date(lateUtc)), "2026-12-17");
  assert.equal(todayIn(requestTimeZone(following, "America/New_York"), new Date(lateUtc)), "2026-12-16");
  // No device behind the request (a scheduled job) or an unknown zone: the saved zone, never the host's.
  assert.equal(requestTimeZone(following, null), "Asia/Singapore");
  assert.equal(requestTimeZone(following, "Nowhere/Else"), "Asia/Singapore");
  // Not following: the device's zone is ignored.
  assert.equal(requestTimeZone({ timezone: "America/New_York", useDevice: false }, "Europe/London"), "America/New_York");
  assert.equal(requestTimeZone(null, "Europe/London"), "Asia/Singapore");
});

test("only a zone picked by hand is saved; following the device never overwrites it", () => {
  assert.deepEqual(timeZoneSettingsChange({ timezone: "Europe/London" }), { timezone: "Europe/London" });
  assert.deepEqual(timeZoneSettingsChange({ useDevice: true }), { useDeviceTimezone: true });
  assert.deepEqual(timeZoneSettingsChange({ useDevice: false }), { useDeviceTimezone: false });
  // Older builds sent the device's zone with the switch on; it isn't kept.
  assert.deepEqual(timeZoneSettingsChange({ timezone: "America/New_York", useDevice: true }), { useDeviceTimezone: true });
  assert.deepEqual(timeZoneSettingsChange({ timezone: "Europe/London", useDevice: false }), {
    timezone: "Europe/London",
    useDeviceTimezone: false,
  });
  assert.throws(() => timeZoneSettingsChange({ timezone: "Nowhere/Else" }), /Choose a time zone/);
});

test("the picker lists zones with their offset and finds them by city or offset", () => {
  const at = new Date("2026-12-17T00:00:00.000Z");
  assert.equal(offsetLabel("Asia/Singapore", at), "GMT+8");
  assert.equal(offsetLabel("America/New_York", at), "GMT-5");
  assert.equal(offsetLabel("Asia/Kolkata", at), "GMT+5:30");
  assert.equal(offsetLabel("UTC", at), "GMT");
  assert.equal(timeZoneLabel("Asia/Singapore", at), "Singapore (Asia) · GMT+8");
  assert.equal(timeZoneLabel("America/Argentina/Buenos_Aires", at), "Buenos Aires (America) · GMT-3");
  const options = timeZoneOptions(at);
  const singapore = options.find((option) => option.value === "Asia/Singapore");
  assert.ok(singapore);
  assert.ok(options.some((option) => option.value === "UTC"));
  assert.ok(matchesTimeZone(singapore, "sing"));
  assert.ok(matchesTimeZone(singapore, "GMT+8"));
  assert.ok(!matchesTimeZone(singapore, "york"));
  assert.ok(matchesTimeZone({ value: "America/New_York", label: timeZoneLabel("America/New_York", at) }, "new york"));
});
