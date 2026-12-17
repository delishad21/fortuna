import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classificationSummary,
  entryKind,
  entryKindOptions,
  reviewAttention,
  stagedAttention,
  statementDataRows,
} from "./entryDetails";

test("the type control offers Reimbursement only on money in", () => {
  assert.deepEqual(entryKindOptions(false).map((option) => option.label), ["Expense", "Internal"]);
  assert.deepEqual(entryKindOptions(true).map((option) => option.label), ["Income", "Internal", "Reimbursement"]);
  assert.equal(entryKind({ type: "reimbursed" }), "none");
  assert.equal(entryKind({ type: "internal" }), "internal");
  assert.equal(entryKind(null), "none");
});

test("how it was classified is one sentence with its reason", () => {
  const assistant = classificationSummary({
    classification: { decidedBy: "assistant" },
    decision: { category: "Reimbursement", confidence: 0.75, reason: "Likely Priya's share of the Burnt Ends dinner" },
    transactionType: "transfer_to_person",
    merchant: "Priya",
  });
  assert.equal(assistant?.sentence, "Assistant chose Reimbursement (75%)");
  assert.equal(assistant?.reason, "Likely Priya's share of the Burnt Ends dinner");
  assert.deepEqual(assistant?.facts, [["Merchant", "Priya"], ["Type", "Transfer to a person"]]);

  const rule = classificationSummary({ classification: { decidedBy: "rule", ruleName: "Grab rides", suggestedCategory: "Transport" } });
  assert.equal(rule?.sentence, "Rule “Grab rides” chose Transport");

  // Said once, not as "Category from: Nothing matched" and "Decided by: Nobody".
  assert.equal(classificationSummary({ classification: { decidedBy: "none" } })?.sentence, "Nothing matched");
});

test("a category changed since it was decided is told as history", () => {
  const assistant = { decidedBy: "assistant" as const };
  const decision = { category: "Transfers", confidence: 0.5, reason: "The alert records a PayNow transfer" };

  // Unchanged: as before.
  const kept = classificationSummary({ classification: assistant, decision, category: "Transfers" });
  assert.equal(kept?.sentence, "Assistant chose Transfers (50%)");
  assert.equal(kept?.changed, false);

  // Changed, with nothing saying who did it.
  const changed = classificationSummary({ classification: assistant, decision, category: "Tech" });
  assert.equal(changed?.sentence, "Assistant suggested Transfers (50%); changed to Tech");
  assert.equal(changed?.reason, "The alert records a PayNow transfer");
  assert.equal(changed?.changed, true);

  // Changed by the user (metadata.userEdits).
  const edited = { userEdits: { fields: ["category", "label"], at: "2026-12-14T05:27:37.372Z" } };
  assert.equal(
    classificationSummary({ classification: assistant, decision, category: "Tech", metadata: edited })?.sentence,
    "Assistant suggested Transfers (50%); you changed it to Tech",
  );
  // A label edit alone isn't a category change.
  assert.equal(
    classificationSummary({ classification: assistant, decision, category: "Transfers", metadata: { userEdits: { fields: ["label"] } } })?.sentence,
    "Assistant chose Transfers (50%)",
  );

  // A review correction keeps what decided before it.
  const corrected = classificationSummary({
    classification: { decidedBy: "correction", correctedFrom: "assistant" },
    decision,
    category: "Tech",
  });
  assert.equal(corrected?.sentence, "Assistant suggested Transfers (50%); you changed it to Tech");
  assert.deepEqual(corrected?.facts, []);
  assert.equal(classificationSummary({ classification: { decidedBy: "correction" }, category: "Tech" })?.sentence, "You changed it to Tech");
  assert.equal(classificationSummary({ classification: { decidedBy: "correction" } })?.sentence, "You corrected it");

  // A rule, then changed.
  const rule = { decidedBy: "rule" as const, ruleName: "Grab rides", suggestedCategory: "Transport" };
  assert.equal(
    classificationSummary({ classification: rule, category: "Dining", metadata: edited })?.sentence,
    "Rule “Grab rides” chose Transport; you changed it to Dining",
  );
  assert.equal(classificationSummary({ classification: rule, category: "Transport" })?.sentence, "Rule “Grab rides” chose Transport");

  // A learned pattern doesn't record its category: only the user's edit tells it changed.
  const pattern = { decidedBy: "learned_pattern" as const };
  assert.equal(classificationSummary({ classification: pattern, category: "Transportation" })?.sentence, "Set by a learned pattern");
  assert.equal(
    classificationSummary({ classification: pattern, category: "Dining", metadata: edited })?.sentence,
    "Set by a learned pattern; you changed it to Dining",
  );
  assert.equal(
    classificationSummary({ metadata: { classificationPatternType: "label_alias", classificationPatternValue: "carousell", ...edited }, category: "Tech" })?.sentence,
    "Learned from past entries like “carousell”; you changed it to Tech",
  );
  assert.equal(
    classificationSummary({ metadata: { fixedRuleName: "Salary", ...edited } })?.sentence,
    "Set by rule “Salary”; you changed the category",
  );

  // Nothing matched, then a category was set.
  const none = { decidedBy: "none" as const };
  assert.equal(classificationSummary({ classification: none, category: "Dining", metadata: edited })?.sentence, "Nothing matched; you set it to Dining");
  assert.equal(classificationSummary({ classification: none, category: "Internal" })?.sentence, "Nothing matched; set to Internal");
  assert.equal(classificationSummary({ classification: none, category: null })?.sentence, "Nothing matched");
  assert.equal(classificationSummary({ classification: { decidedBy: "correction", correctedFrom: "none" }, category: "Dining" })?.sentence, "Nothing matched; you set it to Dining");
});

test("a staged row's default heuristic at 0% says nothing", () => {
  assert.equal(classificationSummary({ suggestion: { source: "heuristic", confidence: 0 } }), null);
  const guess = classificationSummary({ suggestion: { source: "heuristic", confidence: 0.6 }, metadata: { suggestionReason: "Matched salary keyword" } });
  assert.equal(guess?.sentence, "Fortuna's guess (60%)");
  assert.equal(guess?.reason, "Matched salary keyword");
  assert.equal(classificationSummary({ metadata: { fixedRuleName: "Salary" } })?.sentence, "Set by rule “Salary”");
});

test("needs attention lists what to do, once", () => {
  assert.deepEqual(
    reviewAttention(["no_rule_matched", "assistant_category", "possible_duplicate", "question", "sgd_amount"], [{ source: "sgd_amount" }]).map((item) => item.reason),
    ["possible_duplicate"],
  );
  assert.deepEqual(
    stagedAttention(["Label or category is missing", "Looks like rent"], [{ status: "proposed", reason: "Looks like rent" }]),
    ["Label or category is missing"],
  );
});

test("statement data has readable labels and no internal fields", () => {
  const rows = statementDataRows(
    {
      postedDate: "2026-11-09",
      sourceFilename: "Nov.pdf",
      accountIdentifier: "272113246",
      distinctWithinDraft: true,
      reviewStatus: "unresolved",
      parserId: "dbs",
      emailMessageId: "1a0e",
      time: "14:02",
      legs: ["Bus 9; $1.28", "Train; $0.50"],
    },
    { omit: ["time"], omitValues: ["272113246"] },
  );
  assert.deepEqual(rows.map((row) => [row.label, row.value]), [
    ["Posted date", "9 Nov 2026"],
    ["File", "Nov.pdf"],
    ["Journeys", "Bus 9; $1.28\nTrain; $0.50"],
  ]);
});
