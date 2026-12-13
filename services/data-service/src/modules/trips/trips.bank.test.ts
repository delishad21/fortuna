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
