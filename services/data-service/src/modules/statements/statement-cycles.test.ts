import assert from "node:assert/strict";
import test from "node:test";
import {
  closingOnOrAfter,
  cycleLabel,
  overdueStatement,
  statementCycle,
  statementSpans,
  statementState,
  usualClosingDay,
  type StoredStatementPeriod,
} from "./statement-cycles";
import { statementDay, summarizeStatementRows } from "./statement-dates";
import { buildReconcilePlan, statementPeriods, type ReconcileEntry, type ReconcileRow } from "../imports/reconcile-plan";

const MARI = "acc-mari";
const PAYLAH = "acc-paylah";
const DBS = "acc-dbs";

const stored = (accountId: string, closingDate: string, extra: Partial<StoredStatementPeriod> = {}): StoredStatementPeriod => ({
  accountId,
  periodStart: null,
  closingDate,
  basis: "statement_date",
  ...extra,
});

/** Johan's statements as imported: Maribank closes on the 21st, PayLah the 22nd, DBS at month end. */
const IMPORTED = [
  stored(MARI, "2026-08-21", { basis: "rows" }),
  stored(MARI, "2026-09-21", { basis: "rows" }),
  stored(MARI, "2026-10-21"),
  stored(MARI, "2026-11-21"),
  stored(PAYLAH, "2026-07-22"),
  stored(PAYLAH, "2026-08-22"),
  stored(PAYLAH, "2026-09-22"),
  // No October statement imported: a gap.
  stored(PAYLAH, "2026-11-22"),
  stored(DBS, "2026-09-30"),
  stored(DBS, "2026-10-31"),
  stored(DBS, "2026-11-30"),
];
const spans = statementSpans(IMPORTED);
const cycle = (accountId: string) => statementCycle(accountId, spans.get(accountId)!)!;

test("periods run from the day after the previous statement closed; the first one a month back", () => {
  assert.deepEqual(
    spans.get(MARI)!.map((span) => [span.start, span.closing]),
    [
      ["2026-07-22", "2026-08-21"],
      ["2026-08-22", "2026-09-21"],
      ["2026-09-22", "2026-10-21"],
      ["2026-10-22", "2026-11-21"],
    ],
  );
  // After a missing statement the period starts a month back, not at the last one imported.
  assert.deepEqual(spans.get(PAYLAH)!.at(-1), { accountId: PAYLAH, start: "2026-10-23", closing: "2026-11-22", basis: "statement_date" });
  // A month-end statement covers its calendar month.
  assert.equal(spans.get(DBS)![0].start, "2026-09-01");
  // A printed start wins.
  const printed = statementSpans([stored("x", "2026-11-30", { periodStart: "2026-11-01", basis: "printed_period" })]);
  assert.equal(printed.get("x")![0].start, "2026-11-01");
});

test("the usual closing day comes from several statements, across months of different lengths", () => {
  assert.equal(cycle(MARI).closingDay, 21);
  assert.equal(cycle(MARI).nextClosing, "2026-12-21");
  assert.equal(cycleLabel(cycle(MARI)), "Statement closes ~21st; next ~21 Dec");
  assert.equal(cycleLabel(cycle(PAYLAH)), "Statement closes ~22nd; next ~22 Dec");

  // 30 Sep, 31 Oct, 30 Nov: month end, so the next is 31 Dec.
  assert.equal(cycle(DBS).closingDay, "end");
  assert.equal(cycleLabel(cycle(DBS)), "Statement closes at month end; next ~31 Dec");
  assert.equal(usualClosingDay(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]), "end");
  // A card closing on the 30th closes on 28 Feb (or 29th in a leap year) and 30 Apr.
  assert.equal(usualClosingDay(["2026-01-30", "2026-02-28", "2026-03-30", "2026-04-30"]), 30);
  assert.equal(closingOnOrAfter("2026-02-10", 30), "2026-02-28");
  assert.equal(closingOnOrAfter("2028-02-10", 30), "2028-02-29");
  assert.equal(closingOnOrAfter("2026-03-01", 30), "2026-03-30");
  // The 28th, which is February's month end too, stays the 28th.
  assert.equal(usualClosingDay(["2026-01-28", "2026-02-28", "2026-03-28"]), 28);
  // A statement dated on the next working day doesn't move the cycle.
  assert.equal(usualClosingDay(["2022-08-22", "2022-09-22", "2022-10-24", "2022-11-22"]), 22);
  // The 6th, rolling over the year end.
  const uob = statementCycle("uob", statementSpans([stored("uob", "2026-11-06"), stored("uob", "2026-12-06")]).get("uob")!)!;
  assert.equal(uob.nextClosing, "2027-01-06");
  assert.equal(cycleLabel(uob), "Statement closes ~6th; next ~6 Jan");
});

test("the three entries the dashboard flagged are waiting for statements not issued yet", () => {
  const state = (accountId: string, date: string) =>
    statementState({ date, reconciled: false }, spans.get(accountId), cycle(accountId));
  // Food Panda 15.80 and Chagee 5.28 on Maribank, the PayLah transfer 1.60.
  assert.deepEqual(state(MARI, "2026-11-26"), { state: "waiting", expectedClosing: "2026-12-21" });
  assert.deepEqual(state(MARI, "2026-11-28"), { state: "waiting", expectedClosing: "2026-12-21" });
  assert.deepEqual(state(PAYLAH, "2026-11-25"), { state: "waiting", expectedClosing: "2026-12-22" });
  // After the next closing too: the one after.
  assert.deepEqual(state(MARI, "2026-12-23"), { state: "waiting", expectedClosing: "2027-01-21" });
  // Two days before the latest closing: it may post on the next statement.
  assert.deepEqual(state(MARI, "2026-11-19"), { state: "waiting", expectedClosing: "2026-12-21" });
});

test("an unmatched entry inside an imported statement's period is missing from it", () => {
  const state = (accountId: string, date: string) =>
    statementState({ date, reconciled: false }, spans.get(accountId), cycle(accountId));
  assert.deepEqual(state(MARI, "2026-11-02"), { state: "missing", statementStart: "2026-10-22", statementClosing: "2026-11-21" });
  assert.deepEqual(state(PAYLAH, "2026-11-01"), { state: "missing", statementStart: "2026-10-23", statementClosing: "2026-11-22" });
  // In PayLah's missing October statement, or before the first statement: no statement to be on.
  assert.deepEqual(state(PAYLAH, "2026-10-05"), { state: "unreconciled" });
  assert.deepEqual(state(MARI, "2026-06-01"), { state: "unreconciled" });
  // Reconciled, or an account with no statements.
  assert.deepEqual(statementState({ date: "2026-11-02", reconciled: true }, spans.get(MARI), cycle(MARI)), { state: "reconciled" });
  assert.deepEqual(statementState({ date: "2026-11-02", reconciled: false }, undefined, null), { state: "unreconciled" });
});

test("a statement is overdue once its expected closing plus the grace period has passed", () => {
  const mari = cycle(MARI);
  assert.equal(overdueStatement(mari, "2026-12-15", 2), null);
  assert.equal(overdueStatement(mari, "2026-12-31", 2), null);
  assert.deepEqual(overdueStatement(mari, "2027-01-01", 2), { expectedClosing: "2026-12-21", daysLate: 11 });
  // Nothing logged waits for it (an account with no activity): not worth a warning.
  assert.equal(overdueStatement(mari, "2027-01-01", 0), null);
});

test("statement dates are read from every parser's format", () => {
  assert.equal(statementDay("2026-12-06"), "2026-12-06");
  assert.equal(statementDay("22 Nov 2026"), "2026-11-22");
  assert.equal(statementDay("31 July 2026"), "2026-07-31");
  assert.equal(statementDay("31 Feb 2026"), null);
  assert.equal(statementDay("as at"), null);
  const rows = [
    { accountId: MARI, date: "2026-10-21", metadata: { statementDate: "2026-11-21" } },
    { accountId: MARI, date: "2026-11-11", metadata: { statementDate: "2026-11-21" } },
    { accountId: "sg", date: "2026-11-03", metadata: { statement: "SimplyGo Transit Statement" } },
    { accountId: "ocbc", date: "2026-11-03", metadata: { statementPeriodStart: "01 Nov 2026", statementPeriodEnd: "30 Nov 2026" } },
    { accountId: "plain", date: "2026-11-03", metadata: {} },
    { accountId: "plain", date: "2026-11-09", metadata: null },
  ];
  const byAccount = Object.fromEntries(summarizeStatementRows(rows).map((summary) => [summary.accountId, summary]));
  assert.deepEqual(
    [byAccount[MARI].closingDate, byAccount[MARI].basis, byAccount[MARI].firstRowDate, byAccount[MARI].rowCount],
    ["2026-11-21", "statement_date", "2026-10-21", 2],
  );
  assert.deepEqual([byAccount.sg.periodStart, byAccount.sg.closingDate, byAccount.sg.basis], ["2026-11-01", "2026-11-30", "printed_period"]);
  assert.deepEqual([byAccount.ocbc.periodStart, byAccount.ocbc.closingDate], ["2026-11-01", "2026-11-30"]);
  assert.deepEqual([byAccount.plain.closingDate, byAccount.plain.basis], ["2026-11-09", "rows"]);
});

test("an entry logged just before closing is matched by the next statement", () => {
  // Maribank's November statement closed on the 21st without the 20 Nov Grab ride:
  // it posted on the 24th, on the December statement (22 Nov to 21 Dec).
  const row = (rowIndex: number, date: string, description: string, amountOut: number): ReconcileRow => ({
    rowId: `row-${rowIndex}`,
    rowIndex,
    selected: true,
    accountId: MARI,
    date,
    description,
    amountIn: null,
    amountOut,
  });
  const entry = (id: string, date: string, description: string, amountOut: number): ReconcileEntry => ({
    id,
    accountId: MARI,
    date,
    description,
    amountIn: null,
    amountOut,
    entrySource: "assistant",
  });
  const rows = [row(0, "2026-11-24", "GRAB* A-8XYZ SINGAPORE", 12.4), row(1, "2026-12-03", "CHAGEE SINGAPORE", 5.28)];
  const printed = new Map([[MARI, { start: "2026-11-22", closing: "2026-12-21" }]]);
  assert.deepEqual(statementPeriods(rows, printed).get(MARI), { from: "2026-11-22", to: "2026-12-21" });

  const entries = [
    entry("grab", "2026-11-20", "Grab ride", 12.4),
    entry("chagee", "2026-12-03", "Chagee", 5.28),
    // After the last row but before the statement closed: it should be on it.
    entry("panda", "2026-12-10", "Food Panda", 15.8),
  ];
  const plan = buildReconcilePlan({ rows, entries, printed })!;
  assert.deepEqual(plan.matched.map((match) => [match.rowId, match.transactionId]), [["row-0", "grab"], ["row-1", "chagee"]]);
  assert.deepEqual(plan.leftovers.map((leftover) => [leftover.entry.id, leftover.reasons.map((reason) => reason.code)]), [["panda", ["not_found"]]]);
  assert.deepEqual(plan.accounts, [{ accountId: MARI, from: "2026-11-22", to: "2026-12-21", logged: 2 }]);

  // Read by its rows alone, the statement would end on 3 Dec and miss Food Panda.
  const byRows = buildReconcilePlan({ rows, entries })!;
  assert.deepEqual(byRows.leftovers, []);
});
