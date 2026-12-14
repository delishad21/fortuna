import type { SummaryFigure, TripSheet, TripSheetFunding, TripSheetRow } from "./trip-sheet";

/**
 * Matches a trip spreadsheet against the main ledger and the trip as Fortuna has
 * it, and lists what doesn't line up. Pure: the service loads the records.
 */

export interface LedgerTransaction {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  description: string;
  label: string | null;
  amountIn: number | null;
  amountOut: number | null;
  currency: string;
  originalCurrency: string | null;
  originalAmount: number | null;
  category: string | null;
  account: string | null;
  /** The trip this transaction is already part of (as an entry or a funding), if any. */
  usedBy: { tripId: string; tripName: string; as: "entry" | "funding" } | null;
}

export interface TripEntryRecord {
  id: string;
  type: string;
  sourceType: string;
  date: string;
  description: string;
  localCurrency: string;
  localAmount: number;
  baseAmount: number;
  walletId: string | null;
  sourceTransactionId: string | null;
  sheetRef: string | null;
  split: boolean;
}

export interface TripFundingRecord {
  id: string;
  walletId: string | null;
  bankTransactionId: string | null;
  sourceType: string;
  sourceCurrency: string;
  sourceAmount: number;
  destinationCurrency: string;
  destinationAmount: number;
  sheetRef: string | null;
}

export interface TripRecord {
  id: string;
  name: string;
  startDate: string;
  endDate: string | null;
  baseCurrency: string;
  wallets: Array<{ id: string; name: string; currency: string; balance: number | null }>;
  participants: string[];
  totals: { totalSpent: number; totalFundingIn: number; moneyBack: number } | null;
}

export type CandidateGroup = "spending" | "inputs" | "outputs";

export interface LedgerCandidate {
  transactionId: string;
  group: CandidateGroup;
  /** Suggested trip entry type when linked. */
  entryType: "spending" | "funding_in" | "reimbursement" | "funding_out" | "settlement";
  reason: string;
  confidence: number;
  linked: boolean;
  linkedElsewhere: string | null;
  transaction: LedgerTransaction;
}

export interface RowMatch {
  ref: string;
  transactionId: string;
  confidence: number;
  reasons: string[];
  /** Already part of this trip (linked earlier). */
  linked: boolean;
  linkedElsewhere: string | null;
}

export interface GapItem {
  ref?: string;
  transactionId?: string;
  entryId?: string;
  date?: string | null;
  description: string;
  amount?: string;
  detail?: string;
}

export interface Gap {
  code:
    | "sheet_row_not_in_ledger"
    | "ledger_not_in_sheet"
    | "funding_not_recorded"
    | "funding_without_bank_source"
    | "topup_without_wallet"
    | "wallet_spending_without_funding"
    | "money_back_not_linked"
    | "missing_split"
    | "split_not_applied"
    | "missing_paid_by"
    | "missing_date"
    | "missing_sgd_amount"
    | "suspicious_fx_rate"
    | "already_in_trip"
    | "duplicate_in_sheet"
    | "reused_reference"
    | "linked_to_another_trip"
    | "totals_mismatch";
  severity: "high" | "medium" | "info";
  title: string;
  /** How many there are; items lists the first MAX_GAP_ITEMS. */
  count: number;
  items: GapItem[];
  fix: string;
}

export const MAX_GAP_ITEMS = 40;

export interface TotalsLine {
  label: string;
  currency: string;
  sheetFigure: number | null;
  sheetFigureRef: string | null;
  fromSheetRows: number | null;
  fortuna: number | null;
  matches: boolean | null;
}

const DAY = 86_400_000;
const day = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY;
const round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
const wholeUnits = (currency: string) => ["JPY", "KRW", "VND", "IDR"].includes(currency);
export const money = (value: number | null | undefined, currency: string) =>
  value === null || value === undefined
    ? "—"
    : `${currency} ${value.toLocaleString("en-SG", {
        minimumFractionDigits: wholeUnits(currency) ? 0 : 2,
        maximumFractionDigits: wholeUnits(currency) ? 0 : 2,
      })}`;

const COUNTRY_MARKERS: Record<string, string[]> = {
  JPY: ["JP", "JPN", "JAPAN", "TOKYO", "OSAKA", "FUKUOKA", "KYOTO"],
  KRW: ["KR", "KOR", "KOREA", "SEOUL"],
  THB: ["TH", "THA", "THAILAND", "BANGKOK"],
  MYR: ["MY", "MYS", "MALAYSIA"],
  TWD: ["TW", "TWN", "TAIWAN", "TAIPEI"],
  HKD: ["HK", "HKG", "HONG KONG"],
  USD: ["US", "USA"],
  GBP: ["GB", "GBR", "UK", "LONDON"],
  AUD: ["AU", "AUS", "AUSTRALIA"],
  IDR: ["ID", "IDN", "INDONESIA", "BALI"],
  VND: ["VN", "VNM", "VIETNAM"],
};
const BOOKING =
  /airbnb|booking\.com|agoda|trip\.com|expedia|klook|kkday|hotel|hostel|ryokan|airline|airways|cathay|scoot|jetstar|singapore air|\bsia\b|car rental|rentalcar|travel insurance|insurance.*travel|\bjr pass/i;
const WALLET = /youtrip|revolut|\bwise\b|transferwise|money ?changer|exchange|forex|remit|top.?up|\batm\b|cash withdrawal|\bwdl\b|instarem|amaze/i;
const REFUND = /refund|reversal|reversed|rebate|chargeback|cashback|returned/i;
const TRANSFER_IN = /paynow|transfer|\bfast\b|giro|paylah|\bibg\b|\bfrom\b/i;

function words(value: string) {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !["the", "and", "for", "two", "with", "trip", "sgd", "jpy", "pte", "ltd"].includes(word));
}

/** How alike a sheet row's merchant and a ledger description are (0–1). */
export function merchantSimilarity(row: { merchant: string | null; description: string }, transaction: LedgerTransaction) {
  const left = new Set(words(row.merchant ?? row.description));
  const right = new Set(words(`${transaction.description} ${transaction.label ?? ""}`));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if ([...right].some((other) => other === word || other.startsWith(word) || word.startsWith(other))) shared += 1;
  return Math.min(1, shared / Math.min(left.size, right.size));
}

function hasMarker(transaction: LedgerTransaction, currencies: string[]) {
  const text = ` ${transaction.description.toUpperCase()} `;
  return currencies.some((currency) => (COUNTRY_MARKERS[currency] ?? []).some((marker) => new RegExp(`[^A-Z]${marker}[^A-Z]`).test(text)));
}

/** Ledger transactions around the trip that look like part of it, grouped and explained. */
export function classifyLedger(
  ledger: LedgerTransaction[],
  trip: Pick<TripRecord, "id" | "startDate" | "endDate" | "participants">,
  currencies: string[],
): LedgerCandidate[] {
  const start = day(trip.startDate);
  const end = day(trip.endDate ?? trip.startDate);
  const foreign = currencies.filter((currency) => currency !== "SGD");
  const people = trip.participants.map((name) => name.toLowerCase()).filter((name) => name.length >= 3);
  const candidates: LedgerCandidate[] = [];
  for (const transaction of ledger) {
    const d = day(transaction.date);
    const within = (from: number, to: number) => d >= start + from && d <= end + to;
    const linked = transaction.usedBy?.tripId === trip.id;
    const linkedElsewhere = transaction.usedBy && !linked ? transaction.usedBy.tripName : null;
    const text = `${transaction.description} ${transaction.label ?? ""}`;
    const foreignCharge = !!transaction.originalCurrency && foreign.includes(transaction.originalCurrency.toUpperCase());
    let found: Pick<LedgerCandidate, "group" | "entryType" | "reason" | "confidence"> | null = null;
    if ((transaction.amountOut ?? 0) > 0) {
      if (WALLET.test(text) && within(-30, 0) && !foreignCharge)
        found = { group: "inputs", entryType: "funding_in", reason: "Looks like a wallet top-up or cash bought for the trip", confidence: 0.75 };
      else if (foreignCharge && within(-2, 7))
        found = { group: "spending", entryType: "spending", reason: `Charged in ${transaction.originalCurrency} during the trip`, confidence: 0.95 };
      else if (hasMarker(transaction, foreign) && within(-1, 5))
        found = { group: "spending", entryType: "spending", reason: "A charge from the trip's country during the trip", confidence: 0.85 };
      else if (BOOKING.test(text) && within(-240, 0))
        found = { group: "spending", entryType: "spending", reason: "Looks like a booking for the trip (flights, stay, car, insurance)", confidence: 0.7 };
      else if (/travel|flight|accommodation|holiday/i.test(transaction.category ?? "") && within(-120, 3))
        found = { group: "spending", entryType: "spending", reason: `Categorised ${transaction.category} around the trip`, confidence: 0.6 };
    } else if ((transaction.amountIn ?? 0) > 0 && within(0, 45)) {
      const person = people.find((name) => text.toLowerCase().includes(name));
      if (person && TRANSFER_IN.test(text))
        found = { group: "outputs", entryType: "settlement", reason: `Money from ${person[0].toUpperCase()}${person.slice(1)}: a repayment for the trip?`, confidence: 0.8 };
      else if (foreignCharge || (REFUND.test(text) && hasMarker(transaction, foreign)))
        found = { group: "outputs", entryType: "reimbursement", reason: "A refund of a trip charge", confidence: 0.8 };
      else if (WALLET.test(text))
        found = { group: "outputs", entryType: "funding_out", reason: "Money back from a wallet or a conversion back to SGD", confidence: 0.7 };
      else if (REFUND.test(text) && within(0, 30))
        found = { group: "outputs", entryType: "reimbursement", reason: "A refund soon after the trip", confidence: 0.55 };
    }
    if (!found && linked) {
      const incoming = (transaction.amountIn ?? 0) > 0;
      found = {
        group: incoming ? "outputs" : transaction.usedBy?.as === "funding" ? "inputs" : "spending",
        entryType: incoming ? "reimbursement" : transaction.usedBy?.as === "funding" ? "funding_in" : "spending",
        reason: "Already part of this trip",
        confidence: 1,
      };
    }
    if (found) candidates.push({ ...found, transactionId: transaction.id, linked, linkedElsewhere, transaction });
  }
  return candidates.sort((a, b) => a.transaction.date.localeCompare(b.transaction.date));
}

function amountScore(row: TripSheetRow, transaction: LedgerTransaction) {
  const out = transaction.amountOut ?? 0;
  if (
    transaction.originalCurrency &&
    row.localAmount !== null &&
    transaction.originalCurrency.toUpperCase() === row.localCurrency &&
    transaction.originalAmount !== null
  ) {
    const diff = Math.abs(transaction.originalAmount - row.localAmount);
    if (diff <= Math.max(1, row.localAmount * 0.005)) return { score: 1, reason: `Same ${row.localCurrency} amount` };
  }
  const sgd = row.localCurrency === "SGD" ? row.localAmount : row.sgdAmount;
  if (!sgd || !out) return { score: 0, reason: "" };
  const diff = Math.abs(out - sgd);
  if (diff <= 0.01) return { score: 1, reason: "Same SGD amount" };
  if (row.localCurrency === "SGD") return diff / sgd <= 0.01 ? { score: 0.6, reason: "SGD amount within 1%" } : { score: 0, reason: "" };
  // A card's rate differs from the sheet's own rate: allow for it.
  const relative = diff / sgd;
  if (relative <= 0.03) return { score: 0.85, reason: `SGD amount within ${round(relative * 100, 1)}% (exchange rate)` };
  if (relative <= 0.07) return { score: 0.6, reason: `SGD amount within ${round(relative * 100, 1)}% (exchange rate)` };
  return { score: 0, reason: "" };
}

function dateScore(row: TripSheetRow, transaction: LedgerTransaction, trip: Pick<TripRecord, "startDate" | "endDate">) {
  if (!row.date) {
    const d = day(transaction.date);
    const ok = row.preTrip
      ? d >= day(trip.startDate) - 240 && d <= day(trip.startDate) + 1
      : d >= day(trip.startDate) - 1 && d <= day(trip.endDate ?? trip.startDate) + 7;
    return ok ? { score: 0.5, reason: "No date on the row" } : { score: 0, reason: "" };
  }
  const lag = day(transaction.date) - day(row.date);
  const days = `${Math.abs(lag)} day${Math.abs(lag) === 1 ? "" : "s"} apart`;
  if (lag === 0) return { score: 1, reason: "Same day" };
  if (lag >= -1 && lag <= 2) return { score: 0.85, reason: days };
  if (lag >= -2 && lag <= 4) return { score: 0.6, reason: `${days} (card posting)` };
  if (lag >= -3 && lag <= 7) return { score: 0.4, reason: days };
  return { score: 0, reason: "" };
}

/** Pairs each card- or bank-paid sheet row with at most one ledger debit, best matches first. */
export function matchSheetRows(
  rows: TripSheetRow[],
  ledger: LedgerTransaction[],
  trip: Pick<TripRecord, "id" | "startDate" | "endDate">,
): RowMatch[] {
  const pairs: RowMatch[] = [];
  for (const row of rows) {
    if (row.paymentKind !== "bank") continue;
    for (const transaction of ledger) {
      if (!((transaction.amountOut ?? 0) > 0)) continue;
      const amount = amountScore(row, transaction);
      if (!amount.score) continue;
      const date = dateScore(row, transaction, trip);
      if (!date.score) continue;
      const merchant = merchantSimilarity(row, transaction);
      const confidence = round(0.55 * amount.score + 0.25 * date.score + 0.2 * merchant, 2);
      if (confidence < 0.55) continue;
      pairs.push({
        ref: row.ref,
        transactionId: transaction.id,
        confidence,
        reasons: [amount.reason, date.reason, ...(merchant >= 0.5 ? ["Same merchant"] : [])].filter(Boolean),
        linked: transaction.usedBy?.tripId === trip.id,
        linkedElsewhere: transaction.usedBy && transaction.usedBy.tripId !== trip.id ? transaction.usedBy.tripName : null,
      });
    }
  }
  pairs.sort((a, b) => b.confidence - a.confidence || a.ref.localeCompare(b.ref));
  const usedRows = new Set<string>();
  const usedTransactions = new Set<string>();
  const matches: RowMatch[] = [];
  for (const pair of pairs) {
    if (usedRows.has(pair.ref) || usedTransactions.has(pair.transactionId)) continue;
    usedRows.add(pair.ref);
    usedTransactions.add(pair.transactionId);
    matches.push(pair);
  }
  return matches;
}

/** The bank debit that paid for each sheet exchange or top-up, when one is in the ledger. */
export function matchFundings(fundings: TripSheetFunding[], ledger: LedgerTransaction[], trip: Pick<TripRecord, "startDate" | "endDate">) {
  const used = new Set<string>();
  const matches = new Map<string, LedgerTransaction>();
  for (const funding of fundings) {
    if (funding.kind === "carry_over" || !funding.paidAmount) continue;
    const paid = funding.paidAmount;
    const from = funding.date ? day(funding.date) - 14 : day(trip.startDate) - 45;
    const to = funding.date ? day(funding.date) + 3 : day(trip.endDate ?? trip.startDate);
    const match = ledger
      .filter((t) => !used.has(t.id) && (t.amountOut ?? 0) > 0 && day(t.date) >= from && day(t.date) <= to)
      .filter((t) => Math.abs((t.amountOut ?? 0) - paid) <= Math.max(0.02, paid * 0.01))
      .sort((a, b) => Math.abs((a.amountOut ?? 0) - paid) - Math.abs((b.amountOut ?? 0) - paid))[0];
    if (match) {
      used.add(match.id);
      matches.set(funding.ref, match);
    }
  }
  return matches;
}

const rowAmount = (row: TripSheetRow) =>
  row.localCurrency === "SGD" ? money(row.localAmount, "SGD") : `${money(row.localAmount, row.localCurrency)} (${money(row.sgdAmount, "SGD")})`;
const rowItem = (row: TripSheetRow, detail?: string): GapItem => ({
  ref: row.ref,
  date: row.date,
  description: [row.merchant, row.description].filter(Boolean).join(" — "),
  amount: rowAmount(row),
  ...(detail ? { detail } : {}),
});
const transactionItem = (transaction: LedgerTransaction, detail?: string): GapItem => ({
  transactionId: transaction.id,
  date: transaction.date,
  description: transaction.label || transaction.description,
  amount: (transaction.amountOut ?? 0) > 0 ? `-${money(transaction.amountOut, transaction.currency)}` : `+${money(transaction.amountIn, transaction.currency)}`,
  ...(detail ? { detail } : {}),
});

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
}

/** The sheet's own totals: sections whose "total" row isn't the sum of the rows above it. */
export function checkSheetFigures(figures: SummaryFigure[]) {
  const problems: Array<{ figure: SummaryFigure; expected: number; index: number }> = [];
  const sections = new Map<string, SummaryFigure[]>();
  for (const figure of figures) sections.set(figure.section ?? "", [...(sections.get(figure.section ?? "") ?? []), figure]);
  for (const list of sections.values()) {
    const totalIndex = list.findIndex((figure) => /total|full|overall|grand/i.test(figure.label));
    if (totalIndex <= 0) continue;
    const total = list[totalIndex];
    const parts = list.slice(0, totalIndex).filter((figure) => !/rate|\bper\b|difference|remaining|counted|invalid|unsplit/i.test(figure.label));
    if (parts.length < 2) continue;
    total.values.forEach((value, index) => {
      const values = parts.map((part) => part.values[index]).filter((v) => typeof v === "number");
      if (values.length !== parts.length) return;
      const expected = round(values.reduce((sum, v) => sum + v, 0), 2);
      if (Math.abs(expected - value) > Math.max(0.02, Math.abs(expected) * 0.0005)) problems.push({ figure: total, expected, index });
    });
  }
  return problems;
}

export interface GapReportInput {
  sheet: TripSheet;
  trip: TripRecord;
  ledger: LedgerTransaction[];
  entries: TripEntryRecord[];
  fundings: TripFundingRecord[];
}

export interface GapReport {
  trip: { id: string; name: string; startDate: string; endDate: string | null };
  matches: Array<RowMatch & { row: GapItem; transaction: GapItem }>;
  fundingMatches: Array<{ ref: string; transaction: GapItem; recordedFundingId: string | null }>;
  candidates: { spending: number; inputs: number; outputs: number };
  gaps: Gap[];
  totals: TotalsLine[];
  /** Trip entries the sheet splits but the trip doesn't, with the sheet's split. */
  unappliedSplits: Array<{ ref: string; entryId: string; split: NonNullable<TripSheetRow["split"]> }>;
  /** Transactions to show with show_component transaction_list (filters.transactionIds), by gap. */
  show: Record<string, string[]>;
  summary: string[];
}

/** Everything that doesn't line up between the sheet, the ledger and the trip. */
export function buildGapReport(input: GapReportInput): GapReport {
  const { sheet, trip, ledger, entries, fundings } = input;
  const byId = new Map(ledger.map((transaction) => [transaction.id, transaction]));
  const rowsByRef = new Map(sheet.rows.map((row) => [row.ref, row]));
  const currencies = [...new Set([...sheet.currencies, ...trip.wallets.map((wallet) => wallet.currency)])];
  const matches = matchSheetRows(sheet.rows, ledger, trip);
  const matchByRef = new Map(matches.map((match) => [match.ref, match]));
  const matchedTransactions = new Set(matches.map((match) => match.transactionId));
  const fundingMatches = matchFundings(sheet.fundings, ledger, trip);
  const fundingRefByTransaction = new Map([...fundingMatches].map(([ref, transaction]) => [transaction.id, ref]));
  for (const transaction of fundingMatches.values()) matchedTransactions.add(transaction.id);
  // People named in the sheet count as the trip's, so their repayments are recognised before they are added.
  const candidates = classifyLedger(ledger, { ...trip, participants: [...new Set([...trip.participants, ...sheet.people.others])] }, currencies);
  const gaps: Gap[] = [];
  const add = (gap: Omit<Gap, "count">) => {
    if (gap.items.length) gaps.push({ ...gap, count: gap.items.length, items: gap.items.slice(0, MAX_GAP_ITEMS) });
  };

  // Sheet rows already in the trip: by the sheet row they were staged from, or by amount and day.
  const entryBySheetRef = new Map(entries.filter((entry) => entry.sheetRef).map((entry) => [entry.sheetRef as string, entry]));
  const inTrip = new Map<string, TripEntryRecord>();
  for (const row of sheet.rows) {
    const bySheet = entryBySheetRef.get(row.ref);
    if (bySheet) {
      inTrip.set(row.ref, bySheet);
      continue;
    }
    if (row.paymentKind === "bank") continue;
    const same = entries.find(
      (entry) =>
        entry.type === "spending" &&
        !entry.sheetRef &&
        entry.localCurrency === row.localCurrency &&
        row.localAmount !== null &&
        Math.abs(entry.localAmount - row.localAmount) < 0.005 &&
        (!row.date || entry.date === row.date),
    );
    if (same) inTrip.set(row.ref, same);
  }
  add({
    code: "already_in_trip",
    severity: "info",
    title: "Sheet rows already in the trip",
    items: [...inTrip].map(([ref, entry]) =>
      rowItem(rowsByRef.get(ref)!, entry.sheetRef ? "Added to the trip from this sheet" : `Same amount and day as the trip entry "${entry.description}"`),
    ),
    fix: "Staging skips rows that came from this sheet before. Check the others are the same purchase; staging them would add them a second time.",
  });

  // Card or bank rows with no ledger transaction.
  const unmatched = sheet.rows.filter((row) => row.paymentKind === "bank" && !matchByRef.has(row.ref));
  add({
    code: "sheet_row_not_in_ledger",
    severity: "high",
    title: "Card or bank payments in the sheet with no matching bank transaction",
    items: unmatched.map((row) =>
      rowItem(row, row.preTrip ? "Paid before the trip; nothing in the ledger matches its amount" : `Paid by ${row.payment ?? "card or bank"}; nothing in the ledger matches`),
    ),
    fix: "If the card's statement isn't imported yet, import it and check again. If it was paid in cash, mark the row's payment as cash. If it was charged in another currency, add it to the trip as an entry with its rate.",
  });
  add({
    code: "linked_to_another_trip",
    severity: "medium",
    title: "Matching bank transactions that belong to another trip",
    items: matches
      .filter((match) => match.linkedElsewhere)
      .map((match) => rowItem(rowsByRef.get(match.ref)!, `Matches "${byId.get(match.transactionId)?.description}" in ${match.linkedElsewhere}`)),
    fix: "Move the transaction to this trip from the other trip's entries, or tell me the match is wrong.",
  });

  // Ledger transactions that look like the trip's but aren't in the sheet or the trip.
  const strays = candidates.filter(
    (c) => c.group === "spending" && !c.linked && !c.linkedElsewhere && !matchedTransactions.has(c.transactionId) && c.confidence >= 0.6,
  );
  add({
    code: "ledger_not_in_sheet",
    severity: "medium",
    title: "Bank transactions around the trip that look like trip spending but aren't in the sheet or the trip",
    items: strays.map((c) => transactionItem(c.transaction, `${c.reason} (${Math.round(c.confidence * 100)}%)`)),
    fix: "Link the ones that belong to the trip (I can propose it), or leave them out if they don't.",
  });

  // Funding: the sheet's exchanges, bank top-ups and wallet balances.
  const fundingBySheetRef = new Map(fundings.filter((f) => f.sheetRef).map((f) => [f.sheetRef as string, f]));
  const recordedFunding = (funding: TripSheetFunding) =>
    fundingBySheetRef.get(funding.ref) ??
    fundings.find((f) => !f.sheetRef && f.destinationCurrency === funding.receivedCurrency && Math.abs(f.destinationAmount - funding.receivedAmount) < 0.005) ??
    null;
  const fundingLabel = (funding: TripSheetFunding) =>
    `${funding.kind === "carry_over" ? "Carried over" : funding.kind === "top_up" ? "Top-up" : "Exchange"}${funding.source ? ` at ${funding.source}` : ""}`;
  add({
    code: "funding_not_recorded",
    severity: "high",
    title: "Cash exchanges, top-ups and carried-over money in the sheet that the trip doesn't have",
    items: sheet.fundings
      .filter((funding) => !recordedFunding(funding))
      .map((funding) => ({
        ref: funding.ref,
        date: funding.date,
        description: fundingLabel(funding),
        amount: `${money(funding.receivedAmount, funding.receivedCurrency)}${funding.paidAmount ? ` for ${money(funding.paidAmount, funding.paidCurrency)}` : ""}`,
        ...(fundingMatches.get(funding.ref) ? { transactionId: fundingMatches.get(funding.ref)!.id, detail: `Paid by "${fundingMatches.get(funding.ref)!.description}"` } : {}),
      })),
    fix: "Record them as fundings of the trip's cash wallet (I can propose it); carried-over money can come from the earlier trip's wallet instead.",
  });
  add({
    code: "funding_without_bank_source",
    severity: "medium",
    title: "Exchanges with no bank debit or withdrawal for the SGD paid",
    items: sheet.fundings
      .filter((funding) => funding.kind !== "carry_over" && funding.paidAmount && !fundingMatches.has(funding.ref))
      .map((funding) => ({
        ref: funding.ref,
        date: funding.date,
        description: `${fundingLabel(funding)}${funding.date ? "" : " (no date)"}`,
        amount: `${money(funding.paidAmount, funding.paidCurrency)} → ${money(funding.receivedAmount, funding.receivedCurrency)}`,
        detail: "No bank debit or ATM withdrawal of this SGD amount around then",
      })),
    fix: "If it was paid with SGD cash, the withdrawal may have been a different amount: point me to it. Otherwise the funding stays without a bank source, which is right for cash you already had.",
  });
  const recordedBankIds = new Set(fundings.map((f) => f.bankTransactionId).filter(Boolean));
  add({
    code: "topup_without_wallet",
    severity: "medium",
    title: "Top-ups or cash withdrawals before the trip that aren't a funding of any wallet",
    items: candidates
      .filter((c) => c.group === "inputs" && !c.linked && !c.linkedElsewhere && !recordedBankIds.has(c.transactionId))
      .map((c) =>
        transactionItem(c.transaction, fundingRefByTransaction.has(c.transactionId) ? `Pays for the exchange on ${fundingRefByTransaction.get(c.transactionId)}` : c.reason),
      ),
    fix: "Link each to the wallet it funded (I can propose it), or tell me it isn't for this trip.",
  });
  const walletProblems: GapItem[] = [];
  for (const currency of currencies.filter((c) => c !== "SGD")) {
    const fundedIn = sheet.fundings.filter((f) => f.receivedCurrency === currency).reduce((sum, f) => sum + f.receivedAmount, 0);
    const spent = sheet.rows.filter((row) => row.paymentKind === "cash" && row.localCurrency === currency).reduce((sum, row) => sum + (row.localAmount ?? 0), 0);
    if (spent > fundedIn + 0.5)
      walletProblems.push({
        description: `${currency} cash in the sheet`,
        amount: `${money(spent, currency)} spent, ${money(fundedIn, currency)} funded`,
        detail: "More cash was spent than the sheet says was bought",
      });
  }
  for (const wallet of trip.wallets) {
    if (wallet.balance !== null && wallet.balance < -0.5)
      walletProblems.push({ description: `${wallet.name} wallet in Fortuna`, amount: money(wallet.balance, wallet.currency), detail: "Its spending exceeds what's funded" });
  }
  add({
    code: "wallet_spending_without_funding",
    severity: "high",
    title: "Wallet spending with no funding source",
    items: walletProblems,
    fix: "Record the missing exchange or top-up as a funding of the wallet.",
  });

  // Money back and repayments.
  add({
    code: "money_back_not_linked",
    severity: "medium",
    title: "Money back, refunds or repayments after the trip that aren't linked",
    items: candidates
      .filter((c) => c.group === "outputs" && !c.linked && !c.linkedElsewhere)
      .map((c) => {
        // A repayment of exactly what the sheet says a person owes.
        const owed = sheet.figures.find(
          (f) => sheet.people.others.some((p) => p.toLowerCase() === f.label.trim().toLowerCase()) && f.values.some((v) => Math.abs(v - (c.transaction.amountIn ?? 0)) <= 0.05),
        );
        return transactionItem(c.transaction, owed ? `${c.reason} It equals ${owed.label}'s total in the sheet (${owed.ref}).` : c.reason);
      }),
    fix: "Link refunds to the trip and repayments to the person they came from (I can propose both).",
  });

  // Splits and payers.
  add({
    code: "missing_split",
    severity: "medium",
    title: "Rows that don't say how they're split",
    items: sheet.rows.filter((row) => !row.split && sheet.people.others.length > 0).map((row) => rowItem(row)),
    fix: "Tell me the split for these, or leave them as yours alone.",
  });
  // Sheet splits the trip doesn't have yet: rows staged or linked without their split.
  const entryByTransaction = new Map(entries.filter((e) => e.sourceTransactionId).map((e) => [e.sourceTransactionId as string, e]));
  const unsplit: Array<GapItem & { split: NonNullable<TripSheetRow["split"]> }> = [];
  for (const row of sheet.rows) {
    if (!row.split || row.split.mineOnly) continue;
    const match = matchByRef.get(row.ref);
    const entry = entryBySheetRef.get(row.ref) ?? (match ? entryByTransaction.get(match.transactionId) : undefined);
    if (entry && entry.type === "spending" && !entry.split) unsplit.push({ ...rowItem(row, `The trip entry "${entry.description}" isn't split`), entryId: entry.id, split: row.split });
  }
  add({
    code: "split_not_applied",
    severity: "medium",
    title: "Rows split in the sheet that aren't split in the trip",
    items: unsplit.map(({ split: _split, ...item }) => item),
    fix: "Apply the sheet's splits (I can propose it), so the others' shares count as what they owe you.",
  });
  if (sheet.people.others.length && !sheet.mappings.some((mapping) => mapping.columns.paidBy)) {
    add({
      code: "missing_paid_by",
      severity: "info",
      title: "The sheet doesn't say who paid",
      items: [
        {
          description: `Assumed ${sheet.people.me ?? "you"} paid every row; ${sheet.people.others.join(", ")} ${sheet.people.others.length === 1 ? "owes" : "owe"} ${sheet.people.others.length === 1 ? "a" : "their"} share`,
        },
      ],
      fix: `If ${sheet.people.others.join(" or ")} paid some rows, tell me which: they become their payments, not yours.`,
    });
  }
  add({
    code: "missing_date",
    severity: "medium",
    title: "Rows with no date",
    items: [
      ...sheet.rows
        .filter((row) => !row.date)
        .map((row) => {
          const match = matchByRef.get(row.ref);
          return rowItem(row, match ? `Its bank transaction is dated ${byId.get(match.transactionId)?.date}` : row.paymentKind === "cash" ? "Can't be staged without a date" : undefined);
        }),
      ...sheet.fundings
        .filter((funding) => !funding.date)
        .map((funding) => ({ ref: funding.ref, date: null, description: fundingLabel(funding), amount: money(funding.receivedAmount, funding.receivedCurrency) })),
    ],
    fix: "Give me their dates. Rows matched to a bank transaction take its date; cash rows need one before staging, and undated fundings are dated at the trip's start.",
  });

  // Exchange rates.
  add({
    code: "missing_sgd_amount",
    severity: "medium",
    title: "Foreign amounts with no SGD value",
    items: sheet.rows.filter((row) => row.localCurrency !== "SGD" && row.sgdAmount === null).map((row) => rowItem(row)),
    fix: "Give an SGD amount for these, or I'll value them at the rate the sheet's own exchanges paid.",
  });
  const fxItems: GapItem[] = [];
  for (const currency of currencies.filter((c) => c !== "SGD")) {
    const rated = sheet.rows.filter((row) => row.localCurrency === currency && row.localAmount && row.sgdAmount);
    const typical = median(rated.map((row) => (row.sgdAmount as number) / (row.localAmount as number)));
    const exchanges = sheet.fundings.filter((f) => f.receivedCurrency === currency && f.paidAmount && f.paidCurrency === "SGD");
    const bought = exchanges.reduce((sum, f) => sum + f.receivedAmount, 0);
    const fundingRate = bought ? exchanges.reduce((sum, f) => sum + (f.paidAmount as number), 0) / bought : null;
    const reference = fundingRate ?? typical;
    if (!reference) continue;
    for (const row of rated) {
      const rate = (row.sgdAmount as number) / (row.localAmount as number);
      const off = Math.abs(rate - reference) / reference;
      // Small amounts round to the cent: only flag a real difference.
      if (off > 0.05 && Math.abs((row.sgdAmount as number) - (row.localAmount as number) * reference) > 0.05)
        fxItems.push(rowItem(row, `Rate ${rate.toPrecision(4)} vs ${reference.toPrecision(4)} SGD per ${currency} (${Math.round(off * 100)}% off)`));
    }
    if (fundingRate && typical && Math.abs(typical - fundingRate) / fundingRate > 0.02)
      fxItems.push({ description: `Typical ${currency} rate in the sheet`, detail: `${typical.toPrecision(4)} vs ${fundingRate.toPrecision(4)} from its own exchanges` });
  }
  add({
    code: "suspicious_fx_rate",
    severity: "medium",
    title: "SGD values at an unusual exchange rate",
    items: fxItems,
    fix: "Check the SGD amount on these rows; the trip keeps the sheet's SGD value as given.",
  });

  // Duplicates within the sheet and references reused across rows.
  const seen = new Map<string, TripSheetRow>();
  const duplicateItems: GapItem[] = [];
  for (const row of sheet.rows) {
    if (!row.date) continue;
    const key = [row.date, row.localCurrency, row.localAmount, (row.merchant ?? row.description).toLowerCase()].join("|");
    const first = seen.get(key);
    if (first) duplicateItems.push(rowItem(row, `Same day, amount and merchant as ${first.ref}`));
    else seen.set(key, row);
  }
  add({
    code: "duplicate_in_sheet",
    severity: "medium",
    title: "Possible duplicate rows in the sheet",
    items: duplicateItems,
    fix: "Delete one of each pair in the sheet, or tell me they're two purchases.",
  });
  const byReference = new Map<string, string[]>();
  for (const row of sheet.rows) for (const reference of new Set(row.references)) byReference.set(reference, [...(byReference.get(reference) ?? []), row.ref]);
  // One item per set of rows sharing references, not one per reference.
  const shared = new Map<string, string[]>();
  for (const [reference, refs] of byReference) if (refs.length > 1) shared.set(refs.join(", "), [...(shared.get(refs.join(", ")) ?? []), reference]);
  add({
    code: "reused_reference",
    severity: "info",
    title: "Receipt references used by more than one row",
    items: [...shared].map(([refs, references]) => ({
      ref: refs.split(", ")[refs.split(", ").length - 1],
      description: `${refs} share ${references.length === 1 ? "a reference" : `${references.length} references`}`,
      detail: `${references.slice(0, 3).map((r) => `"${r}"`).join(", ")}: copied by mistake?`,
    })),
    fix: "Correct the references in the sheet; they don't change the trip.",
  });

  // Totals: the sheet's own figures, its rows, and the trip in Fortuna.
  const totals: TotalsLine[] = [];
  const sum = (rows: TripSheetRow[], field: "localAmount" | "sgdAmount") => round(rows.reduce((total, row) => total + (row[field] ?? 0), 0), 2);
  const figure = (test: (f: SummaryFigure) => boolean) => sheet.figures.find(test) ?? null;
  const line = (label: string, currency: string, rows: number | null, found: SummaryFigure | null, index = 0, fortuna: number | null = null) => {
    const sheetFigure = found?.values[index] ?? null;
    const compare = [sheetFigure, rows, fortuna].filter((v): v is number => v !== null);
    totals.push({
      label,
      currency,
      sheetFigure,
      sheetFigureRef: found?.ref ?? null,
      fromSheetRows: rows,
      fortuna,
      matches: compare.length > 1 ? compare.every((v) => Math.abs(v - compare[0]) <= Math.max(0.05, Math.abs(compare[0]) * 0.001)) : null,
    });
  };
  const tripRows = sheet.rows.filter((row) => !row.preTrip);
  for (const currency of currencies.filter((c) => c !== "SGD")) {
    const cash = tripRows.filter((row) => row.paymentKind === "cash" && row.localCurrency === currency);
    const card = tripRows.filter((row) => row.paymentKind === "bank" && row.localCurrency === currency);
    if (cash.length) line(`Cash spending (${currency})`, currency, sum(cash, "localAmount"), figure((f) => /cash/i.test(f.label) && /spend/i.test(f.label)));
    if (card.length) line(`Card spending (${currency})`, currency, sum(card, "localAmount"), figure((f) => /card/i.test(f.label)));
    const exchanges = sheet.fundings.filter((f) => f.receivedCurrency === currency && f.kind !== "carry_over");
    if (exchanges.length) {
      line(`${currency} bought`, currency, round(exchanges.reduce((s, f) => s + f.receivedAmount, 0)), figure((f) => /received|bought/i.test(f.label)));
      line(`SGD paid for ${currency}`, "SGD", round(exchanges.reduce((s, f) => s + (f.paidAmount ?? 0), 0)), figure((f) => /sgd/i.test(f.label) && /exchang|paid/i.test(f.label)));
    }
    const carried = sheet.fundings.filter((f) => f.receivedCurrency === currency && f.kind === "carry_over");
    if (carried.length) line(`${currency} carried over`, currency, round(carried.reduce((s, f) => s + f.receivedAmount, 0)), figure((f) => /carr/i.test(f.label)));
  }
  for (const currency of currencies.filter((c) => c !== "SGD")) {
    const cashWallets = trip.wallets.filter((w) => w.currency.toUpperCase() === currency && /cash/i.test(w.name));
    const counted = figure((f) => /cash/i.test(f.label) && /counted|remaining|left|closing/i.test(f.label));
    if (!counted && !cashWallets.length) continue;
    const fundedIn = sheet.fundings.filter((f) => f.receivedCurrency === currency).reduce((sum, f) => sum + f.receivedAmount, 0);
    const spentCash = sheet.rows.filter((row) => row.paymentKind === "cash" && row.localCurrency === currency).reduce((sum, row) => sum + (row.localAmount ?? 0), 0);
    line(
      `Cash left (${currency})`,
      currency,
      round(fundedIn - spentCash),
      counted,
      0,
      cashWallets.length ? round(cashWallets.reduce((sum, w) => sum + (w.balance ?? 0), 0)) : null,
    );
  }
  const preTrip = sheet.rows.filter((row) => row.preTrip);
  if (preTrip.length) line("Pre-trip spending (SGD)", "SGD", sum(preTrip, "sgdAmount"), figure((f) => /pre.?trip/i.test(f.section ?? "") && /total/i.test(f.label)));
  const tripSgd = round(tripRows.reduce((total, row) => total + (row.localCurrency === "SGD" ? row.localAmount ?? 0 : row.sgdAmount ?? 0), 0));
  if (tripRows.length) line("Trip spending (SGD)", "SGD", tripSgd, figure((f) => /total spending/i.test(f.label) && f.values.length > 1), 1);
  line(
    "All spending (SGD)",
    "SGD",
    round(tripSgd + sum(preTrip, "sgdAmount")),
    figure((f) => /full|grand|overall/i.test(f.label)),
    0,
    trip.totals ? round(trip.totals.totalSpent) : null,
  );
  const figureProblems = checkSheetFigures(sheet.figures).map(({ figure: f, expected, index }) => ({
    ref: f.ref,
    description: `${f.section ? `${f.section.replace(/\s+/g, " ")}: ` : ""}${f.label}`,
    amount: String(f.values[index]),
    detail: `The rows above it add up to ${expected}`,
  }));
  add({
    code: "totals_mismatch",
    severity: "medium",
    title: "Totals that don't add up",
    items: [
      ...figureProblems,
      ...totals
        .filter((t) => t.matches === false && !figureProblems.some((p) => p.ref === t.sheetFigureRef))
        .map((t) => ({
          ...(t.sheetFigureRef ? { ref: t.sheetFigureRef } : {}),
          description: t.label,
          detail: [
            t.sheetFigure !== null ? `sheet says ${money(t.sheetFigure, t.currency)}` : null,
            t.fromSheetRows !== null ? `its rows add up to ${money(t.fromSheetRows, t.currency)}` : null,
            t.fortuna !== null ? `the trip in Fortuna has ${money(t.fortuna, t.currency)}` : null,
          ]
            .filter(Boolean)
            .join("; "),
        })),
    ],
    fix: "A sheet total that doesn't match its own rows is a formula to fix in the sheet. A difference from Fortuna's trip closes as the rows are staged and linked.",
  });

  const order = { high: 0, medium: 1, info: 2 };
  gaps.sort((a, b) => order[a.severity] - order[b.severity]);
  const show: Record<string, string[]> = {};
  for (const gap of gaps) {
    const ids = gap.items.map((item) => item.transactionId).filter((id): id is string => Boolean(id));
    if (ids.length) show[gap.code] = ids.slice(0, 200);
  }
  if (matches.length) show.matched = matches.map((match) => match.transactionId).slice(0, 200);
  const bankRows = sheet.rows.filter((r) => r.paymentKind === "bank").length;
  const summary = [
    `${sheet.rows.length} sheet rows (${sheet.rows.length - bankRows} cash, ${bankRows} card or bank) and ${sheet.fundings.length} fundings, checked against ${trip.name}.`,
    `${matches.length} of ${bankRows} card or bank rows match a bank transaction${matches.some((m) => m.linked) ? ` (${matches.filter((m) => m.linked).length} already linked to the trip)` : ""}.`,
    ...gaps.filter((gap) => gap.code !== "already_in_trip").map((gap) => `${gap.title}: ${gap.count}.`),
  ];
  return {
    trip: { id: trip.id, name: trip.name, startDate: trip.startDate, endDate: trip.endDate },
    matches: matches.map((match) => ({ ...match, row: rowItem(rowsByRef.get(match.ref)!), transaction: transactionItem(byId.get(match.transactionId)!) })),
    fundingMatches: [...fundingMatches].map(([ref, transaction]) => ({
      ref,
      transaction: transactionItem(transaction),
      recordedFundingId: recordedFunding(sheet.fundings.find((f) => f.ref === ref)!)?.id ?? null,
    })),
    candidates: {
      spending: candidates.filter((c) => c.group === "spending").length,
      inputs: candidates.filter((c) => c.group === "inputs").length,
      outputs: candidates.filter((c) => c.group === "outputs").length,
    },
    unappliedSplits: unsplit.map((item) => ({ ref: item.ref as string, entryId: item.entryId as string, split: item.split })),
    gaps,
    totals,
    show,
    summary,
  };
}
