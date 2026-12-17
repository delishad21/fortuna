import { Prisma } from "@prisma/client";
import prisma from "../../lib/prisma";
import { question } from "./entry-decision";
import type { EntryQuestion } from "./entry-review";
import { ANY_REVIEW } from "../../lib/ledger-scope";

/**
 * Foreign-currency transactions. amountIn/amountOut always hold the local
 * currency (the user's settings currency, SGD for Johan); a purchase made in
 * another currency also keeps what was charged there in originalCurrency and
 * originalAmount. Bank alerts often give only the foreign amount, so the local
 * one is:
 * - known: the message, the user, the bank's app or a statement gave it;
 * - estimated: worked out from the rate implied by the user's own recent
 *   transactions in that currency (never an outside FX service);
 * - missing: there was nothing to estimate from; both amounts stay empty.
 * An entry whose local amount isn't known carries an "SGD amount?" question
 * with the estimate prefilled. Answering it, a correction, or a matched
 * statement row makes it known, and the value it replaces is kept in
 * metadata.previousSgdAmount. Estimated amounts count in analytics like
 * known ones; missing ones are counted on the dashboard instead.
 */

export const SGD_AMOUNT_STATUSES = ["known", "estimated", "missing"] as const;
export type SgdAmountStatus = (typeof SGD_AMOUNT_STATUSES)[number];

export const SGD_AMOUNT_SOURCES = ["message", "user", "app", "statement", "estimate"] as const;
export type SgdAmountSource = (typeof SGD_AMOUNT_SOURCES)[number];

export { SGD_ANSWER_SOURCES, type SgdAnswerSource } from "./entry-review";

/** At most this many of the latest known transactions in the currency make the rate. */
export const ESTIMATE_SAMPLE_LIMIT = 10;
/** Samples are taken from this many days before the entry's date (and a month after it). */
export const ESTIMATE_WINDOW_DAYS = 180;
const ESTIMATE_LEAD_DAYS = 31;

export type RateSample = { date: Date; originalAmount: number; localAmount: number };
export type ImpliedRate = {
  /** Local currency per unit of the foreign one. */
  rate: number;
  samples: number;
  from: string;
  to: string;
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const day = (value: Date) => value.toISOString().slice(0, 10);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The rate the samples imply: their total local amount over their total
 * foreign amount, so a ¥1 card check doesn't weigh as much as a ¥10,000 meal.
 */
export function impliedRate(samples: RateSample[]): ImpliedRate | null {
  const usable = samples.filter(
    (sample) => Number.isFinite(sample.originalAmount) && sample.originalAmount > 0 && Number.isFinite(sample.localAmount) && sample.localAmount > 0,
  );
  if (!usable.length) return null;
  const original = usable.reduce((sum, sample) => sum + sample.originalAmount, 0);
  const local = usable.reduce((sum, sample) => sum + sample.localAmount, 0);
  const dates = usable.map((sample) => day(sample.date)).sort();
  return { rate: local / original, samples: usable.length, from: dates[0], to: dates[dates.length - 1] };
}

/** The local amount at a rate, to the cent and never below one cent. */
export function estimateAmount(originalAmount: number, rate: number) {
  return Math.max(0.01, round2(originalAmount * rate));
}

/** A currency code in its stored form, or null. */
export function currencyCode(value: unknown) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

/**
 * A statement row's original (foreign) amount, when its parser gave one:
 * originalCurrency/originalAmount, or foreignCurrency/foreignAmount in
 * metadata as the Mari card parser writes them.
 */
export function rowOriginal(payload: Record<string, any>): { originalCurrency?: string; originalAmount?: number } {
  const meta = payload.metadata ?? {};
  const currency = currencyCode(payload.originalCurrency ?? meta.originalCurrency ?? meta.foreignCurrency);
  const value = Number(payload.originalAmount ?? meta.originalAmount ?? meta.foreignAmount);
  return currency && Number.isFinite(value) && value > 0 ? { originalCurrency: currency, originalAmount: round2(value) } : {};
}

export async function localCurrency(userId: string) {
  const settings = await prisma.userSettings.findUnique({ where: { userId }, select: { currency: true } });
  return currencyCode(settings?.currency) ?? "SGD";
}

/**
 * The rate implied by the user's recent transactions in the currency whose
 * local amount is known (statement rows with both amounts, entries answered
 * or confirmed), or null when there are none.
 */
export async function impliedRateFor(
  userId: string,
  currency: string,
  date: Date,
  excludeIds: string[] = [],
): Promise<ImpliedRate | null> {
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      // Rates from every entry the user has, waiting for review or not.
      ...ANY_REVIEW,
      originalCurrency: currency,
      sgdAmountStatus: "known",
      originalAmount: { gt: 0 },
      OR: [{ amountOut: { gt: 0 } }, { amountIn: { gt: 0 } }],
      date: {
        gte: new Date(date.getTime() - ESTIMATE_WINDOW_DAYS * 86_400_000),
        lte: new Date(date.getTime() + ESTIMATE_LEAD_DAYS * 86_400_000),
      },
      ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
    },
    select: { date: true, originalAmount: true, amountIn: true, amountOut: true },
    orderBy: [{ date: "desc" }, { id: "asc" }],
    take: ESTIMATE_SAMPLE_LIMIT,
  });
  return impliedRate(
    rows.map((row) => ({
      date: row.date,
      originalAmount: Number(row.originalAmount),
      localAmount: Number(row.amountOut ?? 0) || Number(row.amountIn ?? 0),
    })),
  );
}

export type LocalEstimate = { amount: number; rate: ImpliedRate } | null;

export async function estimateLocal(
  userId: string,
  currency: string,
  originalAmount: number,
  date: Date,
  excludeIds: string[] = [],
): Promise<LocalEstimate> {
  const rate = await impliedRateFor(userId, currency, date, excludeIds);
  return rate ? { amount: estimateAmount(originalAmount, rate.rate), rate } : null;
}

/** metadata.sgdEstimate: how an estimate was made. */
export function estimateRecord(estimate: NonNullable<LocalEstimate>, now = new Date()) {
  return {
    amount: estimate.amount,
    rate: Number(estimate.rate.rate.toFixed(8)),
    samples: estimate.rate.samples,
    from: estimate.rate.from,
    to: estimate.rate.to,
    at: now.toISOString(),
  };
}

const money = (value: number, currency: string) =>
  `${currency} ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * The "SGD amount?" question on an entry whose local amount isn't known. Its
 * context carries the original amount and the estimate the apps prefill; the
 * estimate is also an option, for accepting it as it is.
 */
export function sgdAmountQuestion(
  input: { local: string; originalCurrency: string; originalAmount: number; estimate: LocalEstimate },
  now = new Date(),
): EntryQuestion {
  const { estimate } = input;
  return question(
    {
      field: "sgdAmount",
      prompt: `${input.local} amount?`,
      options: estimate ? [{ id: "estimate", label: `${money(estimate.amount, input.local)} (estimate)` }] : [],
      allowOther: true,
      source: "sgd_amount",
      context: {
        originalCurrency: input.originalCurrency,
        originalAmount: input.originalAmount,
        localCurrency: input.local,
        estimate: estimate?.amount ?? null,
        ...(estimate ? { rate: Number(estimate.rate.rate.toFixed(8)), samples: estimate.rate.samples } : {}),
      },
    },
    now,
  );
}

/** Reads an answer's amount: "8.28", "S$8.28", "SGD 1,234.50". */
export function parseLocalAmount(value: string) {
  const cleaned = value.trim().replace(/^(?:[A-Z]{3}\s*)?(?:S?\$)?\s*/i, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  return amount > 0 && amount <= 9_999_999_999.99 ? amount : null;
}

/** Which side the entry's money goes: from its amounts, or metadata.direction while the amount is missing. */
export function entryDirection(entry: { amountIn: unknown; amountOut: unknown; metadata?: unknown }): "in" | "out" {
  if (Number(entry.amountIn ?? 0) > 0) return "in";
  if (Number(entry.amountOut ?? 0) > 0) return "out";
  return record(entry.metadata).direction === "in" ? "in" : "out";
}

/**
 * metadata.previousSgdAmount for a replaced local amount. The record it
 * replaces rides along one level deep as `previous`, so putting the amount
 * back to an estimate (resetSgdAmount) can restore it.
 */
function replacedAmount(metadata: Record<string, unknown>, replaced: Record<string, unknown>) {
  const earlier = record(metadata.previousSgdAmount);
  if (!Object.keys(earlier).length) return replaced;
  const { previous: _older, ...rest } = earlier;
  return { ...replaced, previous: rest };
}

type AmountRow = {
  amountIn: Prisma.Decimal | number | null;
  amountOut: Prisma.Decimal | number | null;
  sgdAmountStatus: string;
  sgdAmountSource: string | null;
  questions: unknown;
  reviewReasons: string[];
  metadata: unknown;
};

/**
 * What changes on a row when its local amount becomes known: the status and
 * source, the "SGD amount?" question and review reason go, and the value it
 * replaces (an estimate, or an earlier known amount) is kept in
 * metadata.previousSgdAmount. Pass `extraMetadata` to merge more fields in.
 */
export function knownAmountPatch(
  row: AmountRow,
  source: SgdAmountSource,
  now = new Date(),
  extraMetadata: Record<string, unknown> = {},
  /** The new amount, when known: an unchanged known amount isn't recorded as replaced. */
  nextAmount?: number,
) {
  const metadata = { ...record(row.metadata), ...extraMetadata };
  const previous = Number(row.amountOut ?? 0) || Number(row.amountIn ?? 0) || null;
  const unchanged =
    row.sgdAmountStatus === "known" && previous !== null && nextAmount !== undefined && Math.round(previous * 100) === Math.round(nextAmount * 100);
  if (!unchanged && (previous !== null || row.sgdAmountStatus !== "known"))
    metadata.previousSgdAmount = replacedAmount(metadata, {
      amount: previous,
      status: row.sgdAmountStatus,
      source: row.sgdAmountSource,
      replacedBy: source,
      at: now.toISOString(),
    });
  delete metadata.direction;
  const questions = Array.isArray(row.questions)
    ? (row.questions as Array<{ source?: string }>).filter((item) => item?.source !== "sgd_amount")
    : [];
  return {
    sgdAmountStatus: "known" as const,
    sgdAmountSource: source,
    questions: questions as unknown as Prisma.InputJsonValue,
    reviewReasons: row.reviewReasons.filter((reason) => reason !== "sgd_amount" && !(reason === "question" && !questions.length)),
    metadata: metadata as Prisma.InputJsonValue,
  };
}

/**
 * Estimates again the entries in a currency whose local amount isn't known,
 * after a known amount in it changed the implied rate: missing ones get an
 * estimate, estimated ones the new one, and their question its new prefill.
 * When no rate is left (the only known amount was put back to an estimate),
 * estimated ones go back to missing.
 */
export async function refreshEstimates(userId: string, currency: string, now = new Date()) {
  const local = await localCurrency(userId);
  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      // Mostly entries still waiting for review.
      ...ANY_REVIEW,
      originalCurrency: currency,
      sgdAmountStatus: { in: ["estimated", "missing"] },
      // Rows with links or trip records change only through an answer, which keeps those in step.
      reimbursementLinksAsExpense: { none: {} },
      reimbursementLinksAsReimbursement: { none: {} },
      tripEntries: { none: {} },
      tripFundings: { none: {} },
    },
    select: {
      id: true,
      date: true,
      originalAmount: true,
      amountIn: true,
      amountOut: true,
      metadata: true,
      questions: true,
      reviewReasons: true,
      sgdAmountStatus: true,
    },
    take: 500,
  });
  let updated = 0;
  for (const row of rows) {
    const originalAmount = Number(row.originalAmount);
    const estimate = await estimateLocal(userId, currency, originalAmount, row.date, [row.id]);
    if (!estimate && row.sgdAmountStatus !== "estimated") continue;
    const current = Number(row.amountOut ?? 0) || Number(row.amountIn ?? 0);
    if (estimate && Math.round(current * 100) === Math.round(estimate.amount * 100)) continue;
    const direction = entryDirection(row);
    const metadata: Record<string, unknown> = { ...record(row.metadata) };
    if (estimate) {
      metadata.sgdEstimate = estimateRecord(estimate, now);
      delete metadata.direction;
    } else {
      delete metadata.sgdEstimate;
      metadata.direction = direction;
    }
    const asked = sgdAmountQuestion({ local, originalCurrency: currency, originalAmount, estimate }, now);
    const questions = Array.isArray(row.questions) ? (row.questions as EntryQuestion[]) : [];
    const previous = questions.find((item) => item?.source === "sgd_amount");
    // The question keeps its id, so an answer in flight still finds it.
    const nextQuestions = previous
      ? questions.map((item) => (item === previous ? { ...asked, id: previous.id, createdAt: previous.createdAt } : item))
      : [...questions, asked];
    await prisma.transaction.update({
      where: { id: row.id },
      data: {
        ...(!estimate
          ? { amountIn: null, amountOut: null }
          : direction === "in"
            ? { amountIn: estimate.amount, amountOut: null }
            : { amountOut: estimate.amount, amountIn: null }),
        sgdAmountStatus: estimate ? "estimated" : "missing",
        sgdAmountSource: estimate ? "estimate" : null,
        questions: nextQuestions as unknown as Prisma.InputJsonValue,
        reviewReasons: Array.from(new Set([...row.reviewReasons, "sgd_amount", "question"])),
        metadata: metadata as Prisma.InputJsonValue,
      },
    });
    updated += 1;
  }
  return updated;
}

export type ForeignInput = {
  amountIn?: number | null;
  amountOut?: number | null;
  currency?: string | null;
  originalCurrency?: string | null;
  originalAmount?: number | null;
  direction?: "in" | "out" | null;
  metadata?: Record<string, unknown> | null;
};

/** What the message said about the purchase's original currency and amount, in canonical form. */
export function readForeign(input: ForeignInput, local: string) {
  const warnings: string[] = [];
  const evidence = record(input.metadata);
  let originalCurrency = currencyCode(input.originalCurrency);
  let originalAmount = input.originalAmount ?? null;
  let amountIn = input.amountIn ?? null;
  let amountOut = input.amountOut ?? null;
  if (!originalCurrency) {
    // Older callers put the original in metadata, or sent the foreign amount as the amount with its currency.
    const fromMetadata = currencyCode(evidence.originalCurrency);
    const metadataAmount = Number(evidence.originalAmount);
    const currency = currencyCode(input.currency);
    if (fromMetadata && Number.isFinite(metadataAmount) && metadataAmount > 0) {
      originalCurrency = fromMetadata;
      originalAmount = metadataAmount;
    } else if (currency && currency !== local && (amountIn != null || amountOut != null)) {
      originalCurrency = currency;
      originalAmount = amountIn ?? amountOut;
      warnings.push(
        `The amount was in ${currency}, so it was kept as originalAmount and the ${local} amount is estimated or asked for. Send originalCurrency and originalAmount for foreign purchases, and amountIn/amountOut only when the message gives the ${local} amount.`,
      );
      amountIn = null;
      amountOut = null;
    }
  }
  const direction: "in" | "out" =
    amountIn != null ? "in" : amountOut != null ? "out" : (input.direction ?? (input.amountIn != null ? "in" : "out"));
  // An "original" in the local currency is just the amount.
  if (originalCurrency === local) {
    if (amountIn == null && amountOut == null && originalAmount != null) {
      if (direction === "in") amountIn = originalAmount;
      else amountOut = originalAmount;
    }
    originalCurrency = null;
    originalAmount = null;
  }
  return { originalCurrency, originalAmount, amountIn, amountOut, direction, warnings };
}

export type ForeignState = {
  originalCurrency: string | null;
  originalAmount: number | null;
  amountIn: number | null;
  amountOut: number | null;
  sgdAmountStatus: SgdAmountStatus;
  sgdAmountSource: SgdAmountSource | null;
  /** metadata.sgdEstimate, or null to remove it. */
  estimate: ReturnType<typeof estimateRecord> | null;
  /** metadata.direction, kept while both amounts are empty. */
  direction: "in" | "out" | null;
  question: EntryQuestion | null;
  warnings: string[];
};

/**
 * The amounts and local-amount state of a new entry: the local amount as the
 * message gave it (known), or estimated from the user's own recent
 * transactions in the currency, or missing.
 */
export async function foreignState(
  userId: string,
  local: string,
  input: ForeignInput,
  date: Date,
  options: { source?: SgdAmountSource; excludeIds?: string[]; now?: Date } = {},
): Promise<ForeignState> {
  const read = readForeign(input, local);
  const base = {
    originalCurrency: read.originalCurrency,
    originalAmount: read.originalAmount,
    warnings: read.warnings,
  };
  if (!read.originalCurrency || read.amountIn != null || read.amountOut != null)
    return {
      ...base,
      amountIn: read.amountIn,
      amountOut: read.amountOut,
      sgdAmountStatus: "known",
      sgdAmountSource: read.originalCurrency ? (options.source ?? "message") : null,
      estimate: null,
      direction: null,
      question: null,
    };
  const estimate = await estimateLocal(userId, read.originalCurrency, read.originalAmount!, date, options.excludeIds);
  const question = sgdAmountQuestion(
    { local, originalCurrency: read.originalCurrency, originalAmount: read.originalAmount!, estimate },
    options.now,
  );
  if (!estimate)
    return {
      ...base,
      amountIn: null,
      amountOut: null,
      sgdAmountStatus: "missing",
      sgdAmountSource: null,
      estimate: null,
      direction: read.direction,
      question,
    };
  return {
    ...base,
    amountIn: read.direction === "in" ? estimate.amount : null,
    amountOut: read.direction === "out" ? estimate.amount : null,
    sgdAmountStatus: "estimated",
    sgdAmountSource: "estimate",
    estimate: estimateRecord(estimate, options.now),
    direction: null,
    question,
  };
}

/** metadata with the foreign state's estimate and direction set or removed. */
export function withForeignMetadata(metadata: unknown, state: Pick<ForeignState, "estimate" | "direction">) {
  const next = { ...record(metadata) };
  if (state.estimate) next.sgdEstimate = state.estimate;
  else delete next.sgdEstimate;
  if (state.direction) next.direction = state.direction;
  else delete next.direction;
  // Moved into the originalCurrency/originalAmount columns.
  delete next.originalCurrency;
  delete next.originalAmount;
  return next;
}

export type ForeignUpdate = {
  /** Columns to write; empty when nothing foreign changed. */
  columns: Partial<{
    originalCurrency: string | null;
    originalAmount: number | null;
    sgdAmountStatus: SgdAmountStatus;
    sgdAmountSource: SgdAmountSource | null;
    currency: string;
  }>;
  /** New amounts, when they change. */
  amounts?: { amountIn: number | null; amountOut: number | null };
  /** The new "SGD amount?" question, null to remove it, undefined to leave it. */
  question?: EntryQuestion | null;
  metadata: (previous: unknown) => Record<string, unknown>;
  /** The local amount became known: other estimates in the currency may be refreshed. */
  knownCurrency: string | null;
  warnings: string[];
};

/**
 * What an assistant update changes about an entry's foreign amounts. A new
 * local amount makes it known (from the message unless `source` says who gave
 * it); a re-read of the message without one leaves a known amount alone and
 * estimates again only when the original amount changed.
 */
export async function foreignUpdate(
  userId: string,
  local: string,
  existing: {
    id: string;
    date: Date;
    amountIn: Prisma.Decimal | null;
    amountOut: Prisma.Decimal | null;
    originalCurrency: string | null;
    originalAmount: Prisma.Decimal | null;
    sgdAmountStatus: string;
    sgdAmountSource: string | null;
    metadata: unknown;
  },
  input: ForeignInput & { sgdAmountSource?: SgdAmountSource | null },
  date: Date,
  now = new Date(),
): Promise<ForeignUpdate> {
  const read = readForeign({ ...input, direction: input.direction ?? entryDirection(existing) }, local);
  const sentAmount = read.amountIn != null || read.amountOut != null;
  const originalCurrency = read.originalCurrency ?? existing.originalCurrency;
  const originalAmount = read.originalCurrency ? read.originalAmount : existing.originalAmount == null ? null : Number(existing.originalAmount);
  const same = (metadata: unknown) => ({ ...record(metadata) });
  if (!originalCurrency || originalAmount == null)
    return {
      columns: {},
      ...(sentAmount ? { amounts: { amountIn: read.amountIn, amountOut: read.amountOut } } : {}),
      metadata: same,
      knownCurrency: null,
      warnings: read.warnings,
    };
  const originalColumns = { originalCurrency, originalAmount, currency: local };
  if (sentAmount) {
    const source = input.sgdAmountSource ?? "message";
    const previous = Number(existing.amountOut ?? 0) || Number(existing.amountIn ?? 0) || null;
    const next = read.amountIn ?? read.amountOut;
    const changed = existing.sgdAmountStatus !== "known" || previous === null || Math.round(previous * 100) !== Math.round(next! * 100);
    return {
      columns: {
        ...originalColumns,
        sgdAmountStatus: "known",
        sgdAmountSource: changed ? source : ((existing.sgdAmountSource as SgdAmountSource | null) ?? source),
      },
      amounts: { amountIn: read.amountIn, amountOut: read.amountOut },
      question: null,
      metadata: (metadata) => {
        const result = { ...record(metadata) };
        delete result.direction;
        if (changed && (previous !== null || existing.sgdAmountStatus !== "known"))
          result.previousSgdAmount = replacedAmount(result, {
            amount: previous,
            status: existing.sgdAmountStatus,
            source: existing.sgdAmountSource,
            replacedBy: source,
            at: now.toISOString(),
          });
        return result;
      },
      knownCurrency: originalCurrency,
      warnings: read.warnings,
    };
  }
  const originalChanged =
    existing.originalCurrency !== originalCurrency ||
    existing.originalAmount == null ||
    Math.round(Number(existing.originalAmount) * 100) !== Math.round(originalAmount * 100);
  if (existing.sgdAmountStatus === "known" && existing.originalCurrency)
    return { columns: originalColumns, metadata: same, knownCurrency: null, warnings: read.warnings };
  if (!originalChanged && existing.sgdAmountStatus !== "known")
    return { columns: {}, metadata: same, knownCurrency: null, warnings: read.warnings };
  const state = await foreignState(
    userId,
    local,
    { originalCurrency, originalAmount, direction: read.direction },
    date,
    { excludeIds: [existing.id], now },
  );
  return {
    columns: { ...originalColumns, sgdAmountStatus: state.sgdAmountStatus, sgdAmountSource: state.sgdAmountSource },
    amounts: { amountIn: state.amountIn, amountOut: state.amountOut },
    question: state.question,
    metadata: (metadata) => withForeignMetadata(metadata, state),
    knownCurrency: null,
    warnings: [...read.warnings, ...state.warnings],
  };
}
