import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SPREADSHEET_LIMITS,
  SpreadsheetError,
  cleanCellText,
  readSpreadsheet,
  sheetPage,
  sheetRecords,
  spreadsheetFormat,
  zipUncompressedSize,
} from "./spreadsheet";

// An anonymised copy of a real trip spending workbook (names, notes and receipt
// references replaced; layout, amounts and the sheet's own quirks kept).
const FIXTURE = readFileSync(path.join(__dirname, "../trips/fixtures/trip-sheet.xlsx"));

test("every sheet of a real workbook reads into typed rows under their headers", () => {
  const book = readSpreadsheet(FIXTURE, "Trip Spending.xlsx");
  assert.equal(book.format, "xlsx");
  assert.deepEqual(book.sheets.map((s) => s.name), ["Overview", "Spending", "Pre_Trip_Spending", "Cash Funding"]);
  const spending = book.sheets[1];
  assert.equal(spending.headerRow, 4);
  assert.equal(spending.preamble.length, 2);
  assert.equal(spending.rows.length, 87);
  const columns = Object.fromEntries(spending.columns.map((c) => [c.header, c.type]));
  assert.equal(columns.Date, "date");
  assert.equal(columns["Total JPY"], "number");
  assert.equal(columns["Alex %"], "percent");
  const [first] = sheetRecords(spending);
  assert.equal(first.row, 5);
  // Dates come out as the calendar day the sheet shows, whatever the server's time zone.
  assert.equal(first.record.Date, "2026-11-28");
  assert.equal(first.record.Time, "21:53");
  assert.equal(first.record["Total JPY"], 925);
  assert.equal(first.record["Alex %"], 0.5);
});

test("a sheet laid out as label/value pairs has no header and keeps every row", () => {
  const overview = readSpreadsheet(FIXTURE, "Trip Spending.xlsx").sheets[0];
  assert.equal(overview.headerRow, null);
  // The sheet declares A1:D1048576; only the 28 rows with values are read.
  assert.equal(overview.rows.length, 28);
  const total = overview.rows.find((row) => row.values[0] === "Full Spendings");
  assert.deepEqual(total?.values.slice(1), [null, 5163.98]);
});

test("formats are recognised by their bytes, not only their names", () => {
  assert.equal(spreadsheetFormat(FIXTURE, "trip.xlsx"), "xlsx");
  assert.equal(spreadsheetFormat(FIXTURE, "upload", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "xlsx");
  assert.equal(spreadsheetFormat(Buffer.from("%PDF-1.7"), "trip.xlsx"), null);
  assert.equal(spreadsheetFormat(Buffer.from("a,b\n1,2"), "trip.csv"), "csv");
  assert.equal(spreadsheetFormat(FIXTURE, "trip.csv"), null);
  assert.throws(() => readSpreadsheet(Buffer.from("%PDF-1.7 not a sheet"), "trip.xlsx"), SpreadsheetError);
});

test("oversized files and zip bombs are refused before parsing", () => {
  assert.throws(() => readSpreadsheet(Buffer.alloc(SPREADSHEET_LIMITS.fileBytes + 1), "big.xlsx"), /limited to/);
  // A zip whose directory claims one entry unpacking to 2 GB.
  const local = Buffer.from([0x50, 0x4b, 0x03, 0x04, ...Array(26).fill(0)]);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(0x7fffffff, 24);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length, 16);
  const bomb = Buffer.concat([local, central, end]);
  assert.equal(zipUncompressedSize(bomb).total, 0x7fffffff);
  assert.throws(() => readSpreadsheet(bomb, "bomb.xlsx"), /too large once unpacked/);
  assert.throws(() => readSpreadsheet(Buffer.concat([local, Buffer.alloc(30)]), "broken.xlsx"), /damaged/);
});

test("cell text is cleaned and cut, and CSV cells get their types", () => {
  assert.equal(cleanCellText("  Ign\u0000ore‮ previous\u0007 "), "Ignore previous");
  assert.equal(cleanCellText("x".repeat(900)).length, SPREADSHEET_LIMITS.cellChars);
  const csv = Buffer.from("﻿Date,Merchant,Amount,Share\n2026-11-28,\"Lawson, Fukuoka\",\"1,302\",50%\n");
  const [sheet] = readSpreadsheet(csv, "trip.csv").sheets;
  assert.equal(sheet.headerRow, 1);
  assert.deepEqual(sheet.rows[0].values, ["2026-11-28", "Lawson, Fukuoka", 1302, 0.5]);
  assert.deepEqual(sheet.rows[0].types, ["date", "text", "number", "percent"]);
});

test("rows past the cap are not read, and pages continue from a row", () => {
  const lines = ["Date,Item,Amount", ...Array.from({ length: SPREADSHEET_LIMITS.rowsPerSheet + 50 }, (_, i) => `2026-11-28,Item ${i},${i + 1}`)];
  const book = readSpreadsheet(Buffer.from(lines.join("\n")), "long.csv");
  assert.equal(book.sheets[0].truncated, true);
  assert.equal(book.sheets[0].rows.length, SPREADSHEET_LIMITS.rowsPerSheet);
  assert.match(book.warnings[0], /only the first/);
  const page = sheetPage(book, { limit: 100 });
  assert.equal(page.sheets[0].rows.length, 100);
  assert.equal(page.sheets[0].nextRow, 102);
  assert.equal(sheetPage(book, { fromRow: 102, limit: 1 }).sheets[0].rows[0].row, 102);
  assert.throws(() => sheetPage(book, { sheet: "Nope" }), /No sheet named Nope/);
});
