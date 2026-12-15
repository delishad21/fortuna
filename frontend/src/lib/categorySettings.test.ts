import assert from "node:assert/strict";
import test from "node:test";
import { categoryEntryCountText, categoryMoveTargets, splitCategoriesForSettings } from "./categorySettings";
import { API_TOKEN_SCOPES, SCOPE_GROUPS, SCOPE_LABELS, isPhoneSession, scopeGroupState, scopeSummary, toggleScopeGroup } from "./apiTokenScopes";

const dining = { id: "d", name: "Dining", transactionCount: 212 };
const flights = { id: "f", name: "Flights", tripOnly: true, tripEntryCount: 3 };
const accommodation = { id: "a", name: "accommodation", tripOnly: true };
const groceries = { id: "g", name: "Groceries" };

test("entry counts read in words", () => {
  assert.equal(categoryEntryCountText(dining), "212 entries");
  assert.equal(categoryEntryCountText({ ...dining, transactionCount: 1 }), "1 entry");
  assert.equal(categoryEntryCountText(flights), "3 trip entries");
  assert.equal(categoryEntryCountText({ ...dining, tripEntryCount: 2 }), "212 entries · 2 on trips");
  assert.equal(categoryEntryCountText(groceries), "No entries");
});

test("main categories come first, trip-only after, each A–Z", () => {
  const { main, tripOnly } = splitCategoriesForSettings([flights, groceries, accommodation, dining]);
  assert.deepEqual(main.map((c) => c.id), ["d", "g"]);
  assert.deepEqual(tripOnly.map((c) => c.id), ["a", "f"]);
});

test("deleting asks where entries go, and never moves ledger entries into a trip-only category", () => {
  const all = [dining, groceries, flights, accommodation];
  const ledger = categoryMoveTargets(all, dining);
  assert.equal(ledger.needsChoice, true);
  assert.deepEqual(ledger.targets.map((c) => c.id), ["g"]);
  assert.equal(ledger.allowNone, true);
  const trip = categoryMoveTargets(all, flights);
  assert.deepEqual(trip.targets.map((c) => c.id), ["d", "g", "a"]);
  assert.equal(trip.allowNone, false);
  assert.equal(categoryMoveTargets(all, groceries).needsChoice, false);
});

test("every token scope sits in exactly one group and has a plain label", () => {
  const grouped = SCOPE_GROUPS.flatMap((group) => group.scopes);
  assert.deepEqual([...grouped].sort(), [...API_TOKEN_SCOPES].sort());
  for (const scope of API_TOKEN_SCOPES) assert.ok(SCOPE_LABELS[scope]);
});

test("scope groups toggle together and summarise in words", () => {
  const entries = SCOPE_GROUPS.find((group) => group.key === "entries")!;
  assert.equal(scopeGroupState(entries, ["transactions:write"]), "some");
  const on = toggleScopeGroup(entries, ["analytics:read"], true);
  assert.deepEqual(on, ["analytics:read", "transactions:write", "transactions:review"]);
  assert.equal(scopeGroupState(entries, on), "all");
  assert.deepEqual(toggleScopeGroup(entries, on, false), ["analytics:read"]);
  assert.equal(scopeSummary(["transactions:write", "analytics:read"]), "Entries (some), Spending totals");
  assert.equal(scopeSummary([]), "No access");
  assert.equal(isPhoneSession({ scopes: ["mobile:session"] }), true);
  assert.equal(isPhoneSession({ scopes: ["analytics:read"] }), false);
});
