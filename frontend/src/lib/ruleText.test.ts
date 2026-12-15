import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anyRulesCompete,
  learnedState,
  learnedSummary,
  moveItem,
  reorderedSortOrders,
  ruleSentence,
  rulesCompete,
} from "./ruleText";

const base = {
  enabled: true,
  matchType: "description_contains" as const,
  matchValue: "GRAB",
  caseSensitive: false,
  accountId: null,
  cardId: null,
  account: null,
  accountIdentifier: null,
  card: null,
  setCategoryName: "Transport",
  setLabel: null,
  markInternal: false,
  amountMin: null,
  amountMax: null,
};

test("a rule reads as one sentence with its account and card", () => {
  assert.equal(
    ruleSentence({ ...base, account: { id: "a", name: "UOB One Card" }, card: { id: "c", last4: "4591" } }),
    "UOB One Card ••4591: GRAB → Transport",
  );
  assert.equal(ruleSentence(base), "GRAB → Transport");
});

test("internal wins over a category, and labels and amounts are said plainly", () => {
  assert.equal(
    ruleSentence({ ...base, matchValue: "BUS/MRT", markInternal: true, setCategoryName: "Transport" }),
    "BUS/MRT → Internal",
  );
  assert.equal(
    ruleSentence({ ...base, matchValue: "SALARY", setCategoryName: "Income", setLabel: "Salary", amountMin: 1000 }),
    "SALARY, $1000 or more → Income, label “Salary”",
  );
  assert.equal(
    ruleSentence({ ...base, matchType: "always", setCategoryName: null, account: { id: "a", name: "Citi" } }),
    "Citi: Everything → no change",
  );
});

test("rules compete only when they can match the same entry and set the same thing", () => {
  assert.equal(rulesCompete(base, { ...base, matchValue: "grab*ride" }), true);
  assert.equal(rulesCompete(base, { ...base, matchValue: "NETFLIX" }), false);
  assert.equal(rulesCompete(base, { ...base, setCategoryName: null, setLabel: "Grab" }), false);
  assert.equal(rulesCompete(base, { ...base, cardId: "c1" }), true);
  assert.equal(rulesCompete({ ...base, cardId: "c1" }, { ...base, cardId: "c2" }), false);
  assert.equal(rulesCompete({ ...base, amountMax: 10 }, { ...base, amountMin: 20 }), false);
  assert.equal(rulesCompete(base, { ...base, enabled: false }), false);
  assert.equal(rulesCompete(base, { ...base, matchType: "always", matchValue: null, markInternal: true }), true);
  assert.equal(anyRulesCompete([base, { ...base, matchValue: "NETFLIX" }]), false);
});

test("reordering gives new sort orders only to the rules that moved", () => {
  const rules = [
    { id: "a", sortOrder: 10 },
    { id: "b", sortOrder: 20 },
    { id: "c", sortOrder: 30 },
  ];
  assert.deepEqual(reorderedSortOrders(moveItem(rules, 2, 0)), [
    { id: "c", sortOrder: 10 },
    { id: "a", sortOrder: 20 },
    { id: "b", sortOrder: 30 },
  ]);
  assert.deepEqual(reorderedSortOrders(rules), []);
  assert.equal(moveItem(rules, 0, 5), rules);
});

test("learned patterns get plain states", () => {
  assert.equal(learnedState({ status: "auto_apply", conflictCount: 2 }), "auto");
  assert.equal(learnedState({ status: "disabled", conflictCount: 2 }), "conflicts");
  assert.equal(learnedState({ status: "disabled", conflictCount: 0 }), "off");
  assert.equal(learnedState({ status: "unresolved", conflictCount: 0 }), "unclear");
  assert.equal(
    learnedSummary([
      { status: "auto_apply", conflictCount: 0 },
      { status: "auto_apply", conflictCount: 0 },
      { status: "disabled", conflictCount: 1 },
      { status: "unresolved", conflictCount: 0 },
      { status: "disabled", conflictCount: 0 },
    ]),
    "2 used automatically, 2 not trusted",
  );
  assert.equal(learnedSummary([]), "Nothing learned yet");
});
