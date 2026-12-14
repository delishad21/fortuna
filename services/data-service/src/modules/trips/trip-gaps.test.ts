import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readSpreadsheet } from "../imports/spreadsheet";
import { interpretTripSheet, type TripSheet } from "./trip-sheet";
import { buildGapReport, checkSheetFigures, classifyLedger, type LedgerTransaction, type TripRecord } from "./trip-gaps";
import { FIXTURE_SHEET, kyushuLedger } from "./trip-sheet.seed";

const sheet = () => interpretTripSheet(readSpreadsheet(readFileSync(FIXTURE_SHEET), "Trip Spending.xlsx"));

const trip: TripRecord = {
  id: "trip-1",
  name: "Japan Kyushu Dec 2026",
  startDate: "2026-11-28",
  endDate: "2026-12-12",
  baseCurrency: "SGD",
  wallets: [],
  participants: [],
  totals: { totalSpent: 1715.2, totalFundingIn: 0, moneyBack: 0 },
};

function ledger(): LedgerTransaction[] {
  return kyushuLedger("Alex").map(([date, description, out, inn, original], index) => ({
    id: `t${index}`,
    date,
    description,
    label: null,
    amountIn: inn,
    amountOut: out,
    currency: "SGD",
    originalCurrency: original?.[0] ?? null,
    originalAmount: original?.[1] ?? null,
    category: null,
    account: null,
    // The flights are linked to the trip already.
    usedBy: description.startsWith("CATHAY") ? { tripId: "trip-1", tripName: trip.name, as: "entry" } : null,
  }));
}

const gap = (report: ReturnType<typeof buildGapReport>, code: string) => report.gaps.find((g) => g.code === code);

test("the sheet's layout is read from its headers: spending, pre-trip, funding and summary", () => {
  const s = sheet();
  assert.deepEqual(
    s.mappings.map((m) => [m.sheet, m.role, m.preTrip]),
    [["Overview", "summary", false], ["Spending", "spending", false], ["Pre_Trip_Spending", "spending", true], ["Cash Funding", "funding", false]],
  );
  const spending = s.mappings[1];
  assert.equal(spending.columns.localAmount, "Total JPY");
  assert.equal(spending.columns.sgdAmount, "Total SGD");
  assert.equal(spending.columns.payment, "Payment");
  assert.equal(spending.localCurrency, "JPY");
  assert.deepEqual(s.people, { me: "Sam", others: ["Alex"] });
  assert.deepEqual(s.dateRange, { from: "2026-11-28", to: "2026-12-10" });
  assert.equal(s.rows.length, 94);
  assert.equal(s.rows.filter((r) => r.paymentKind === "cash").length, 79);
  // Pre-trip bookings were paid in SGD; the Total JPY column is empty there.
  const flights = s.rows.find((r) => r.ref === "Pre_Trip_Spending!10")!;
  assert.deepEqual([flights.localCurrency, flights.localAmount, flights.date], ["SGD", 1715.2, null]);
  assert.deepEqual(s.rows.find((r) => r.ref === "Spending!7")!.split, {
    mode: "shares",
    parts: [{ person: "Alex", value: 60 }, { person: null, value: 40 }],
    mineOnly: false,
  });
  assert.equal(s.rows.find((r) => r.ref === "Spending!72")!.split!.mineOnly, true);
  assert.deepEqual(s.fundings.map((f) => [f.kind, f.receivedAmount, f.paidAmount]), [["exchange", 120000, 979.59], ["exchange", 2200, 20], ["carry_over", 1078, null]]);
});

test("the assistant can correct the guessed layout", () => {
  const corrected = interpretTripSheet(readSpreadsheet(readFileSync(FIXTURE_SHEET), "x.xlsx"), {
    sheets: [{ sheet: "Pre_Trip_Spending", role: "ignore" }],
    me: "Alex",
    cashPayments: ["MariBank credit card"],
  });
  assert.equal(corrected.rows.filter((r) => r.preTrip).length, 0);
  assert.deepEqual(corrected.people.me, "Alex");
  assert.equal(corrected.rows.find((r) => r.ref === "Spending!60")!.paymentKind, "cash");
});

test("a sheet total that isn't the sum of its rows is found", () => {
  const problems = checkSheetFigures(sheet().figures);
  assert.deepEqual(problems.map((p) => [p.figure.ref, p.expected]), [["Overview!22", 4084.72]]);
});

test("ledger candidates are grouped as spending, inputs and outputs with reasons", () => {
  const candidates = classifyLedger(ledger(), { ...trip, participants: ["Alex"] }, ["SGD", "JPY"]);
  const by = (description: string) => candidates.find((c) => c.transaction.description.startsWith(description));
  assert.equal(by("SEVEN-ELEVEN")?.group, "spending");
  assert.equal(by("SEVEN-ELEVEN")?.confidence, 0.95);
  assert.equal(by("AIRBNB")?.group, "spending");
  assert.equal(by("ATM WITHDRAWAL")?.group, "inputs");
  assert.equal(by("PAYNOW TRANSFER FROM ALEX")?.entryType, "settlement");
  assert.equal(by("TRIP.COM REFUND")?.group, "outputs");
  assert.equal(by("CATHAY")?.linked, true);
  assert.equal(by("NTUC"), undefined);
  assert.equal(by("SALARY"), undefined);
});

test("the gap report on the fixture names every gap with its rows and a fix", () => {
  const report = buildGapReport({ sheet: sheet(), trip, ledger: ledger(), entries: [], fundings: [] });
  // 14 of the 15 card and bank rows match; the Lawson Hakata charge isn't in the ledger.
  assert.equal(report.matches.length, 14);
  assert.equal(report.matches.find((m) => m.ref === "Pre_Trip_Spending!10")?.linked, true);
  assert.deepEqual(gap(report, "sheet_row_not_in_ledger")?.items.map((i) => i.ref), ["Spending!83"]);
  assert.deepEqual(
    gap(report, "ledger_not_in_sheet")?.items.map((i) => i.description),
    ["KLOOK TRAVEL TECHNOLOGY", "SEVEN-ELEVEN FUKUOKA AIRPORT JP"],
  );
  assert.deepEqual(gap(report, "funding_not_recorded")?.items.map((i) => i.ref), ["Cash Funding!5", "Cash Funding!6", "Cash Funding!7"]);
  assert.equal(gap(report, "funding_without_bank_source")?.count, 2);
  assert.deepEqual(gap(report, "topup_without_wallet")?.items.map((i) => i.description), ["ATM WITHDRAWAL POSB TAMPINES"]);
  const repayment = gap(report, "money_back_not_linked")?.items.find((i) => i.description.includes("ALEX"));
  assert.match(repayment?.detail ?? "", /equals Alex's total in the sheet \(Overview!31\)/);
  assert.equal(gap(report, "missing_date")?.count, 9);
  assert.equal(gap(report, "missing_split"), undefined);
  assert.equal(gap(report, "missing_paid_by")?.severity, "info");
  assert.ok(gap(report, "reused_reference")?.items.some((i) => i.description === "Spending!5, Pre_Trip_Spending!5 share 2 references"));
  assert.ok(gap(report, "totals_mismatch")?.items.some((i) => i.ref === "Overview!22"));
  assert.equal(gap(report, "suspicious_fx_rate"), undefined);
  assert.equal(gap(report, "wallet_spending_without_funding"), undefined);
  // The sheet's own figures agree with its rows except the pre-trip total.
  const totals = Object.fromEntries(report.totals.map((t) => [t.label, t]));
  assert.equal(totals["Cash spending (JPY)"].matches, true);
  assert.equal(totals["Pre-trip spending (SGD)"].matches, false);
  assert.equal(totals["All spending (SGD)"].fromSheetRows, 5163.98);
  assert.equal(totals["All spending (SGD)"].fortuna, 1715.2);
  assert.ok(report.show.ledger_not_in_sheet.length === 2);
  assert.equal(report.gaps[0].severity, "high");
});

test("rows already in the trip, odd rates, unsplit rows and duplicates are reported", () => {
  const s: TripSheet = sheet();
  const rows = s.rows.map((row) =>
    row.ref === "Spending!6" ? { ...row, sgdAmount: 5.5 } : row.ref === "Spending!8" ? { ...row, split: null } : row,
  );
  rows.push({ ...rows.find((r) => r.ref === "Spending!9")!, ref: "Spending!200", row: 200 });
  const report = buildGapReport({
    sheet: { ...s, rows },
    trip: { ...trip, wallets: [{ id: "w1", name: "Cash JPY", currency: "JPY", balance: 2003 }] },
    ledger: ledger(),
    entries: [
      { id: "e1", type: "spending", sourceType: "wallet", date: "2026-11-28", description: "FamilyMart", localCurrency: "JPY", localAmount: 925, baseAmount: 7.57, walletId: "w1", sourceTransactionId: null, sheetRef: "Spending!5", split: false },
    ],
    fundings: [],
  });
  assert.deepEqual(gap(report, "already_in_trip")?.items.map((i) => i.ref), ["Spending!5"]);
  assert.deepEqual(gap(report, "split_not_applied")?.items.map((i) => i.ref), ["Spending!5"]);
  assert.match(gap(report, "suspicious_fx_rate")?.items[0].detail ?? "", /% off/);
  assert.deepEqual(gap(report, "missing_split")?.items.map((i) => i.ref), ["Spending!8"]);
  assert.deepEqual(gap(report, "duplicate_in_sheet")?.items.map((i) => i.ref), ["Spending!200"]);
  const cashLeft = report.totals.find((t) => t.label === "Cash left (JPY)")!;
  assert.deepEqual([cashLeft.sheetFigure, cashLeft.fortuna, cashLeft.matches], [1323, 2003, false]);
});
