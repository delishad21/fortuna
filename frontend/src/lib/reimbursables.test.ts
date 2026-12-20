import { test } from "node:test";
import assert from "node:assert/strict";
import {
  amountForPercent,
  amountForSlider,
  owedByOfShares,
  parseAmount,
  percentLabel,
  percentOf,
  rowsFromFlag,
  sharesFromRows,
  sharesOfFlag,
  sharesProblem,
  sharesSummary,
  sharesTotals,
  sliderRoom,
  splitEvenly,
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

test("several people: split evenly to the cent, the last taking the remainder, with or without you", () => {
  assert.deepEqual(splitEvenly(100, 3), ["33.33", "33.33", "33.34"]);
  assert.deepEqual(splitEvenly(90, 2), ["45.00", "45.00"]);
  // You count as one more: your part stays unassigned.
  assert.deepEqual(splitEvenly(100, 2, true), ["33.33", "33.34"]);
  assert.deepEqual(splitEvenly(0.05, 2), ["0.02", "0.03"]);
  assert.deepEqual(splitEvenly(10, 0), []);
});

test("the slider and the amount are linked: a percentage makes an amount in cents, an amount moves the slider", () => {
  assert.equal(amountForPercent(33, 90), "29.70");
  assert.equal(amountForPercent(150, 90), "90.00");
  assert.equal(percentOf(30, 90).toFixed(4), "33.3333");
  assert.equal(percentOf(120, 90), 100);
  assert.equal(percentOf(5, 0), 0);
  assert.equal(percentLabel(33.33), "33%");
  assert.equal(percentLabel(2.54), "2.5%");
  // The slider never gives a person more than the others leave.
  const rows = [{ amount: "60" }, { amount: "20" }];
  assert.equal(sliderRoom(rows, 1, 90), 30);
  assert.equal(amountForSlider(rows, 1, 100, 90), "30.00");
  assert.equal(amountForSlider(rows, 1, 10, 90), "9.00");
});

test("amounts as typed, what is assigned and left, and what can be saved", () => {
  assert.equal(parseAmount("12.5"), 12.5);
  assert.equal(parseAmount("$7"), 7);
  for (const bad of ["", "abc", "1.234", "-3", "."]) assert.equal(parseAmount(bad), null, bad);
  assert.deepEqual(sharesTotals([{ amount: "30" }, { amount: "25" }, { amount: "x" }], 90), { assigned: 55, unassigned: 35, over: 0 });
  assert.deepEqual(sharesTotals([{ amount: "60" }, { amount: "40" }], 90), { assigned: 100, unassigned: 0, over: 10 });
  const row = (name: string, amount: string) => ({ key: name + amount, name, amount });
  assert.deepEqual(sharesFromRows([row(" Alice ", "30"), row("Bob", "25"), row("", "")], 90), [
    { name: "Alice", amount: 30 },
    { name: "Bob", amount: 25 },
  ]);
  // One row with no name: reimbursable without saying who.
  assert.deepEqual(sharesFromRows([row("", "90")], 90), [{ name: null, amount: 90 }]);
  assert.match(sharesProblem([row("Alice", "30"), row("", "10")], 90), /Give each person a name/);
  assert.match(sharesProblem([row("Alice", "30"), row("alice", "10")], 90), /listed twice/);
  assert.match(sharesProblem([row("Alice", "0")], 90), /Enter what Alice owes/);
  assert.match(sharesProblem([row("Alice", "60"), row("Bob", "40")], 90), /10.00 more than the expense/);
  assert.match(sharesProblem([row("", "")], 90), /Add who owes it/);
  assert.equal(owedByOfShares([{ name: "Alice" }, { name: "Bob" }]), "Alice, Bob");
  assert.equal(owedByOfShares([{ name: null }]), null);
});

test("a flag's people: its shares, or one person from Owed by; the editor's rows start from them", () => {
  const flag = flagFromRow({
    reimbursable: true,
    amountOut: "90",
    reimbursableAmount: "55",
    reimbursableOwedBy: "Alice, Bob",
    reimbursableShares: [{ id: "a", name: "Alice", amount: "30.00" }, { id: "b", name: "Bob", amount: "25.00" }],
  });
  assert.deepEqual(flag?.shares?.map((share) => [share.name, share.owed]), [["Alice", 30], ["Bob", 25]]);
  assert.equal(sharesSummary(flag as NonNullable<typeof flag>, (value) => `$${value.toFixed(2)}`), "Owed by Alice $30.00, Bob $25.00");
  assert.deepEqual(sharesOfFlag({ owed: 7.4, owedBy: "Madeline" }), [{ name: "Madeline", owed: 7.4 }]);
  let n = 0;
  const key = () => `k${(n += 1)}`;
  assert.deepEqual(rowsFromFlag(flag, 90, key).map((row) => [row.name, row.amount]), [["Alice", "30.00"], ["Bob", "25.00"]]);
  // Not reimbursable yet: one row owing the whole expense.
  assert.deepEqual(rowsFromFlag(null, 42.5, key).map((row) => [row.name, row.amount]), [["", "42.50"]]);
});

test("an item owed by several people is in each person's group with what they have left", () => {
  const groups = groupOwed([
    {
      id: "dinner",
      date: "2026-10-01",
      outstanding: 30,
      owedBy: "Alice, Bob",
      shares: [
        { name: "Alice", owed: 30, repaid: 0, left: 30 },
        { name: "Bob", owed: 25, repaid: 25, left: 0 },
      ],
    },
    { id: "grab", date: "2026-10-02", outstanding: 12, owedBy: "Bob" },
  ]);
  assert.deepEqual(groups.map((group) => [group.person, group.total, group.items.map((item) => item.id)]), [
    ["Alice", 30, ["dinner"]],
    ["Bob", 12, ["grab"]],
  ]);
  assert.deepEqual(
    suggestionPeople([{ transactionId: "dinner" }], [{ id: "dinner", owedBy: "Alice, Bob", shares: [{ name: "Alice", owed: 30 }, { name: "Bob", owed: 25 }] }]),
    ["Alice", "Bob"],
  );
});
