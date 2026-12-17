/**
 * The Transactions list's filters, as the web page's URL and the phone's
 * navigation params carry them. Shared by web and mobile so a link from the
 * dashboard, Analytics or Home opens the same list on both.
 *
 * URL params (all optional; defaults are left out):
 *   q         search text (label, description or an amount)
 *   account   account id            card      card id (within its account)
 *   month     YYYY-MM               from, to  YYYY-MM-DD (a custom range; month wins)
 *   category  category ids, comma-separated ("uncategorized" for none)
 *   type      expense | income | internal | reimbursement
 *   source    statement | assistant | email | simplygo
 *   review    to_review | all       (reviewed is the default and left out)
 *   statement reconciled | waiting | unreconciled
 *   min, max  amount range          order     asc (newest first is the default)
 *   page      list page, from 1     entry     a transaction to open
 */
import { ENTRY_TYPE, REVIEW, STATEMENT } from "./glossary";
import { monthLabel, monthRange } from "./months";

export const TYPE_FILTERS = ["expense", "income", "internal", "reimbursement"] as const;
export type TypeFilter = (typeof TYPE_FILTERS)[number];
export const TYPE_FILTER_LABELS: Record<TypeFilter, string> = {
  expense: ENTRY_TYPE.expense,
  income: ENTRY_TYPE.income,
  internal: ENTRY_TYPE.internal,
  reimbursement: ENTRY_TYPE.reimbursement,
};

export const SOURCE_FILTERS = ["statement", "assistant", "email", "simplygo"] as const;
export type SourceFilter = (typeof SOURCE_FILTERS)[number];
export const SOURCE_FILTER_LABELS: Record<SourceFilter, string> = {
  statement: "Statement",
  assistant: "Assistant",
  email: "Email",
  simplygo: "SimplyGo",
};

/** The source as a chip says it, so "Statement" isn't mistaken for the statement filter. */
const SOURCE_CHIP_LABELS: Record<SourceFilter, string> = {
  statement: "From statements",
  assistant: "From the assistant",
  email: "From emails",
  simplygo: "From SimplyGo",
};

export const REVIEW_FILTERS = ["reviewed", "to_review", "all"] as const;
export type ReviewFilterValue = (typeof REVIEW_FILTERS)[number];
export const REVIEW_FILTER_LABELS: Record<ReviewFilterValue, string> = {
  reviewed: REVIEW.reviewed,
  to_review: REVIEW.toReview,
  all: REVIEW.all,
};

export const STATEMENT_FILTERS = ["reconciled", "waiting", "unreconciled"] as const;
export type StatementFilterValue = (typeof STATEMENT_FILTERS)[number];
export const STATEMENT_FILTER_LABELS: Record<StatementFilterValue, string> = {
  reconciled: STATEMENT.reconciled,
  waiting: STATEMENT.waiting,
  unreconciled: STATEMENT.notReconciled,
};

/** "No category" in the category filter; the data service takes it as categoryId null. */
export const UNCATEGORIZED_FILTER = "uncategorized";

export interface TxFilters {
  q: string;
  account: string;
  card: string;
  month: string;
  from: string;
  to: string;
  categories: string[];
  type: TypeFilter | "";
  source: SourceFilter | "";
  review: ReviewFilterValue;
  statement: StatementFilterValue | "";
  min: string;
  max: string;
  order: "desc" | "asc";
}

export const EMPTY_TX_FILTERS: TxFilters = {
  q: "",
  account: "",
  card: "",
  month: "",
  from: "",
  to: "",
  categories: [],
  type: "",
  source: "",
  review: "reviewed",
  statement: "",
  min: "",
  max: "",
  order: "desc",
};

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined | null>;

const read = (source: ParamSource, key: string): string => {
  const raw = source instanceof URLSearchParams ? source.get(key) : source[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" ? value.trim() : "";
};

const oneOf = <T extends string>(values: readonly T[], value: string): T | "" =>
  (values as readonly string[]).includes(value) ? (value as T) : "";

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const isAmount = (value: string) => value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;

/** The filters a URL's params (or the phone's navigation params) name; anything unknown is dropped. */
export function parseTxFilters(source: ParamSource): TxFilters {
  const month = read(source, "month");
  const from = read(source, "from");
  const to = read(source, "to");
  const min = read(source, "min");
  const max = read(source, "max");
  return {
    q: read(source, "q").slice(0, 200),
    account: read(source, "account"),
    card: read(source, "card"),
    month: isMonth(month) ? month : "",
    from: isMonth(month) || !isDay(from) ? "" : from,
    to: isMonth(month) || !isDay(to) ? "" : to,
    categories: [...new Set(read(source, "category").split(",").map((id) => id.trim()).filter(Boolean))],
    type: oneOf(TYPE_FILTERS, read(source, "type")),
    source: oneOf(SOURCE_FILTERS, read(source, "source")),
    review: oneOf(REVIEW_FILTERS, read(source, "review")) || "reviewed",
    statement: oneOf(STATEMENT_FILTERS, read(source, "statement")),
    min: isAmount(min) ? min : "",
    max: isAmount(max) ? max : "",
    order: read(source, "order") === "asc" ? "asc" : "desc",
  };
}

/** Where the list starts: an entry to open and a page. */
export type TxListPlace = { entry?: string | null; page?: number | null };

/** The filters as params, defaults left out, in a stable order. */
export function txFilterParams(filters: Partial<TxFilters>, place: TxListPlace = {}): Record<string, string> {
  const f = { ...EMPTY_TX_FILTERS, ...filters };
  const out: Record<string, string> = {};
  const set = (key: string, value: string) => {
    if (value) out[key] = value;
  };
  set("q", f.q.trim());
  set("account", f.account);
  set("card", f.card);
  set("month", f.month);
  if (!f.month) {
    set("from", f.from);
    set("to", f.to);
  }
  set("category", f.categories.join(","));
  set("type", f.type);
  set("source", f.source);
  if (f.review !== "reviewed") set("review", f.review);
  set("statement", f.statement);
  set("min", f.min);
  set("max", f.max);
  if (f.order === "asc") set("order", "asc");
  if (place.page && place.page > 1) set("page", String(place.page));
  if (place.entry) set("entry", place.entry);
  return out;
}

/** "?account=…&month=2026-12", or "" with no filters. */
export function txFilterSearch(filters: Partial<TxFilters>, place: TxListPlace = {}) {
  const params = new URLSearchParams(txFilterParams(filters, place)).toString();
  return params ? `?${params}` : "";
}

/** The Transactions page with these filters: `/transactions?category=…&month=2026-12`. */
export const transactionsHref = (filters: Partial<TxFilters> = {}, place: TxListPlace = {}) =>
  `/transactions${txFilterSearch(filters, place)}`;

/** The period the filters cover, as YYYY-MM-DD days; empty strings for an open end. */
export function txPeriod(filters: Pick<TxFilters, "month" | "from" | "to">) {
  if (filters.month) {
    const range = monthRange(filters.month);
    return { from: range.dateFrom, to: range.dateTo };
  }
  return { from: filters.from, to: filters.to };
}

/**
 * The getTransactions action's filters, dates as YYYY-MM-DD days. The web and
 * the phone each turn the days into the times they send.
 */
export function txListQuery(filters: TxFilters) {
  const period = txPeriod(filters);
  const query = {
    search: filters.q.trim() || undefined,
    accountId: filters.account || undefined,
    cardId: filters.card || undefined,
    categoryIds: filters.categories.length ? filters.categories : undefined,
    from: period.from || undefined,
    to: period.to || undefined,
    entryType: filters.type || undefined,
    origin: filters.source || undefined,
    reviewStatus: filters.review,
    statement: filters.statement || undefined,
    minAmount: filters.min ? Number(filters.min) : undefined,
    maxAmount: filters.max ? Number(filters.max) : undefined,
    dateOrder: filters.order,
  };
  return query;
}

/** How many filters are on, search left out (the Filters button's count). */
export function txFilterCount(filters: TxFilters) {
  return [
    filters.account || filters.card,
    filters.month || filters.from || filters.to,
    filters.categories.length > 0,
    filters.type,
    filters.source,
    filters.review !== "reviewed",
    filters.statement,
    filters.min || filters.max,
    filters.order === "asc",
  ].filter(Boolean).length;
}

export const txFiltersActive = (filters: TxFilters) => Boolean(filters.q.trim()) || txFilterCount(filters) > 0;

/** "1 Dec 2026", from YYYY-MM-DD. */
export const dayLabel = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

/** "December 2026", "1 Dec 2026 – 15 Dec 2026", "From 1 Dec 2026" or "" for all time. */
export function periodLabel(filters: Pick<TxFilters, "month" | "from" | "to">) {
  if (filters.month) return monthLabel(filters.month);
  if (filters.from && filters.to) return filters.from === filters.to ? dayLabel(filters.from) : `${dayLabel(filters.from)} – ${dayLabel(filters.to)}`;
  if (filters.from) return `From ${dayLabel(filters.from)}`;
  if (filters.to) return `Until ${dayLabel(filters.to)}`;
  return "";
}

const money = (value: string) => `$${Number(value).toLocaleString("en-SG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** "$10 – $50", "$10 or more", "Up to $50". */
export function amountLabel(filters: Pick<TxFilters, "min" | "max">) {
  if (filters.min && filters.max) return `${money(filters.min)} – ${money(filters.max)}`;
  if (filters.min) return `${money(filters.min)} or more`;
  if (filters.max) return `Up to ${money(filters.max)}`;
  return "";
}

/** What the chips need to name accounts, cards and categories. */
export type TxFilterLookups = {
  accounts: Array<{
    id: string;
    name: string;
    color: string;
    cards?: Array<{ id: string; last4: string; network?: string | null; nickname?: string | null }>;
  }>;
  categories: Array<{ id: string; name: string; color?: string | null; icon?: string | null }>;
};

export type TxFilterChip = {
  key: string;
  label: string;
  /** A dot in this colour before the label. */
  color?: string | null;
  /** The filters with this one removed. */
  without: Partial<TxFilters>;
};

/** "••4591", or "Physical card ••4105" with a nickname. */
export const cardShort = (card: { last4: string; nickname?: string | null }) =>
  `${card.nickname?.trim() ? `${card.nickname.trim()} ` : ""}••${card.last4}`;

/** The account (and card) a list is filtered to, by id; null when unknown. */
export function findAccountOrCard(lookups: TxFilterLookups, filters: Pick<TxFilters, "account" | "card">) {
  if (filters.card) {
    for (const account of lookups.accounts) {
      const card = account.cards?.find((item) => item.id === filters.card);
      if (card) return { account, card };
    }
    return null;
  }
  const account = lookups.accounts.find((item) => item.id === filters.account);
  return account ? { account, card: null } : null;
}

/**
 * One removable chip per active filter, search left out (it has its own box):
 * the account or card, the period, each category, the amount, type, source,
 * review status (only when not the default), statement and order.
 */
export function txFilterChips(filters: TxFilters, lookups: TxFilterLookups): TxFilterChip[] {
  const chips: TxFilterChip[] = [];
  if (filters.account || filters.card) {
    const found = findAccountOrCard(lookups, filters);
    chips.push({
      key: "account",
      label: found
        ? found.card
          ? `${found.account.name} ${cardShort(found.card)}`
          : found.account.name
        : filters.card === "none"
          ? "No card"
          : filters.card
            ? "Card"
            : "Account",
      color: found?.account.color ?? null,
      without: { account: "", card: "" },
    });
  }
  const period = periodLabel(filters);
  if (period) chips.push({ key: "period", label: period, without: { month: "", from: "", to: "" } });
  for (const id of filters.categories) {
    const category = lookups.categories.find((item) => item.id === id);
    chips.push({
      key: `category:${id}`,
      label: category?.name ?? (id === UNCATEGORIZED_FILTER ? "Uncategorized" : "Category"),
      color: category?.color ?? (id === UNCATEGORIZED_FILTER ? "#9ca3af" : null),
      without: { categories: filters.categories.filter((item) => item !== id) },
    });
  }
  const amount = amountLabel(filters);
  if (amount) chips.push({ key: "amount", label: amount, without: { min: "", max: "" } });
  if (filters.type) chips.push({ key: "type", label: TYPE_FILTER_LABELS[filters.type], without: { type: "" } });
  if (filters.source) chips.push({ key: "source", label: SOURCE_CHIP_LABELS[filters.source], without: { source: "" } });
  if (filters.review !== "reviewed")
    chips.push({
      key: "review",
      label: filters.review === "all" ? `${REVIEW.reviewed} and ${REVIEW.toReview.toLowerCase()}` : REVIEW.toReview,
      without: { review: "reviewed" },
    });
  if (filters.statement) chips.push({ key: "statement", label: STATEMENT_FILTER_LABELS[filters.statement], without: { statement: "" } });
  if (filters.order === "asc") chips.push({ key: "order", label: "Oldest first", without: { order: "desc" } });
  return chips;
}

const pad = (n: number) => String(n).padStart(2, "0");
const shiftMonth = (month: string, by: number) => {
  const [year, m] = month.split("-").map(Number);
  const date = new Date(year, m - 1 + by, 1);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
};

/** Quick periods for the filter panel, from today (YYYY-MM-DD). */
export function periodPresets(today: string) {
  const month = today.slice(0, 7);
  const threeBack = `${shiftMonth(month, -2)}-01`;
  return [
    { key: "this-month", label: "This month", patch: { month, from: "", to: "" } },
    { key: "last-month", label: "Last month", patch: { month: shiftMonth(month, -1), from: "", to: "" } },
    { key: "three-months", label: "Last 3 months", patch: { month: "", from: threeBack, to: today } },
    { key: "this-year", label: "This year", patch: { month: "", from: `${today.slice(0, 4)}-01-01`, to: today } },
    { key: "all", label: "All time", patch: { month: "", from: "", to: "" } },
  ] satisfies Array<{ key: string; label: string; patch: Partial<TxFilters> }>;
}

/** The preset a period matches, if any. */
export const activePreset = (filters: Pick<TxFilters, "month" | "from" | "to">, today: string) =>
  periodPresets(today).find(
    (preset) => preset.patch.month === filters.month && preset.patch.from === filters.from && preset.patch.to === filters.to,
  )?.key ?? null;

/**
 * The filtered list's summary from the data service: every page, internal
 * transfers left out of the money. `ownSpending` is the user's own spending
 * in it, as the dashboard counts it (what others owe back and categories kept
 * out of spending left out); older servers don't send it.
 */
export type TxSummary = { count: number; totalIn: number; totalOut: number; ownSpending?: number };

const summaryMoney = (value: number) =>
  `$${Math.abs(value).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * ["23 transactions", "$649.78 out", "$594.29 your spending", "$0.00 in"]:
 * the summary line's parts. "Your spending" only when it differs from out.
 */
export function summaryParts(summary: TxSummary) {
  const own = summary.ownSpending;
  return [
    `${summary.count.toLocaleString("en-SG")} ${summary.count === 1 ? "transaction" : "transactions"}`,
    `${summaryMoney(summary.totalOut)} out`,
    ...(own != null && Math.abs(own - summary.totalOut) >= 0.005 ? [`${summaryMoney(own)} your spending`] : []),
    `${summaryMoney(summary.totalIn)} in`,
  ];
}

/** The page (from 1) holding the entry at this offset. */
export const pageOfOffset = (offset: number, perPage: number) => Math.floor(Math.max(offset, 0) / perPage) + 1;
