import { test } from "node:test";
import assert from "node:assert/strict";
import { choiceKey, choiceOptions, confirmLabel, entryPaysBack, paymentLine, recordedTitle, type RepaymentRow } from "../../shared/repayments";
import { defaultPaidBackAccount, paidBackProblem } from "../../shared/reimbursables";

const candidate = (shareId: string, left: number, over: Partial<RepaymentRow["candidates"][number]> = {}) => ({
  transactionId: `t-${shareId}`,
  shareId,
  name: "Madeline",
  date: "2026-12-02",
  description: "MCDONALDS",
  label: null,
  owed: left,
  left,
  named: true,
  exact: false,
  ...over,
});

test("the card offers the suggestion first, each share, record without a link and leave out", () => {
  const row: RepaymentRow = {
    index: 0,
    payment: { date: "2026-12-10", sender: "Madeline", amount: 9.4 },
    status: "no_fit",
    reason: "More than any one share",
    choice: {
      action: "link",
      links: [
        { transactionId: "t-a", shareId: "a", amount: 7.4 },
        { transactionId: "t-b", shareId: "b", amount: 2 },
      ],
    },
    candidates: [candidate("a", 7.4, { label: "McDonalds" }), candidate("b", 2, { description: "SIMPLYGO", date: "2026-12-03", toReview: true })],
    duplicates: [],
  };
  const options = choiceOptions(row);
  assert.deepEqual(options.map((option) => option.label), [
    "2 of Madeline items · $9.40",
    "Madeline · McDonalds (2 Dec)",
    "Madeline · SIMPLYGO (3 Dec)",
    "Record without a link",
    "Leave it out",
  ]);
  assert.equal(options[0].key, choiceKey(row.choice));
  // A share with less left takes what it has; the rest stays unmatched.
  assert.match(options[2].detail || "", /\$7\.40 stays unmatched · To review/);
  assert.equal(paymentLine(row), "10 Dec · Madeline · $9.40");
  assert.equal(confirmLabel([row.choice, { action: "skip" }]), "Record 1 repayment");
  assert.equal(confirmLabel([{ action: "skip" }]), "Nothing to record");
});

test("an unreadable row can only be left out", () => {
  const row: RepaymentRow = {
    index: 1,
    payment: { date: null, sender: null, amount: null, unreadable: "Cut off" },
    status: "unreadable",
    reason: "Cut off",
    choice: { action: "skip" },
    candidates: [],
    duplicates: [],
  };
  assert.deepEqual(choiceOptions(row).map((option) => option.key), ["skip"]);
});

test("recorded entries say what they pay back", () => {
  const entry = {
    transactionId: "r",
    date: "2026-12-20",
    amount: 24.5,
    sender: "MING ANN",
    label: "Reimbursement from Ming Ann",
    links: [{ transactionId: "t", shareId: "s", name: "Ming Ann", amount: 24.5, date: "2026-12-19", description: "BSM", label: "Mookata" }],
  };
  assert.equal(entryPaysBack(entry), "Pays back Ming Ann · Mookata (19 Dec)");
  assert.match(entryPaysBack({ ...entry, links: [] }), /Not linked/);
  assert.equal(recordedTitle({ entries: [entry], account: "Paylah" }), "Recorded 1 repayment on Paylah");
  assert.equal(recordedTitle({ entries: [entry], account: "Paylah", undone: true }), "Removed 1 repayment from Paylah");
});

test("Paid back: at most what is left, PayLah preselected", () => {
  assert.equal(paidBackProblem("7.40", 7.4), "");
  assert.equal(paidBackProblem("3", 7.4), "");
  assert.equal(paidBackProblem("7.41", 7.4), "Only 7.40 is left");
  assert.equal(paidBackProblem("0", 7.4), "Enter the amount paid back");
  assert.equal(paidBackProblem("1.234", 7.4), "Enter the amount paid back");
  const accounts = [{ id: "dbs" }, { id: "paylah" }, { id: "old", archived: true }];
  assert.equal(defaultPaidBackAccount(accounts, "paylah"), "paylah");
  assert.equal(defaultPaidBackAccount(accounts, "old"), "dbs");
  assert.equal(defaultPaidBackAccount(accounts, null), "dbs");
});
