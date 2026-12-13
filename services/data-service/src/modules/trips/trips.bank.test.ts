import { test } from "node:test";
import assert from "node:assert/strict";
import { withChatDb } from "../chat/test-harness";
import { withDatabase } from "../../lib/database-context";
import { TripRepository, sourceTransactionItems } from "./trips.repository";
import { TripIouRepository } from "./trips.ious";

test("bank items: the legacy form applies its values to every id; items keep their own", () => {
  assert.deepEqual(
    sourceTransactionItems({ transactionIds: ["a", "b", "a"], entryType: "spending", categoryId: "food" }),
    [
      { transactionId: "a", entryType: "spending", categoryId: "food", counterpartyId: null },
      { transactionId: "b", entryType: "spending", categoryId: "food", counterpartyId: null },
    ],
  );
  assert.deepEqual(
    sourceTransactionItems({
      // items win over the legacy fields
      transactionIds: ["ignored"],
      items: [
        { transactionId: "dinner", entryType: "spending", categoryId: "food", counterpartyId: "alice" },
        { transactionId: "refund", entryType: "reimbursement", categoryId: "food" },
        { transactionId: "paynow", entryType: "settlement", categoryId: "food", counterpartyId: "alice" },
        { transactionId: "dinner", entryType: "reimbursement" },
        { transactionId: "auto", categoryId: "food" },
      ],
    }),
    [
      { transactionId: "dinner", entryType: "spending", categoryId: "food", counterpartyId: null },
      { transactionId: "refund", entryType: "reimbursement", categoryId: null, counterpartyId: null },
      { transactionId: "paynow", entryType: "settlement", categoryId: null, counterpartyId: "alice" },
      { transactionId: "auto", entryType: undefined, categoryId: "food", counterpartyId: null },
    ],
  );
});

test("add from bank: each transaction gets its own type, category and person", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const user = await db.user.create({ data: { username: `bank-${Date.now()}-${Math.random()}` } });
      const food = await db.category.create({ data: { userId: user.id, name: "Food", color: "#f00" } });
      const flights = await db.category.create({ data: { userId: user.id, name: "Flights", color: "#00f" } });
      const trip = await TripRepository.createTrip(user.id, {
        name: "Japan",
        baseCurrency: "SGD",
        startDate: new Date("2026-09-01"),
        endDate: new Date("2026-09-10"),
      } as never);
      const alice = await TripIouRepository.createParticipant(user.id, trip.id, "Alice");
      const bank = (description: string, day: string, amount: { amountIn?: number; amountOut?: number }) =>
        db.transaction.create({
          data: { userId: user.id, date: new Date(`${day}T00:00:00.000Z`), description, accountIdentifier: "DBS", ...amount },
        });
      const dinner = await bank("Ramen", "2026-09-02", { amountOut: 30 });
      const flight = await bank("SQ 638", "2026-09-01", { amountOut: 800 });
      const refund = await bank("Refund from Bob", "2026-09-05", { amountIn: 15 });
      const payNow = await bank("PayNow to Alice", "2026-09-10", { amountOut: 20 });
      const before = await bank("Groceries", "2026-08-20", { amountOut: 40 });
      const intruder = await db.user.create({ data: { username: `other-${Date.now()}-${Math.random()}` } });
      const theirs = await db.category.create({ data: { userId: intruder.id, name: "Theirs", color: "#000" } });

      await assert.rejects(
        TripRepository.addEntriesFromSourceTransactions(user.id, trip.id, {
          items: [{ transactionId: dinner.id, entryType: "spending", categoryId: theirs.id }],
        }),
        /Category not found/,
      );
      await assert.rejects(
        TripRepository.addEntriesFromSourceTransactions(user.id, trip.id, {
          items: [{ transactionId: payNow.id, entryType: "settlement" }],
        }),
        /Choose who this payment settled up with/,
      );

      const result = await TripRepository.addEntriesFromSourceTransactions(user.id, trip.id, {
        items: [
          { transactionId: dinner.id, entryType: "spending", categoryId: food.id },
          { transactionId: flight.id, entryType: "spending", categoryId: flights.id },
          { transactionId: refund.id, entryType: "reimbursement" },
          { transactionId: payNow.id, entryType: "settlement", counterpartyId: alice.id },
        ],
      });
      assert.equal(result.created, 4);

      const entries = await db.tripEntry.findMany({ where: { tripId: trip.id } });
      const bySource = new Map(entries.map((entry) => [entry.sourceTransactionId, entry]));
      assert.equal(bySource.get(dinner.id)?.type, "spending");
      assert.equal(bySource.get(dinner.id)?.categoryId, food.id);
      assert.equal(bySource.get(flight.id)?.categoryId, flights.id);
      assert.equal(bySource.get(refund.id)?.type, "reimbursement");
      assert.equal(bySource.get(refund.id)?.categoryId, null);
      assert.equal(bySource.get(payNow.id)?.type, "settlement");
      assert.equal(bySource.get(payNow.id)?.counterpartyId, alice.id);

      // Adding the same rows again adds nothing.
      const again = await TripRepository.addEntriesFromSourceTransactions(user.id, trip.id, {
        items: [{ transactionId: dinner.id, entryType: "spending", categoryId: food.id }],
      });
      assert.equal(again.created, 0);

      // The trip's dates, money out only, with what is already in a trip.
      const inTrip = await TripRepository.getSourceTransactionCandidates(user.id, trip.id, undefined, 50, 0, {
        dateFrom: "2026-09-01",
        dateTo: "2026-09-10",
        direction: "out",
        includeUsed: true,
      });
      assert.deepEqual(
        inTrip.transactions.map((row) => row.description),
        ["PayNow to Alice", "Ramen", "SQ 638"],
      );
      assert.equal(inTrip.total, 3);
      assert.ok(inTrip.transactions.every((row) => row.usedBy?.thisTrip && row.usedBy.tripName === "Japan"));

      // Without includeUsed only free rows come back; another trip sees them as used elsewhere.
      const free = await TripRepository.getSourceTransactionCandidates(user.id, trip.id);
      assert.deepEqual(free.transactions.map((row) => row.id), [before.id]);
      const korea = await TripRepository.createTrip(user.id, {
        name: "Korea",
        baseCurrency: "SGD",
        startDate: new Date("2026-10-01"),
      });
      const fromKorea = await TripRepository.getSourceTransactionCandidates(user.id, korea.id, "refund", 50, 0, {
        direction: "in",
        includeUsed: true,
      });
      assert.equal(fromKorea.transactions.length, 1);
      assert.deepEqual(fromKorea.transactions[0].usedBy, { tripId: trip.id, tripName: "Japan", thisTrip: false });
    }),
  ));

test("my share: top-up, direct spend, SGD back, booking refund, bank repayment and carry-over", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const user = await db.user.create({ data: { username: `net-${Date.now()}-${Math.random()}` } });
      const food = await db.category.create({ data: { userId: user.id, name: "Food", color: "#f00" } });
      const trip = await TripRepository.createTrip(user.id, {
        name: "Japan",
        startDate: new Date("2026-09-01"),
        endDate: new Date("2026-09-10"),
      } as never);
      const yen = await TripRepository.createWallet(user.id, trip.id, { name: "YouTrip", currency: "JPY" });
      const bank = (description: string, day: string, amount: { amountIn?: number; amountOut?: number }) =>
        db.transaction.create({
          data: { userId: user.id, date: new Date(`${day}T00:00:00.000Z`), description, accountIdentifier: "DBS", ...amount },
        });
      const add = (items: Parameters<typeof TripRepository.addEntriesFromSourceTransactions>[2]["items"]) =>
        TripRepository.addEntriesFromSourceTransactions(user.id, trip.id, { items });
      const net = async (id = trip.id) => (await TripRepository.getTripAnalytics(user.id, id)).totals;

      // Top-up only: the whole top-up is the trip's cost until something comes back.
      const topUp = await bank("YouTrip top-up", "2026-08-25", { amountOut: 500 });
      await add([{ transactionId: topUp.id, entryType: "funding_in", walletId: yen.id, walletAmount: 50_000 }]);
      let totals = await net();
      assert.equal(totals.totalInputs, 500);
      assert.equal(totals.totalSpent, 0);
      assert.equal(totals.netTripCost, 500);
      assert.equal(totals.inWallets, 500, "all of it is still in the wallet");
      const travel = await db.category.findFirstOrThrow({ where: { userId: user.id, name: "Travel" } });
      assert.equal((await db.transaction.findUniqueOrThrow({ where: { id: topUp.id } })).categoryId, travel.id,
        "the top-up is Travel in the month it happened");

      // Direct spend, booked months before the trip.
      const airbnb = await bank("Airbnb", "2026-06-01", { amountOut: 300 });
      await add([{ transactionId: airbnb.id, entryType: "spending", categoryId: food.id }]);
      // Spending from the wallet is gross spending, not a second input.
      await TripRepository.createTripEntry(user.id, trip.id, {
        walletId: yen.id, type: "spending", date: new Date("2026-09-02"), description: "Sushi",
        categoryId: food.id, localCurrency: "JPY", localAmount: 20_000,
      } as never);
      totals = await net();
      assert.equal(totals.totalSpent, 500);
      assert.equal(totals.netTripCost, 800);

      // SGD withdrawn back to the bank: proceeds count, so the FX loss stays in the cost.
      const withdraw = await bank("YouTrip withdrawal", "2026-09-11", { amountIn: 95 });
      await add([{ transactionId: withdraw.id, entryType: "funding_out", walletId: yen.id, walletAmount: 10_000 }]);
      totals = await net();
      assert.equal(totals.bankReturns, 95);
      assert.equal(totals.netTripCost, 705);
      const withdrawn = await db.transaction.findUniqueOrThrow({ where: { id: withdraw.id } });
      assert.equal((withdrawn.linkage as any).tripSync.tripId, trip.id, "money back is linked to the trip");
      assert.equal(await db.reimbursementLink.count({ where: { reimbursementTransactionId: withdraw.id } }), 0);

      // A repayment from a friend through the bank belongs to the trip, not to one input.
      const payNow = await bank("PayNow from Alice", "2026-09-12", { amountIn: 50 });
      await add([{ transactionId: payNow.id, entryType: "reimbursement" }]);
      totals = await net();
      assert.equal(totals.netTripCost, 655);
      assert.equal(await db.reimbursementLink.count({ where: { reimbursementTransactionId: payNow.id } }), 0);

      // Refund of a specific booking, linked to its purchase in the main ledger.
      const refund = await bank("Airbnb refund", "2026-09-13", { amountIn: 100 });
      await db.reimbursementLink.create({
        data: { userId: user.id, expenseTransactionId: airbnb.id, reimbursementTransactionId: refund.id, amount: 100 },
      });
      totals = await net();
      assert.equal(totals.totalReimbursed, 150);
      assert.equal(totals.moneyBack, 245);
      assert.equal(totals.netTripCost, 555);

      // Carry-over: the leftover 20,000 JPY leaves at the wallet's average rate.
      const next = await TripRepository.createTrip(user.id, { name: "Osaka", startDate: new Date("2026-12-01") } as never);
      await TripRepository.carryOverWallets(user.id, next.id, { sourceTripId: trip.id, items: [{ sourceWalletId: yen.id }] });
      totals = await net();
      assert.equal(totals.carryOut, 200);
      assert.equal(totals.netTripCost, 355);
      assert.equal(totals.inWallets, 0, "the wallet is empty once the leftover is carried");
      const nextTotals = await net(next.id);
      assert.equal(nextTotals.carryIn, 200);
      assert.equal(nextTotals.netTripCost, 200);
      // The display split adds back to the headline.
      const shares = totals.inputBreakdown.reduce((sum: number, row: { share: number }) => sum + row.share, 0);
      assert.equal(Math.round(shares * 100) / 100, 355);
    }),
  ));
