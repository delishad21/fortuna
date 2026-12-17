import { test } from "node:test";
import assert from "node:assert/strict";
import {
  flagFromRow,
  groupOwed,
  initialOf,
  owedByKey,
  owedBySuggestions,
  owedSummary,
  reimbursementInput,
  settlesSummary,
  entryTitle,
  looksLikePersonName,
  mergeConfirmText,
  renameDoneText,
  renameProblem,
  suggestionPeople,
  titleForOwedBy,
  withoutPerson,
} from "./reimbursables";

test("full by default, optional amount, note and Owed by", () => {
  assert.deepEqual(reimbursementInput("", ""), { amount: undefined, note: null });
  assert.deepEqual(reimbursementInput("5.20", " Sam "), { amount: 5.2, note: "Sam" });
  for (const amount of ["0", "-1", "11", "0.001", "abc"]) assert.throws(() => reimbursementInput(amount, "", 10));
  // Owed by is optional: empty clears it on one entry, and leaves each as it is on several.
  assert.deepEqual(reimbursementInput("", "", 10, { name: "  Mary   Ann " }), { amount: undefined, note: null, owedBy: "Mary Ann" });
  assert.deepEqual(reimbursementInput("", "", 10, { name: "" }), { amount: undefined, note: null, owedBy: null });
  assert.deepEqual(reimbursementInput("", "", 10, { name: " ", keepWhenEmpty: true }), { amount: undefined, note: null });
  assert.equal(reimbursementInput("", "", 10, { name: "Sam", keepWhenEmpty: true }).owedBy, "Sam");
});

test("reads an expense without requiring a note or a name", () => {
  assert.equal(flagFromRow({ reimbursable: false }), null);
  assert.equal(flagFromRow({ reimbursable: true, amountOut: 25 })?.owed, 25);
  assert.deepEqual(flagFromRow({ reimbursable: true, reimbursableAmount: "5.50" }), { owed: 5.5, note: null, owedBy: null, resolvedAt: null });
  assert.equal(flagFromRow({ reimbursable: true, amountOut: 7.4, reimbursableOwedBy: "Madeline" })?.owedBy, "Madeline");
});

test("says who owes it, and suggests names used before", () => {
  const money = (value: number) => `$${value.toFixed(2)}`;
  assert.equal(owedSummary({ owed: 7.4, owedBy: "Madeline" }, money), "Owed by Madeline · $7.40");
  assert.equal(owedSummary({ owed: 7.4, owedBy: null }, money), "Reimbursable · $7.40");
  assert.equal(initialOf(" madeline"), "M");
  assert.equal(owedByKey("  Mary  ANN "), "mary ann");
  const names = [{ name: "Madeline" }, { name: "Priya Nair" }, { name: "Sam" }, { name: "Amanda" }];
  // Most recent first when nothing is typed; names starting with it (or a word of them) first, then containing it.
  assert.deepEqual(owedBySuggestions(names, ""), ["Madeline", "Priya Nair", "Sam", "Amanda"]);
  assert.deepEqual(owedBySuggestions(names, "ma"), ["Madeline", "Amanda"]);
  assert.deepEqual(owedBySuggestions(names, "nai"), ["Priya Nair"]);
  assert.deepEqual(owedBySuggestions(names, "sam"), []);
  assert.deepEqual(owedBySuggestions(names, "", 2), ["Madeline", "Priya Nair"]);
});

test("inside a person's group, a (Name) at the end is dropped: the group names who owes it", () => {
  assert.equal(withoutPerson("Mcdonalds (Madeline)", "Madeline"), "Mcdonalds");
  assert.equal(withoutPerson("MRT/Bus (madeline)", "Madeline"), "MRT/Bus");
  // Someone else's name: the group (Owed by) wins, so it goes too.
  assert.equal(withoutPerson("MRT/Bus (Madeline)", "Sam"), "MRT/Bus");
  assert.equal(withoutPerson("Dinner (Mary Ann)", "Sam"), "Dinner");
  // Brackets that aren't a name stay.
  assert.equal(withoutPerson("Coffee (Large)", "Madeline"), "Coffee (Large)");
  assert.equal(withoutPerson("Grab (Refund)", "Madeline"), "Grab (Refund)");
  assert.equal(withoutPerson("Ticket (2 pax)", "Madeline"), "Ticket (2 pax)");
  assert.equal(withoutPerson("(Madeline)", "Madeline"), "(Madeline)");
  assert.equal(withoutPerson("Grab (Madeline)", null), "Grab (Madeline)");
});

test("a bracketed name that isn't the Owed by person shows the Owed by person instead", () => {
  assert.equal(titleForOwedBy("MRT/Bus (Madeline)", "Sam"), "MRT/Bus (Sam)");
  assert.equal(titleForOwedBy("MRT/Bus  (Madeline) ", " Priya  Nair "), "MRT/Bus (Priya Nair)");
  // The same person in another spelling, no Owed by, or no name in brackets: as it is.
  assert.equal(titleForOwedBy("MRT/Bus (madeline)", "Madeline"), "MRT/Bus (madeline)");
  assert.equal(titleForOwedBy("MRT/Bus (Madeline)", "MADELINE"), "MRT/Bus (Madeline)");
  assert.equal(titleForOwedBy("MRT/Bus (Madeline)", null), "MRT/Bus (Madeline)");
  assert.equal(titleForOwedBy("MRT/Bus (Madeline)", "  "), "MRT/Bus (Madeline)");
  assert.equal(titleForOwedBy("MRT/Bus", "Sam"), "MRT/Bus");
  assert.equal(titleForOwedBy("Coffee (Large)", "Sam"), "Coffee (Large)");
  assert.equal(titleForOwedBy("Bus (SG)", "Sam"), "Bus (SG)");
  assert.equal(titleForOwedBy("Shopee (NTUC)", "Sam"), "Shopee (NTUC)");
  assert.equal(titleForOwedBy("(Madeline)", "Sam"), "(Madeline)");
  assert.equal(titleForOwedBy("Dinner (Madeline) at Bugis", "Sam"), "Dinner (Madeline) at Bugis");
  // The label first, else the description; owedBy or reimbursableOwedBy.
  assert.equal(entryTitle({ label: "MRT/Bus (Madeline)", description: "BUS/MRT 123", reimbursableOwedBy: "Sam" }), "MRT/Bus (Sam)");
  assert.equal(entryTitle({ label: " ", description: "Grab (Madeline)", owedBy: "Sam" }), "Grab (Sam)");
  assert.equal(entryTitle({ label: null, description: "Grab (Madeline)" }), "Grab (Madeline)");
});

test("names in brackets: capitalised words, particles inside, no common words or digits", () => {
  for (const name of ["Madeline", "Mary Ann", "Ahmad bin Ali", "O'Brien", "Mary-Jane", "Émile", "J. Tan", "Mum"])
    assert.equal(looksLikePersonName(name), true, name);
  for (const text of ["Large", "Refund", "Dec", "madeline", "NTUC", "SG", "2 pax", "Half", "bin Ali", "One Two Three Four Five", ""])
    assert.equal(looksLikePersonName(text), false, text);
});

test("groups what is owed by Owed by, biggest first, not assigned last, newest first within", () => {
  const groups = groupOwed([
    { id: "a", date: "2026-11-27", outstanding: 7.4, owedBy: "Madeline", note: "dinner" },
    { id: "b", date: "2026-12-12", outstanding: 7.4, owedBy: "madeline ", note: null },
    { id: "c", date: "2026-12-01", outstanding: 50, owedBy: null, note: "Sam" },
    { id: "d", date: "2026-12-03", outstanding: 20, owedBy: "Sam", note: null },
    { id: "e", date: "2026-12-05", outstanding: 3, note: "Dinner" },
  ]);
  assert.deepEqual(
    groups.map((group) => [group.key, group.person, group.total, group.since, group.items.map((item) => item.id)]),
    [
      ["sam", "Sam", 20, "2026-12-03", ["d"]],
      // The newest item's spelling names the group.
      ["madeline", "madeline", 14.8, "2026-11-27", ["b", "a"]],
      // The note doesn't put anyone in a group: no guessing.
      ["", null, 53, "2026-12-01", ["e", "c"]],
    ],
  );
  assert.deepEqual(groupOwed([]), []);
  assert.deepEqual(
    suggestionPeople(
      [{ transactionId: "a" }, { transactionId: "b" }, { transactionId: "c" }],
      [{ id: "a", owedBy: "Madeline" }, { id: "b", owedBy: "madeline" }, { id: "c", owedBy: null }],
    ),
    ["Madeline"],
  );
  assert.equal(settlesSummary(78.15, 24, (value) => `$${value.toFixed(2)}`), "Settles 24 items ($78.15)");
});

test("renaming a person: a name is needed, at most 80 characters; the confirm says when it merges", () => {
  assert.equal(renameProblem("  "), "Enter a name");
  assert.equal(renameProblem("M".repeat(81)), "A name is at most 80 characters");
  assert.equal(renameProblem(` ${"M".repeat(80)} `), "");
  assert.equal(renameProblem("Mary   Ann"), "");
  const merge = { from: "Madeline", to: "Sam", items: 5, merged: { name: "Sam", items: 1 } };
  assert.equal(mergeConfirmText(merge), "Sam is already in Owed by (1 entry). Merge Madeline's 5 entries into Sam? They become one person.");
  assert.equal(mergeConfirmText({ ...merge, merged: null }), "");
  assert.equal(renameDoneText(merge), "Merged Madeline into Sam (6 entries).");
  assert.equal(renameDoneText({ from: "Maddie", to: "Madeline", items: 1, merged: null }), "Maddie is now Madeline (1 entry).");
});
