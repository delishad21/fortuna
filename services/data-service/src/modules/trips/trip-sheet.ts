import type { CellValue, Spreadsheet, SpreadsheetSheet } from "../imports/spreadsheet";

/**
 * Reads a trip spending spreadsheet the user made themselves: which sheets hold
 * spending, funding (cash exchanges, top-ups, carried-over money) and a summary,
 * what each column means, and each row as a trip row. Nothing is assumed about
 * the layout beyond what the headers say; the assistant can correct any guess
 * with `TripSheetMapping`. All cell text is untrusted data.
 */

export type SheetRole = "spending" | "funding" | "summary" | "ignore";
export type ColumnRole =
  | "date"
  | "time"
  | "merchant"
  | "description"
  | "notes"
  | "localAmount"
  | "currency"
  | "sgdAmount"
  | "category"
  | "payment"
  | "paidBy"
  | "reference"
  | "fundingType"
  | "fundingSource"
  | "receivedAmount"
  | "paidAmount";

export interface SplitColumn {
  person: string;
  kind: "percent" | "fixed";
  column: string;
}

export interface SheetMapping {
  sheet: string;
  role: SheetRole;
  /** Spending before the trip (bookings, flights): expected in the bank ledger, dated before the trip. */
  preTrip: boolean;
  columns: Partial<Record<ColumnRole, string>>;
  splits: SplitColumn[];
  /** Currency of localAmount when no currency column exists (from a header like "Total JPY"). */
  localCurrency: string | null;
  /** Currency of receivedAmount for funding sheets. */
  receivedCurrency: string | null;
  paidCurrency: string | null;
}

/** The assistant's corrections to the guessed layout, per sheet. */
export interface TripSheetMapping {
  sheets?: Array<{
    sheet: string;
    role?: SheetRole;
    preTrip?: boolean;
    columns?: Partial<Record<ColumnRole, string | null>>;
    localCurrency?: string;
  }>;
  /** The user's own name in split columns ("Johan gets the remainder"). */
  me?: string;
  /** Payment values that are cash from a trip wallet (default: anything containing "cash"). */
  cashPayments?: string[];
}

export interface TripSheetSplit {
  /** Shares by person; `null` is the user. Values are percentages for "shares", amounts for "exact". */
  mode: "shares" | "exact";
  parts: Array<{ person: string | null; value: number }>;
  /** True when the user pays all of it (no one else shares it). */
  mineOnly: boolean;
}

export interface TripSheetRow {
  /** "Sheet!row", stable across reads of the same file. */
  ref: string;
  sheet: string;
  row: number;
  preTrip: boolean;
  date: string | null;
  time: string | null;
  merchant: string | null;
  description: string;
  notes: string | null;
  localAmount: number | null;
  localCurrency: string;
  sgdAmount: number | null;
  category: string | null;
  payment: string | null;
  /** cash: paid from a trip wallet; bank: paid by card or bank and expected in the ledger. */
  paymentKind: "cash" | "bank";
  paidBy: string | null;
  split: TripSheetSplit | null;
  references: string[];
}

export interface TripSheetFunding {
  ref: string;
  sheet: string;
  row: number;
  date: string | null;
  kind: "exchange" | "carry_over" | "top_up";
  source: string | null;
  receivedAmount: number;
  receivedCurrency: string;
  paidAmount: number | null;
  paidCurrency: string;
  notes: string | null;
  references: string[];
}

export interface SummaryFigure {
  ref: string;
  section: string | null;
  label: string;
  values: number[];
}

export interface TripSheet {
  mappings: SheetMapping[];
  rows: TripSheetRow[];
  fundings: TripSheetFunding[];
  figures: SummaryFigure[];
  people: { me: string | null; others: string[] };
  dateRange: { from: string; to: string } | null;
  currencies: string[];
  notes: string[];
}

const CURRENCY_CODES = new Set([
  "SGD", "JPY", "USD", "EUR", "GBP", "AUD", "NZD", "CAD", "CHF", "CNY", "HKD", "TWD", "KRW", "THB",
  "MYR", "IDR", "VND", "PHP", "INR", "AED", "SEK", "NOK", "DKK", "ISK", "CZK", "PLN", "HUF", "TRY",
  "MXN", "BRL", "ZAR", "SAR", "QAR", "MOP", "LKR", "NPR", "KHR", "LAK", "MMK", "BND",
]);
const SYMBOLS: Record<string, string> = { "¥": "JPY", "S$": "SGD", "$": "USD", "€": "EUR", "£": "GBP", "₩": "KRW", "฿": "THB" };

const text = (value: CellValue | undefined) => (value === null || value === undefined ? "" : String(value)).trim();
const lower = (value: string) => value.toLowerCase();

/** A currency named in a header: "Total JPY", "Amount (¥)", "SGD exchanged". */
export function headerCurrency(header: string): string | null {
  for (const word of header.toUpperCase().split(/[^A-Z]+/)) if (CURRENCY_CODES.has(word)) return word;
  for (const [symbol, code] of Object.entries(SYMBOLS)) if (header.includes(symbol)) return code;
  return null;
}

const PATTERNS: Array<[ColumnRole, RegExp]> = [
  ["date", /^(transaction |purchase |exchange )?date\b|^day$/],
  ["time", /^time\b/],
  ["paidBy", /paid by|payer|who paid/],
  ["payment", /payment|paid with|method|^card$|^wallet$|^account$/],
  ["fundingType", /funding type|^type$|^kind$/],
  ["category", /categor/],
  ["merchant", /merchant|vendor|shop|store|payee|^where$|^place$/],
  ["fundingSource", /^source$|^from$|exchanged at|money ?changer|provider/],
  ["description", /purchase|description|^item$|^items$|^what$|^name$|^expense$/],
  ["notes", /note|detail|comment|remark/],
  ["reference", /receipt|reference|^ref\b|inbox id|^id$/],
  ["currency", /^currency$|^ccy$|^cur$/],
];

const PERSON_PERCENT = /^(.+?)\s*(%|percent|share %|share)$/i;
const PERSON_FIXED = /^(.+?)\s+fixed\b/i;

function columnHeaders(sheet: SpreadsheetSheet) {
  return sheet.columns.filter((column) => column.header).map((column) => ({ header: column.header as string, type: column.type }));
}

/** Names that have their own share columns ("Madeline %", "Johan SGD"). */
function personColumns(headers: string[]) {
  const people = new Map<string, Set<string>>();
  const add = (name: string, header: string) => {
    const key = name.trim();
    if (!key || key.length > 40 || /total|amount|sgd|jpy|grand/i.test(key)) return;
    if (!people.has(key)) people.set(key, new Set());
    people.get(key)!.add(header);
  };
  for (const header of headers) {
    const percent = PERSON_PERCENT.exec(header);
    if (percent) add(percent[1], header);
    const fixed = PERSON_FIXED.exec(header);
    if (fixed) add(fixed[1], header);
  }
  // "Johan SGD" and "Johan JPY" columns name the remaining people.
  for (const header of headers) {
    if (PERSON_FIXED.test(header)) continue;
    const match = /^([A-Za-z][A-Za-z .'-]{0,38}?)\s+([A-Z]{3})$/.exec(header.trim());
    if (match && CURRENCY_CODES.has(match[2]) && !/^(total|amount|paid|received|exchanged|in|out)$/i.test(match[1].trim())) {
      add(match[1], header);
    }
  }
  return people;
}

/** Guesses one sheet's role and columns from its name and headers. */
export function guessSheetMapping(sheet: SpreadsheetSheet): SheetMapping {
  const headers = columnHeaders(sheet);
  const name = lower(sheet.name);
  const people = personColumns(headers.map((h) => h.header));
  const personHeaders = new Set([...people.values()].flatMap((set) => [...set]));
  const columns: Partial<Record<ColumnRole, string>> = {};
  let localCurrency: string | null = null;
  let receivedCurrency: string | null = null;
  let paidCurrency: string | null = null;
  const fundingLike =
    /fund|exchange|top.?up|cash in|money in|forex/.test(name) ||
    headers.some((h) => /received|exchanged|top.?up amount/i.test(h.header));

  for (const { header, type } of headers) {
    if (personHeaders.has(header)) continue;
    const key = lower(header);
    const currency = headerCurrency(header);
    const numeric = type === "number" || type === null;
    if (fundingLike && /received|got|bought/.test(key) && numeric) {
      columns.receivedAmount ??= header;
      receivedCurrency ??= currency;
      continue;
    }
    if (fundingLike && /exchanged|paid|cost|spent|sold/.test(key) && numeric) {
      columns.paidAmount ??= header;
      paidCurrency ??= currency;
      continue;
    }
    if (currency && numeric && /total|amount|price|cost|paid|spent|^[a-z]{3}$|^\W*[a-z]{3}\W*$/.test(key)) {
      if (currency === "SGD") columns.sgdAmount ??= header;
      else if (!columns.localAmount) {
        columns.localAmount = header;
        localCurrency = currency;
      }
      continue;
    }
    if (!currency && numeric && /^(total|amount|price|cost)\b/.test(key)) {
      columns.localAmount ??= header;
      continue;
    }
    for (const [role, pattern] of PATTERNS) {
      if (columns[role] || !pattern.test(key)) continue;
      if (role === "date" && type !== "date" && type !== "datetime" && type !== null) continue;
      columns[role] = header;
      break;
    }
  }
  const splits: SplitColumn[] = [];
  for (const [person, set] of people) {
    for (const header of set) {
      if (PERSON_PERCENT.test(header)) splits.push({ person, kind: "percent", column: header });
      else if (PERSON_FIXED.test(header)) splits.push({ person, kind: "fixed", column: header });
    }
  }
  // A sheet where only SGD is filled in is SGD spending.
  if (!columns.localAmount && columns.sgdAmount) localCurrency = "SGD";
  const localColumn = sheet.columns.find((column) => column.header === columns.localAmount);
  if (columns.localAmount && columns.sgdAmount && localColumn && localColumn.type === null) {
    // "Total JPY" left empty (pre-trip bookings paid in SGD).
    delete columns.localAmount;
    localCurrency = "SGD";
  }

  let role: SheetRole = "ignore";
  if (sheet.headerRow === null) role = sheet.rows.length ? "summary" : "ignore";
  else if (fundingLike && columns.receivedAmount) role = "funding";
  else if ((columns.localAmount || columns.sgdAmount) && (columns.description || columns.merchant)) role = "spending";
  else if (/overview|summary|total/.test(name)) role = "summary";
  return {
    sheet: sheet.name,
    role,
    preTrip: role === "spending" && /pre.?trip|before|booking|prepaid|pre.?paid/.test(name),
    columns,
    splits,
    localCurrency,
    receivedCurrency,
    paidCurrency: paidCurrency ?? (columns.paidAmount ? "SGD" : null),
  };
}

function applyMapping(guess: SheetMapping, override: NonNullable<TripSheetMapping["sheets"]>[number] | undefined): SheetMapping {
  if (!override) return guess;
  const columns = { ...guess.columns };
  for (const [role, header] of Object.entries(override.columns ?? {})) {
    if (header === null) delete columns[role as ColumnRole];
    else if (header) columns[role as ColumnRole] = header;
  }
  return {
    ...guess,
    role: override.role ?? guess.role,
    preTrip: override.preTrip ?? guess.preTrip,
    columns,
    localCurrency: override.localCurrency?.toUpperCase() ?? guess.localCurrency,
  };
}

const num = (value: CellValue | undefined): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const cleaned = value.replace(/[,\s]|S\$|¥|\$|€|£/g, "");
    if (/^-?\d+(\.\d+)?$/.test(cleaned)) return Number(cleaned);
  }
  return null;
};
const isoDate = (value: CellValue | undefined): string | null => {
  const raw = text(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return null;
};
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

function readSplit(get: (header: string) => CellValue | undefined, splits: SplitColumn[], localAmount: number | null): TripSheetSplit | null {
  const parts: TripSheetSplit["parts"] = [];
  let mode: TripSheetSplit["mode"] | null = null;
  const byPerson = new Map<string, SplitColumn[]>();
  for (const split of splits) byPerson.set(split.person, [...(byPerson.get(split.person) ?? []), split]);
  let othersPercent = 0;
  let othersFixed = 0;
  for (const [person, columns] of byPerson) {
    const fixed = columns.find((c) => c.kind === "fixed");
    const percent = columns.find((c) => c.kind === "percent");
    const fixedValue = fixed ? num(get(fixed.column) ?? null) : null;
    const percentValue = percent ? num(get(percent.column) ?? null) : null;
    if (fixedValue !== null) {
      mode = "exact";
      othersFixed += fixedValue;
      if (fixedValue > 0) parts.push({ person, value: fixedValue });
    } else if (percentValue !== null) {
      mode ??= "shares";
      const share = percentValue > 1 ? percentValue / 100 : percentValue;
      othersPercent += share;
      if (share > 0) parts.push({ person, value: round(share * 100, 4) });
    }
  }
  if (!mode) return null;
  if (mode === "exact") {
    const mine = localAmount === null ? null : round(localAmount - othersFixed, 4);
    if (mine && mine > 0) parts.push({ person: null, value: mine });
  } else {
    const mine = round((1 - othersPercent) * 100, 4);
    if (mine > 0) parts.push({ person: null, value: mine });
  }
  return { mode, parts, mineOnly: parts.every((part) => part.person === null) };
}

function figuresOf(sheet: SpreadsheetSheet): SummaryFigure[] {
  let section: string | null = null;
  const figures: SummaryFigure[] = [];
  for (const row of sheet.rows) {
    const labels = row.values.filter((value) => typeof value === "string") as string[];
    const values = row.values.filter((value): value is number => typeof value === "number");
    if (!values.length) {
      if (labels.length === 1 && row.row > 2) section = labels[0];
      continue;
    }
    if (!labels.length) continue;
    figures.push({ ref: `${sheet.name}!${row.row}`, section, label: labels[0], values });
  }
  return figures;
}

/** Interprets every sheet of a trip spreadsheet. */
export function interpretTripSheet(spreadsheet: Spreadsheet, mapping: TripSheetMapping = {}): TripSheet {
  const overrides = new Map((mapping.sheets ?? []).map((sheet) => [sheet.sheet.toLowerCase(), sheet]));
  const mappings = spreadsheet.sheets.map((sheet) => applyMapping(guessSheetMapping(sheet), overrides.get(sheet.name.toLowerCase())));
  const cashPayments = (mapping.cashPayments ?? []).map(lower);
  const isCash = (payment: string | null) =>
    !payment ? false : cashPayments.length ? cashPayments.includes(lower(payment)) : /cash|現金/i.test(payment);
  const rows: TripSheetRow[] = [];
  const fundings: TripSheetFunding[] = [];
  const figures: SummaryFigure[] = [];
  const notes: string[] = [];
  const allSplitPeople = new Set<string>();
  const sharePeople = new Set<string>();

  spreadsheet.sheets.forEach((sheet, index) => {
    const map = mappings[index];
    const position = new Map(sheet.columns.map((column, i) => [column.header ?? column.letter, i]));
    if (map.role === "summary") {
      figures.push(...figuresOf(sheet));
      return;
    }
    if (map.role === "ignore") return;
    for (const header of sheet.columns.map((column) => column.header).filter(Boolean) as string[]) {
      const match = PERSON_FIXED.test(header) ? null : /^([A-Za-z][A-Za-z .'-]{0,38}?)\s+([A-Z]{3})$/.exec(header);
      if (match && CURRENCY_CODES.has(match[2]) && !/^(total|amount)$/i.test(match[1])) sharePeople.add(match[1].trim());
    }
    map.splits.forEach((split) => allSplitPeople.add(split.person));
    // Every receipt or reference column, not only the first.
    const referenceHeaders = [
      ...new Set([map.columns.reference, ...sheet.columns.map((column) => column.header).filter((header): header is string => !!header && /receipt|reference|^ref\b|inbox id/i.test(header))]),
    ].filter((header): header is string => Boolean(header));
    for (const row of sheet.rows) {
      const get = (header: string | undefined) => (header === undefined ? undefined : row.values[position.get(header) ?? -1]);
      const ref = `${sheet.name}!${row.row}`;
      const references = referenceHeaders.map((header) => text(get(header))).filter(Boolean);
      if (map.role === "funding") {
        const received = num(get(map.columns.receivedAmount) ?? null);
        if (received === null || received <= 0) continue;
        const kindText = lower(`${text(get(map.columns.fundingType))} ${text(get(map.columns.notes))}`);
        const paid = num(get(map.columns.paidAmount) ?? null);
        fundings.push({
          ref,
          sheet: sheet.name,
          row: row.row,
          date: isoDate(get(map.columns.date)),
          kind: /carry|prior|previous|leftover|opening|left over/.test(kindText)
            ? "carry_over"
            : /top.?up|load/.test(kindText)
              ? "top_up"
              : "exchange",
          source: text(get(map.columns.fundingSource)) || null,
          receivedAmount: received,
          receivedCurrency: map.receivedCurrency ?? map.localCurrency ?? "SGD",
          paidAmount: paid,
          paidCurrency: map.paidCurrency ?? "SGD",
          notes: text(get(map.columns.notes)) || null,
          references,
        });
        continue;
      }
      const sgd = num(get(map.columns.sgdAmount) ?? null);
      const local = map.columns.localAmount ? num(get(map.columns.localAmount) ?? null) : sgd;
      const currencyCell = text(get(map.columns.currency)).toUpperCase();
      const localCurrency = CURRENCY_CODES.has(currencyCell) ? currencyCell : map.localCurrency ?? "SGD";
      const merchant = text(get(map.columns.merchant)) || null;
      const purchase = text(get(map.columns.description));
      if (local === null && sgd === null) continue;
      if (!merchant && !purchase) continue;
      const payment = text(get(map.columns.payment)) || null;
      rows.push({
        ref,
        sheet: sheet.name,
        row: row.row,
        preTrip: map.preTrip,
        date: isoDate(get(map.columns.date)),
        time: text(get(map.columns.time)) || null,
        merchant,
        description: purchase || (merchant as string),
        notes: text(get(map.columns.notes)) || null,
        localAmount: local,
        localCurrency: local === sgd && !map.columns.localAmount ? "SGD" : localCurrency,
        sgdAmount: localCurrency === "SGD" && !map.columns.sgdAmount ? local : sgd,
        category: text(get(map.columns.category)) || null,
        payment,
        // Pre-trip bookings and rows without a payment method other than cash are expected in the bank ledger.
        paymentKind: isCash(payment) ? "cash" : "bank",
        paidBy: text(get(map.columns.paidBy)) || null,
        split: readSplit((header) => get(header), map.splits, local),
        references,
      });
    }
  });
  // The person with share columns but no split column is the user ("Johan gets the remainder").
  const remainder = [...sharePeople].filter((person) => !allSplitPeople.has(person));
  const me = mapping.me ?? (remainder.length === 1 ? remainder[0] : null);
  if (!me && allSplitPeople.size) notes.push("Couldn't tell which person in the split columns is the user; pass mapping.me.");
  const dates = [...rows.map((row) => (row.preTrip ? null : row.date)), ...fundings.map((funding) => funding.date)]
    .filter((date): date is string => Boolean(date))
    .sort();
  const spendDates = rows.filter((row) => !row.preTrip && row.date).map((row) => row.date as string).sort();
  const currencies = [...new Set([...rows.map((row) => row.localCurrency), ...fundings.map((f) => f.receivedCurrency), "SGD"])];
  return {
    mappings,
    rows,
    fundings,
    figures,
    people: { me, others: [...allSplitPeople].filter((person) => person !== me) },
    dateRange: spendDates.length
      ? { from: spendDates[0], to: spendDates[spendDates.length - 1] }
      : dates.length
        ? { from: dates[0], to: dates[dates.length - 1] }
        : null,
    currencies: currencies.sort(),
    notes,
  };
}

/** A compact description of how the sheet was read, for the assistant to check. */
export function describeTripSheet(sheet: TripSheet) {
  const count = (filter: (row: TripSheetRow) => boolean) => sheet.rows.filter(filter).length;
  return {
    sheets: sheet.mappings.map((mapping) => ({
      sheet: mapping.sheet,
      role: mapping.role,
      preTrip: mapping.preTrip,
      columns: mapping.columns,
      splits: mapping.splits,
      localCurrency: mapping.localCurrency,
      ...(mapping.role === "funding" ? { receivedCurrency: mapping.receivedCurrency, paidCurrency: mapping.paidCurrency } : {}),
    })),
    people: sheet.people,
    dateRange: sheet.dateRange,
    currencies: sheet.currencies,
    counts: {
      rows: sheet.rows.length,
      cash: count((row) => row.paymentKind === "cash"),
      bankOrCard: count((row) => row.paymentKind === "bank"),
      preTrip: count((row) => row.preTrip),
      fundings: sheet.fundings.length,
      summaryFigures: sheet.figures.length,
    },
    notes: sheet.notes,
  };
}
