import type { PrismaClient } from "@prisma/client";
import { copyFile, mkdtemp } from "node:fs/promises";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * A representative ledger around the Kyushu trip, for the trip-sheet tests and for
 * checking the workflow on a throwaway database: the card charges the sheet's card rows
 * should match (one missing, as if its statement wasn't imported), the pre-trip bookings
 * (the flights already linked to the trip), an ATM withdrawal for the exchange, charges
 * the sheet doesn't have, a refund and the partner's repayment, and everyday noise.
 * Test data only: never run against a real database.
 */

export const FIXTURE_SHEET = path.join(__dirname, "fixtures", "trip-sheet.xlsx");

const CATEGORIES = [
  ["Food", false],
  ["Groceries", false],
  ["Transport", false],
  ["Shopping", false],
  ["Entertainment", false],
  ["Insurance", false],
  ["Travel", false],
  ["Salary", false],
  ["Flights", true],
  ["Accommodation", true],
  ["Attractions", true],
  ["Fees", true],
  ["Unaccounted cash", true],
] as const;

type Row = [date: string, description: string, out: number | null, inn: number | null, original?: [string, number]];

export function kyushuLedger(partner: string): Row[] {
  return [
    // Pre-trip bookings (the Cathay flights are linked to the trip already).
    ["2026-08-01", "CATHAY PACIFIC AIRWAYS HONG KONG", 1715.2, null],
    ["2026-09-10", "AIRBNB * HMFUKUOKA1 AIRBNB.COM", 324.81, null],
    ["2026-09-12", "AIRBNB * HMNAGASAKI AIRBNB.COM", 141.4, null],
    ["2026-09-15", "AIRBNB * HMASO0001 AIRBNB.COM", 431.67, null],
    ["2026-09-20", "AIRBNB * HMKAGOSHIM AIRBNB.COM", 552.69, null],
    ["2026-10-05", "TRIP.COM*CAR RENTAL SINGAPORE", 836.61, null],
    ["2026-11-15", "INCOME INSURANCE TRAVEL", 82.34, null],
    ["2026-11-20", "KLOOK TRAVEL TECHNOLOGY", 45.2, null],
    // Cash for the exchange came out of an ATM, for a round amount.
    ["2026-11-24", "ATM WITHDRAWAL POSB TAMPINES", 1000, null],
    // MariBank card charges in JPY, a day or two after the purchase.
    ["2026-12-08", "TIMES SHIMOARATA KAGOSHIMA JP", 1.66, null, ["JPY", 200]],
    ["2026-12-10", "ASHIYU NO EKI EBINO JP", 8.55, null, ["JPY", 1030]],
    ["2026-12-09", "DON QUIJOTE KIRISHIMA HAYATO JP", 22.4, null, ["JPY", 2717]],
    ["2026-12-10", "LAWSON AIRA HIRAMATSU JP", 6.45, null, ["JPY", 777]],
    ["2026-12-10", "FAMILYMART SHIGETOMI FUMOTO JP", 7.77, null, ["JPY", 936]],
    ["2026-12-10", "LAWSON AIRA HIRAMATSU JP", 6.82, null, ["JPY", 821]],
    ["2026-12-11", "ENEJET HAKATA TSUKIGUMA JP", 24.25, null, ["JPY", 2924]],
    // The Lawson Hakata ¥576 charge is missing: its statement isn't imported yet.
    // A charge during the trip that isn't in the sheet.
    ["2026-12-11", "SEVEN-ELEVEN FUKUOKA AIRPORT JP", 9.95, null, ["JPY", 1200]],
    // After the trip: a refund and the partner's share.
    ["2026-12-14", "TRIP.COM REFUND DEPOSIT", null, 50],
    ["2026-12-13", `PAYNOW TRANSFER FROM ${partner.toUpperCase()}`, null, 2579.23],
    // Everyday noise.
    ["2026-11-10", "NTUC FAIRPRICE TAMPINES", 54.3, null],
    ["2026-12-01", "SALARY ACME PTE LTD", null, 5200],
    ["2026-12-13", "GRAB* RIDE SINGAPORE", 18.4, null],
  ];
}

/** A user with categories, the Kyushu trip, a representative ledger, and the sheet as a statement file. */
export async function seedKyushu(db: PrismaClient, options: { username: string; sheetPath?: string; partner?: string }) {
  const user = await db.user.create({ data: { username: options.username } });
  for (const [name, tripOnly] of CATEGORIES) await db.category.create({ data: { userId: user.id, name, tripOnly } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "MARI 4242" } });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "POSB 1111" } });
  const trip = await db.trip.create({
    data: {
      userId: user.id,
      name: "Japan Kyushu Dec 2026",
      baseCurrency: "SGD",
      startDate: new Date("2026-11-28T00:00:00Z"),
      endDate: new Date("2026-12-12T00:00:00Z"),
    },
  });
  const ids: Record<string, string> = {};
  for (const [date, description, out, inn, original] of kyushuLedger(options.partner ?? "Alex")) {
    const row = await db.transaction.create({
      data: {
        userId: user.id,
        date: new Date(`${date}T00:00:00Z`),
        description,
        amountOut: out,
        amountIn: inn,
        currency: "SGD",
        accountIdentifier: original ? "MARI 4242" : "POSB 1111",
        entrySource: "statement",
        ...(original ? { originalCurrency: original[0], originalAmount: original[1] } : {}),
      },
    });
    ids[description] = row.id;
  }
  // The flights are already part of the trip.
  const flights = ids["CATHAY PACIFIC AIRWAYS HONG KONG"];
  await db.tripEntry.create({
    data: {
      tripId: trip.id,
      sourceType: "external_bank",
      sourceTransactionId: flights,
      type: "spending",
      transactionDate: new Date("2026-08-01T00:00:00Z"),
      description: "CATHAY PACIFIC AIRWAYS HONG KONG",
      localCurrency: "SGD",
      localAmount: 1715.2,
      fxRate: 1,
      baseAmount: 1715.2,
    },
  });
  const sheetPath = options.sheetPath ?? FIXTURE_SHEET;
  const dir = await mkdtemp(path.join(tmpdir(), "trip-sheet-"));
  const storagePath = path.join(dir, "sheet.xlsx");
  await copyFile(sheetPath, storagePath);
  const bytes = readFileSync(storagePath);
  const file = await db.statementFile.create({
    data: {
      userId: user.id,
      filename: path.basename(sheetPath),
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      storagePath,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      sizeBytes: bytes.length,
    },
  });
  return { user, trip, file, ids };
}
