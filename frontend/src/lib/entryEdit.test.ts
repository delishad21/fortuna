import assert from "node:assert/strict";
import test from "node:test";
import { entryEdit } from "./entryEdit";

const ok = (result: ReturnType<typeof entryEdit>) => {
  assert.ok(!("error" in result), "error" in result ? result.error : "");
  return result;
};

test("a date must be a real day", () => {
  assert.deepEqual(ok(entryEdit({}, "date", "2026-12-01T00:00:00Z")).body, { date: "2026-12-01" });
  assert.deepEqual(entryEdit({}, "date", "tomorrow"), { error: "Enter a valid date" });
  assert.deepEqual(entryEdit({}, "date", "2026-13-40"), { error: "Enter a valid date" });
});

test("a description can't be emptied, a label can", () => {
  assert.deepEqual(entryEdit({}, "description", "  "), { error: "A description can't be empty" });
  assert.deepEqual(ok(entryEdit({}, "label", " ")).body, { label: null });
  assert.deepEqual(ok(entryEdit({}, "label", " Dinner ")).body, { label: "Dinner" });
});

test("an entry has one positive amount", () => {
  assert.deepEqual(ok(entryEdit({ amountOut: 10 }, "amountOut", 12.5)).body, { amountOut: 12.5, amountIn: null });
  assert.deepEqual(ok(entryEdit({ amountOut: 10 }, "amountIn", 5)).body, { amountIn: 5, amountOut: null });
  assert.deepEqual(entryEdit({ amountOut: 10 }, "amountOut", undefined), {
    error: "Enter one positive money-in or money-out amount",
  });
  assert.deepEqual(entryEdit({ amountOut: 10 }, "amountOut", -1), { error: "Enter a positive amount" });
});

test("reserved categories are linked, not picked", () => {
  assert.ok("error" in entryEdit({}, "categoryId", "__internal__"));
  assert.deepEqual(ok(entryEdit({}, "categoryId", "")).body, { categoryId: null });
});

test("a form sends only what changed, with the same checks", async () => {
  const { entryPatch } = await import("./entryEdit");
  const now = { date: "2026-12-01", description: "Grab", label: null, categoryId: "c1", accountIdentifier: "DBS", amountIn: null, amountOut: 18.2 };
  assert.deepEqual(entryPatch(now, { ...now, label: "Ride" }), { body: { label: "Ride" }, local: { label: "Ride" } });
  assert.deepEqual(entryPatch(now, { amountOut: "20", amountIn: "" }), {
    body: { amountIn: null, amountOut: 20 },
    local: { amountIn: null, amountOut: 20 },
  });
  assert.deepEqual(entryPatch(now, { amountOut: "5", amountIn: "5" }), { error: "Enter one positive money-in or money-out amount" });
  assert.deepEqual(entryPatch(now, { description: "" }), { error: "A description can't be empty" });
  assert.deepEqual(entryPatch(now, { ...now }), { body: {}, local: {} });
});
