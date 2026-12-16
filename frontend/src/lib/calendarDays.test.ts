import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accountChipText,
  dayNet,
  dayParts,
  dayTotalText,
  plainMoney,
  rowStripe,
  shortAccountName,
} from "../../shared/calendarDays";
import { deepFill, UNCATEGORIZED_COLOR } from "../../shared/tint";

describe("calendar days", () => {
  it("splits a day into the date block's parts, with the year only when it isn't this year", () => {
    assert.deepEqual(dayParts("2026-12-15", 2026), { day: "15", weekday: "Tue", month: "Dec", year: null });
    assert.deepEqual(dayParts("2025-01-03T00:00:00.000Z", 2026), { day: "3", weekday: "Fri", month: "Jan", year: 2025 });
  });

  it("nets the day, leaving out internal transfers and mixed currencies", () => {
    assert.deepEqual(
      dayNet([
        { amountOut: 12.4 },
        { amountIn: "23.40" },
        { amountOut: 500, linkage: { type: "internal" } },
      ]),
      { net: 11, currency: "SGD" },
    );
    assert.equal(dayNet([{ amountOut: 500, linkage: { type: "internal" } }]), null);
    assert.equal(dayNet([{ amountOut: 1 }, { amountOut: 2, currency: "USD" }]), null);
  });

  it("writes amounts plainly in SGD and with the code otherwise", () => {
    assert.equal(plainMoney(5850), "5,850.00");
    assert.equal(plainMoney(-20, "USD"), "USD 20.00");
    assert.equal(plainMoney(1200, "JPY"), "JPY 1,200");
    assert.equal(dayTotalText({ net: -39, currency: "SGD" }), "−39.00");
    assert.equal(dayTotalText({ net: 23.4, currency: "SGD" }), "+23.40");
    assert.equal(dayTotalText({ net: 0, currency: "SGD" }), "0.00");
  });

  it("shortens account names for the chip", () => {
    assert.equal(shortAccountName("SimplyGo (UOB Credit Card)"), "SimplyGo");
    assert.equal(shortAccountName("Maribank Credit Card"), "Maribank");
    assert.equal(shortAccountName("ePOSBKids Account"), "ePOSBKids");
    assert.equal(shortAccountName("Citi Cash Back+"), "Citi Cash Back+");
    assert.equal(shortAccountName("Account"), "Account");
    assert.equal(accountChipText("UOB Credit Card", { last4: "4265" }), "UOB 4265");
    assert.equal(accountChipText("Paylah", null), "Paylah");
    assert.equal(accountChipText(null), null);
  });

  it("colours the stripe like the solid category tiles, grey without a category", () => {
    assert.equal(rowStripe({ color: "#f59e0b" }), deepFill("#f59e0b"));
    assert.equal(rowStripe(null), deepFill(UNCATEGORIZED_COLOR));
  });
});
