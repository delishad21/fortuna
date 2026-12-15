import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import type { PrismaClient } from "@prisma/client";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { analyticsRouter } from "../analytics/analytics.controller";
import { transactionRouter } from "../transactions/transactions.controller";
import { attachStatementCycles, recordStatementPeriods } from "./statement-periods.service";

async function serve(db: PrismaClient) {
  const app = express();
  app.use(express.json());
  app.use((_request, _response, next) => void withDatabase(db, async () => next()));
  app.use("/api/analytics", analyticsRouter);
  app.use("/api/transactions", transactionRouter);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const get = async (path: string) => {
    const response = await fetch(`${base}${path}`);
    return { status: response.status, body: (await response.json()) as any };
  };
  return { server, get };
}

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

test("statement cycles: waiting entries, entries missing from a statement, overdue statements", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: "statement-cycles" } });
    await db.userSettings.create({ data: { userId: user.id, currency: "SGD" } });
    const mari = await db.financialAccount.create({ data: { userId: user.id, name: "Maribank Credit Card", type: "credit_card" } });
    const paylah = await db.financialAccount.create({ data: { userId: user.id, name: "Paylah" } });
    const cash = await db.financialAccount.create({ data: { userId: user.id, name: "Cash" } });

    // Statements as committed: their rows carry the parser's statement date.
    const statement = (accountId: string, statementDate: string, dates: string[]) =>
      recordStatementPeriods(
        db,
        user.id,
        dates.map((date) => ({ accountId, date, metadata: { statementDate } })),
        { sourceFilename: `${statementDate}.pdf`, parserId: "test" },
      );
    await statement(mari.id, "2026-10-21", ["2026-09-21", "2026-10-05"]);
    await statement(mari.id, "21 Nov 2026", ["2026-10-21", "2026-11-11"]);
    await statement(paylah.id, "22 Oct 2026", ["2026-09-25", "2026-10-20"]);
    await statement(paylah.id, "22 Nov 2026", ["2026-10-23", "2026-11-19"]);
    // The same statement again widens the stored one instead of adding another.
    await statement(paylah.id, "22 Nov 2026", ["2026-11-20"]);
    const paylahPeriods = await db.statementPeriod.findMany({ where: { accountId: paylah.id }, orderBy: { closingDate: "asc" } });
    assert.equal(paylahPeriods.length, 2);
    assert.deepEqual(
      [paylahPeriods[1].firstRowDate, paylahPeriods[1].lastRowDate, paylahPeriods[1].rowCount, paylahPeriods[1].basis],
      [day("2026-10-23"), day("2026-11-20"), 3, "statement_date"],
    );

    const entry = (accountId: string, date: string, description: string, amountOut: number) =>
      db.transaction.create({
        data: { userId: user.id, accountId, date: day(date), description, amountOut, entrySource: "assistant", reconciled: false },
      });
    const panda = await entry(mari.id, "2026-11-26", "Food Panda", 15.8);
    const chagee = await entry(mari.id, "2026-11-28", "Chagee", 5.28);
    const transfer = await entry(paylah.id, "2026-11-25", "PayLah transfer", 1.6);
    // Inside Maribank's November statement and not on it.
    const lost = await entry(mari.id, "2026-11-02", "Kopitiam", 4.5);
    // On an account with no statements: the calendar-month rule.
    await entry(cash.id, "2026-10-10", "Hawker", 6);
    await db.transaction.create({
      data: { userId: user.id, accountId: mari.id, date: day("2026-11-05"), description: "MATCHED", amountOut: 9, entrySource: "statement", reconciled: true },
    });

    const { server, get } = await serve(db);
    try {
      const daily = await get(`/api/analytics/daily-overview?userId=${user.id}&today=2026-12-15`);
      assert.equal(daily.status, 200, JSON.stringify(daily.body));
      const attention = daily.body.attention;
      assert.deepEqual(attention.waitingForStatement, { count: 3 });
      assert.equal(attention.notOnStatement.count, 1);
      assert.deepEqual(
        attention.notOnStatement.groups.map((group: any) => [group.accountName, group.statementStart, group.statementClosing, group.count, group.label]),
        [["Maribank Credit Card", "2026-10-22", "2026-11-21", 1, "Maribank Credit Card statement closing 21 Nov"]],
      );
      assert.deepEqual(attention.overdueStatements, []);
      assert.deepEqual(attention.unreconciledPastMonths, { count: 1, months: [{ month: "2026-10", count: 1 }] });

      // Into January with neither December statement imported: both are overdue.
      const late = await get(`/api/analytics/daily-overview?userId=${user.id}&today=2027-01-02`);
      assert.deepEqual(
        late.body.attention.overdueStatements.map((item: any) => [item.label, item.waiting]),
        [
          ["Maribank Credit Card statement due ~21 Dec not imported yet", 2],
          ["Paylah statement due ~22 Dec not imported yet", 1],
        ],
      );

      // The transaction list: each entry's state, and the filter.
      const list = await get(`/api/transactions?userId=${user.id}&limit=50`);
      const states = Object.fromEntries(list.body.transactions.map((tx: any) => [tx.id, tx.statementStatus]));
      assert.deepEqual(states[panda.id], { state: "waiting", expectedClosing: "2026-12-21" });
      assert.deepEqual(states[transfer.id], { state: "waiting", expectedClosing: "2026-12-22" });
      assert.deepEqual(states[lost.id], { state: "missing", statementStart: "2026-10-22", statementClosing: "2026-11-21" });
      const waiting = await get(`/api/transactions?userId=${user.id}&statement=waiting`);
      assert.deepEqual(waiting.body.transactions.map((tx: any) => tx.id).sort(), [panda.id, chagee.id, transfer.id].sort());
      const unreconciled = await get(`/api/transactions?userId=${user.id}&statement=unreconciled`);
      assert.deepEqual(unreconciled.body.transactions.map((tx: any) => tx.description).sort(), ["Hawker", "Kopitiam"]);
      const reconciled = await get(`/api/transactions?userId=${user.id}&statement=reconciled`);
      assert.deepEqual(reconciled.body.transactions.map((tx: any) => tx.description), ["MATCHED"]);
      const detail = await get(`/api/transactions/${chagee.id}?userId=${user.id}`);
      assert.deepEqual(detail.body.statementStatus, { state: "waiting", expectedClosing: "2026-12-21" });

      // The cycle shown on each account.
      const accounts = await withDatabase(db, () => attachStatementCycles(user.id, [mari, paylah, cash]));
      assert.deepEqual(
        accounts.map((account) => account.statementCycle?.label ?? null),
        ["Statement closes ~21st; next ~21 Dec", "Statement closes ~22nd; next ~22 Dec", null],
      );
    } finally {
      server.close();
    }
  }));
