import assert from "node:assert/strict";
import test from "node:test";
import {
  applyBulkToRow,
  buildAddFromBankPayload,
  defaultBankRowDraft,
  entryTypesFor,
  tripCategoryOptions,
  type BankCandidate,
} from "./tripBank";

const categories = [
  { id: "dining", name: "Dining" },
  { id: "internal", name: "Internal" },
  { id: "reimb", name: "Reimbursement" },
  { id: "flights", name: "Flights" },
  { id: "uncat", name: "Uncategorized" },
  { id: "acc", name: "accommodation" },
];

const out = (id: string, extra: Partial<BankCandidate> = {}): BankCandidate => ({ id, amountIn: null, amountOut: 20, ...extra });
const into = (id: string, extra: Partial<BankCandidate> = {}): BankCandidate => ({ id, amountIn: 15, amountOut: null, ...extra });

test("trip pickers offer the real categories, including the normal ledger choices, by name", () => {
  assert.deepEqual(
    tripCategoryOptions(categories).map((category) => category.name),
    ["accommodation", "Dining", "Flights", "Internal", "Reimbursement"],
  );
});

test("types follow the money's direction", () => {
  assert.deepEqual(entryTypesFor("out").map((option) => option.value), ["spending", "funding_in", "settlement"]);
  assert.deepEqual(entryTypesFor("in").map((option) => option.value), ["reimbursement", "funding_out"]);
});

test("a row starts as spending or a reimbursement, with its ledger category when a trip can use it", () => {
  assert.deepEqual(defaultBankRowDraft(out("a", { category: { id: "dining", name: "Dining" } }), categories), {
    entryType: "spending",
    categoryId: "dining",
    counterpartyId: "",
  });
  assert.equal(defaultBankRowDraft(out("b", { category: { id: "internal", name: "Internal" } }), categories).categoryId, "");
  assert.equal(defaultBankRowDraft(out("c", { category: { id: "gone", name: "Gone" } }), categories).categoryId, "");
  assert.equal(defaultBankRowDraft(into("d"), categories).entryType, "reimbursement");
});

test("a bulk type that doesn't fit a row's direction leaves its type, but the category still applies", () => {
  const draft = { entryType: "reimbursement" as const, categoryId: "", counterpartyId: "" };
  assert.deepEqual(applyBulkToRow(into("a"), draft, { entryType: "spending", categoryId: "dining" }), {
    ...draft,
    categoryId: "dining",
  });
  assert.equal(applyBulkToRow(into("a"), draft, { entryType: "funding_out" }).entryType, "funding_out");
});

test("the add-from-bank payload carries each row's own type, category and person", () => {
  const fundingOut = { destinationType: "bank" };
  const result = buildAddFromBankPayload(
    [
      { candidate: out("dinner"), draft: { entryType: "spending", categoryId: "dining", counterpartyId: "alice" } },
      { candidate: out("hotel"), draft: { entryType: "spending", categoryId: "", counterpartyId: "" } },
      { candidate: out("paynow"), draft: { entryType: "settlement", categoryId: "dining", counterpartyId: "alice" } },
      { candidate: into("refund"), draft: { entryType: "reimbursement", categoryId: "dining", counterpartyId: "" } },
    ],
    fundingOut,
  );
  assert.deepEqual(result, {
    ok: true,
    payload: {
      items: [
        { transactionId: "dinner", entryType: "spending", categoryId: "dining", counterpartyId: null },
        { transactionId: "hotel", entryType: "spending", categoryId: null, counterpartyId: null },
        { transactionId: "paynow", entryType: "settlement", categoryId: null, counterpartyId: "alice" },
        { transactionId: "refund", entryType: "reimbursement", categoryId: null, counterpartyId: null },
      ],
      fundingOut: null,
    },
  });
  const withFundingOut = buildAddFromBankPayload(
    [{ candidate: into("back"), draft: { entryType: "funding_out", categoryId: "", counterpartyId: "" } }],
    fundingOut,
  );
  assert.ok(withFundingOut.ok && withFundingOut.payload.fundingOut === fundingOut);
});

test("the payload says what to fix first", () => {
  const draft = { entryType: "spending" as const, categoryId: "", counterpartyId: "" };
  assert.deepEqual(buildAddFromBankPayload([], null), { ok: false, error: "Select at least one transaction to add." });
  assert.deepEqual(
    buildAddFromBankPayload([{ candidate: into("x"), draft, label: "Refund" }], null),
    { ok: false, error: "“Refund” is money in, so it can't be spending." },
  );
  assert.deepEqual(
    buildAddFromBankPayload([{ candidate: out("x"), draft: { ...draft, entryType: "settlement" }, label: "PayNow" }], null),
    { ok: false, error: "Choose who “PayNow” paid back." },
  );
  assert.deepEqual(
    buildAddFromBankPayload(
      [{ candidate: out("x", { usedBy: { tripId: "t", tripName: "Korea", thisTrip: false } }), draft, label: "Taxi" }],
      null,
    ),
    { ok: false, error: "“Taxi” is already in the trip “Korea”." },
  );
});

test("wallet top-ups need a wallet, and wallet rows carry the wallet's own amount", () => {
  const draft = { entryType: "funding_in" as const, categoryId: "", counterpartyId: "" };
  const missing = buildAddFromBankPayload([{ candidate: out("topup"), draft, label: "YouTrip" }], null);
  assert.deepEqual(missing, { ok: false, error: "Choose the wallet “YouTrip” topped up." });
  const result = buildAddFromBankPayload(
    [
      { candidate: out("topup"), draft: { ...draft, walletId: "yen", walletAmount: "50000" } },
      { candidate: into("back"), draft: { entryType: "funding_out", categoryId: "", counterpartyId: "", walletId: "yen", walletAmount: "10000" } },
      { candidate: into("cash"), draft: { entryType: "funding_out", categoryId: "", counterpartyId: "" } },
    ],
    null,
  );
  assert.deepEqual(result.ok && result.payload.items, [
    { transactionId: "topup", entryType: "funding_in", categoryId: null, counterpartyId: null, walletId: "yen", walletAmount: 50000 },
    { transactionId: "back", entryType: "funding_out", categoryId: null, counterpartyId: null, walletId: "yen", walletAmount: 10000 },
    { transactionId: "cash", entryType: "funding_out", categoryId: null, counterpartyId: null },
  ]);
});
