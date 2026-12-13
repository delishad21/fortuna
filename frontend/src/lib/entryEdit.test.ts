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

test("reserved categories are linked, not set as a plain category", () => {
  assert.ok("error" in entryEdit({}, "categoryId", "__internal__"));
  assert.deepEqual(ok(entryEdit({}, "categoryId", "")).body, { categoryId: null });
});

const CATEGORIES = [
  { id: "food", name: "Food" },
  { id: "c-int", name: "Internal" },
  { id: "c-reimb", name: "Reimbursement" },
];

test("Reimbursement on money in marks the entry and asks for its expenses", async () => {
  const { entryCategoryChange } = await import("./entryEdit");
  assert.deepEqual(entryCategoryChange({ amountIn: 30, categoryId: "food" }, "c-reimb", CATEGORIES), {
    edit: {
      local: { linkage: { type: "reimbursement", leftoverCategoryId: null }, categoryId: "c-reimb" },
      body: { linkage: { type: "reimbursement", leftoverCategoryId: null } },
    },
    pickExpenses: true,
  });
  // The placeholder the table uses when the user has no Reimbursement category yet.
  const placeholder = entryCategoryChange({ amountIn: 30 }, "__reimbursement__", [{ id: "food", name: "Food" }]);
  assert.ok(!("error" in placeholder) && placeholder.pickExpenses);
  assert.deepEqual(!("error" in placeholder) && placeholder.edit?.body, { linkage: { type: "reimbursement", leftoverCategoryId: null } });
  // Already one: nothing to save, straight to its expenses.
  assert.deepEqual(entryCategoryChange({ amountIn: 30, linkage: { type: "reimbursement" } }, "c-reimb", CATEGORIES), {
    edit: null,
    pickExpenses: true,
  });
});

test("Reimbursement on money out is refused", async () => {
  const { entryCategoryChange } = await import("./entryEdit");
  assert.deepEqual(entryCategoryChange({ amountOut: 12 }, "c-reimb", CATEGORIES), { error: "Only money-in rows can be reimbursements." });
});

test("Internal sets the internal linkage, on money in or out", async () => {
  const { entryCategoryChange } = await import("./entryEdit");
  assert.deepEqual(entryCategoryChange({ amountOut: 12, categoryId: "food" }, "__internal__", CATEGORIES), {
    edit: { local: { linkage: { type: "internal" }, categoryId: "c-int" }, body: { linkage: { type: "internal" } } },
  });
  assert.deepEqual(entryCategoryChange({ amountOut: 12, linkage: { type: "internal" } }, "c-int", CATEGORIES), { edit: null });
  // A reimbursement made internal loses its expense links: ask first.
  const fromReimbursement = entryCategoryChange({ amountIn: 5, linkage: { type: "reimbursement" } }, "c-int", CATEGORIES);
  assert.ok(!("error" in fromReimbursement) && fromReimbursement.confirm);
});

test("an ordinary category clears internal or reimbursement linkage", async () => {
  const { entryCategoryChange } = await import("./entryEdit");
  assert.deepEqual(entryCategoryChange({ amountOut: 12, categoryId: "c-int", linkage: { type: "internal" } }, "food", CATEGORIES), {
    edit: { local: { categoryId: "food", linkage: null }, body: { categoryId: "food", linkage: null } },
  });
  assert.deepEqual(entryCategoryChange({ amountIn: 12, linkage: { type: "reimbursement" } }, "food", CATEGORIES), {
    edit: { local: { categoryId: "food", linkage: null }, body: { categoryId: "food", linkage: null } },
    confirm: "Remove the reimbursement and its links to expenses?",
  });
  // Unlinked or paid-back expenses just change category.
  assert.deepEqual(entryCategoryChange({ amountOut: 12, linkage: { type: "reimbursed" } }, "food", CATEGORIES), {
    edit: { local: { categoryId: "food" }, body: { categoryId: "food" } },
  });
});

test("linked entries show Internal or Reimbursement, placeholders when missing", async () => {
  const { entryShownCategoryId, withReservedCategories } = await import("./entryEdit");
  assert.equal(entryShownCategoryId({ categoryId: "food", linkage: { type: "reimbursement" } }, CATEGORIES), "c-reimb");
  assert.equal(entryShownCategoryId({ categoryId: "food", linkage: { type: "internal" } }, [{ id: "food", name: "Food" }]), "__internal__");
  assert.equal(entryShownCategoryId({ categoryId: "food", linkage: null }, CATEGORIES), "food");
  assert.deepEqual(withReservedCategories(CATEGORIES).map((category) => category.id), ["food", "c-int", "c-reimb"]);
  assert.deepEqual(withReservedCategories([{ id: "food", name: "Food" }]).map((category) => category.id), ["food", "__internal__", "__reimbursement__"]);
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

test("the row's linkage controls: Mark as Internal, Clear", async () => {
  const { entryLinkageChange } = await import("./entryEdit");
  assert.deepEqual(entryLinkageChange({ amountOut: 9, categoryId: "food" }, { type: "internal" }, CATEGORIES), {
    edit: { local: { linkage: { type: "internal" }, categoryId: "c-int" }, body: { linkage: { type: "internal" } } },
  });
  // Clear on internal: uncategorized, as the server leaves it.
  assert.deepEqual(entryLinkageChange({ amountOut: 9, categoryId: "c-int", linkage: { type: "internal" } }, null, CATEGORIES), {
    edit: { local: { linkage: null, categoryId: null }, body: { linkage: null } },
  });
  // Clear on a reimbursement asks first: its expense links go too.
  assert.deepEqual(entryLinkageChange({ amountIn: 9, categoryId: "c-reimb", linkage: { type: "reimbursement" } }, null, CATEGORIES), {
    edit: { local: { linkage: null, categoryId: null }, body: { linkage: null } },
    confirm: "Remove the reimbursement and its links to expenses?",
  });
  assert.deepEqual(entryLinkageChange({ amountOut: 9, categoryId: "food" }, null, CATEGORIES), { edit: null });
  // Mark as Reimbursement is the category's flow: refused on money out.
  assert.ok("error" in entryLinkageChange({ amountOut: 9 }, { type: "reimbursement" }, CATEGORIES));
});

test("an expense paid back asks before it becomes internal", async () => {
  const { entryCategoryChange, entryLinkCount } = await import("./entryEdit");
  const repaid = { amountOut: 40, categoryId: "food", linkage: { type: "reimbursed", reimbursedByAllocations: [{ transactionId: "t9", amount: 20 }] } };
  assert.equal(entryLinkCount(repaid.linkage), 1);
  const change = entryCategoryChange(repaid, "c-int", CATEGORIES);
  assert.ok(!("error" in change) && change.confirm === "Remove the reimbursements linked to this expense?");
});
