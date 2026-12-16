/**
 * Sample transactions for the transaction-row style mockups (web
 * /dev/transaction-styles, the phone app's dev gallery). Shaped like the
 * transactions API returns them. The merchants, categories and accounts are
 * the real ones; amounts and dates are made up. `logo` names a file in each
 * app's dev logo folder and stands in for imageId.
 */

export interface SampleTransaction {
  id: string;
  date: string;
  time?: string;
  label: string;
  description: string;
  amountIn: number | null;
  amountOut: number | null;
  currency: "SGD";
  logo?: string;
  category: { id: string; name: string; color: string; icon: string };
  account: { id: string; name: string; color: string };
  card?: { id: string; last4: string; network: string | null; nickname: string | null } | null;
  originalCurrency?: string;
  originalAmount?: number;
  sgdAmountStatus?: "known" | "estimated" | "missing";
  linkage?: { type: "internal" | "reimbursement" | "reimbursed" } | null;
  /** The other side: a transfer's destination, what a reimbursement pays back or who paid this back. */
  linkedTo?: { label: string; amount: number };
  reimbursable?: boolean;
  reviewStatus?: "to_review" | null;
  entrySource?: "statement" | "assistant" | "manual" | "mobile";
  statementStatus?:
    | { state: "waiting"; expectedClosing: string }
    | { state: "missing"; statementStart: string; statementClosing: string }
    | null;
  reconciled?: boolean;
  trip?: { id: string; name: string };
  split?: { part: number; of: number };
  metadata?: Record<string, unknown>;
}

const cat = (name: string, color: string, icon: string) => ({ id: name.toLowerCase(), name, color, icon });
export const SAMPLE_CATEGORIES = {
  dining: cat("Dining", "#ff9800", "utensils"),
  transport: cat("Transportation", "#2196f3", "bus"),
  groceries: cat("Groceries", "#4caf50", "shopping-cart"),
  shopping: cat("Shopping", "#f44336", "shopping-bag"),
  travel: cat("Travel", "#06b6d4", "luggage"),
  ai: cat("AI", "#0ea5e9", "sparkles"),
  income: cat("Income", "#8bc34a", "banknote"),
  internal: cat("Internal", "#9ca3af", "arrow-right-left"),
  reimbursement: cat("Reimbursement", "#22c55e", "receipt"),
  entertainment: cat("Entertainment", "#e91e63", "film"),
  housing: cat("Housing", "#f59e0b", "home"),
};

const acct = (id: string, name: string, color: string) => ({ id, name, color });
export const SAMPLE_ACCOUNTS = {
  uob: acct("uob", "UOB Credit Card", "#3b82f6"),
  citi: acct("citi", "Citi Cash Back+", "#056dae"),
  dbs: acct("dbs", "DBS Multiplier", "#ec4899"),
  ocbc: acct("ocbc", "OCBC", "#e30613"),
  paylah: acct("paylah", "Paylah", "#d946ef"),
  mari: acct("mari", "Maribank Credit Card", "#f97316"),
  simplygo: acct("simplygo", "SimplyGo (UOB Credit Card)", "#0B3D91"),
};

const visa = (last4: string) => ({ id: `card-${last4}`, last4, network: "visa", nickname: null });
const C = SAMPLE_CATEGORIES;
const A = SAMPLE_ACCOUNTS;

export const SAMPLE_TRANSACTIONS: SampleTransaction[] = [
  // Tue 15 Dec
  {
    id: "t01", date: "2026-12-15", time: "19:42", label: "Salary · December", description: "GIRO SALARY ACME ANALYTICS PTE LTD",
    amountIn: 5850, amountOut: null, currency: "SGD", category: C.income, account: A.dbs, entrySource: "statement", reconciled: true,
  },
  {
    id: "t02", date: "2026-12-15", time: "13:05", label: "McDonald's", description: "MCDONALD'S JEM SINGAPORE SG",
    amountIn: null, amountOut: 12.4, currency: "SGD", logo: "mcdonalds", category: C.dining, account: A.uob, card: visa("4265"),
    entrySource: "statement", reconciled: true,
  },
  {
    id: "t03", date: "2026-12-15", time: "08:47", label: "Grab ride to work", description: "GRAB* A-8KX2PQ7WZ3 SINGAPORE SG",
    amountIn: null, amountOut: 18.7, currency: "SGD", logo: "grab", category: C.transport, account: A.citi, card: visa("8812"),
    entrySource: "assistant", statementStatus: { state: "waiting", expectedClosing: "2026-12-21" },
  },
  {
    id: "t04", date: "2026-12-15", time: "08:30", label: "Transfer to OCBC", description: "FUNDS TRANSFER TO 6011-XXXX-01 OCBC",
    amountIn: null, amountOut: 500, currency: "SGD", category: C.internal, account: A.dbs, linkage: { type: "internal" },
    linkedTo: { label: "OCBC", amount: 500 }, entrySource: "statement", reconciled: true,
  },
  {
    id: "t05", date: "2026-12-15", time: "08:12", label: "Starbucks", description: "PAYLAH! STARBUCKS RAFFLES PLACE",
    amountIn: null, amountOut: 7.9, currency: "SGD", logo: "starbucks", category: C.dining, account: A.paylah,
    entrySource: "mobile", reviewStatus: "to_review",
  },
  // Mon 14 Dec
  {
    id: "t06", date: "2026-12-14", time: "22:18", label: "Trip.com · Shinjuku hotel, 3 nights", description: "TRIP.COM*HOTEL 1209938812 SINGAPORE",
    amountIn: null, amountOut: 602.15, currency: "SGD", logo: "trip", category: C.travel, account: A.uob, card: visa("4265"),
    originalCurrency: "JPY", originalAmount: 68400, sgdAmountStatus: "estimated", trip: { id: "japan", name: "Japan, Jan 2027" },
    entrySource: "assistant", statementStatus: { state: "waiting", expectedClosing: "2026-12-21" },
  },
  {
    id: "t08", date: "2026-12-14", time: "21:40", label: "PayNow from Wei Ling", description: "INCOMING PAYNOW REF 88213 TAN WEI LING",
    amountIn: 23.4, amountOut: null, currency: "SGD", category: C.reimbursement, account: A.dbs, linkage: { type: "reimbursement" },
    linkedTo: { label: "Sushiro dinner with Wei Ling", amount: 23.4 }, entrySource: "statement", reconciled: true,
  },
  {
    id: "t07", date: "2026-12-14", time: "20:02", label: "Sushiro dinner with Wei Ling", description: "SUSHIRO WISMA ATRIA SINGAPORE SG",
    amountIn: null, amountOut: 46.8, currency: "SGD", logo: "sushiro", category: C.dining, account: A.citi, card: visa("8812"),
    linkage: { type: "reimbursed" }, linkedTo: { label: "PayNow from Wei Ling", amount: 23.4 }, entrySource: "statement", reconciled: true,
  },
  {
    id: "t09", date: "2026-12-14", time: "18:25", label: "FairPrice Finest Bukit Timah Plaza, weekly groceries and household restock",
    description: "NTUC FAIRPRICE FINEST BT TIMAH PLAZA SINGAPORE SG", amountIn: null, amountOut: 86.35, currency: "SGD",
    logo: "fairprice", category: C.groceries, account: A.mari, card: visa("0193"), entrySource: "statement", reconciled: true,
  },
  {
    id: "t10", date: "2026-12-14", time: "03:00", label: "ChatGPT Plus", description: "OPENAI *CHATGPT SUBSCR SAN FRANCISCO US",
    amountIn: null, amountOut: 27.14, currency: "SGD", logo: "openai", category: C.ai, account: A.citi, card: visa("8812"),
    originalCurrency: "USD", originalAmount: 20, sgdAmountStatus: "known", entrySource: "statement", reconciled: true,
  },
  // Sun 13 Dec
  {
    id: "t11", date: "2026-12-13", time: "16:44", label: "IKEA Tampines · bookshelf", description: "IKEA TAMPINES SINGAPORE SG",
    amountIn: null, amountOut: 129, currency: "SGD", logo: "ikea", category: C.housing, account: A.uob, card: visa("4265"),
    split: { part: 1, of: 2 }, reimbursable: true, entrySource: "statement", reconciled: true,
    metadata: { splitFromTransactionId: "t11-src" },
  },
  {
    id: "t12", date: "2026-12-13", time: "16:44", label: "IKEA Tampines · meatballs", description: "IKEA TAMPINES SINGAPORE SG",
    amountIn: null, amountOut: 16.5, currency: "SGD", logo: "ikea", category: C.dining, account: A.uob, card: visa("4265"),
    split: { part: 2, of: 2 }, entrySource: "statement", reconciled: true, metadata: { splitFromTransactionId: "t11-src" },
  },
  {
    id: "t13", date: "2026-12-13", time: "14:10", label: "Shopee refund · cancelled order", description: "SHOPEE SINGAPORE REFUND 2412Q8XPLM",
    amountIn: 32.9, amountOut: null, currency: "SGD", logo: "shopee", category: C.shopping, account: A.mari, card: visa("0193"),
    entrySource: "statement", reconciled: true,
  },
  {
    id: "t14", date: "2026-12-13", time: "11:02", label: "Bus and MRT", description: "SIMPLYGO BUS/MRT 12 DEC",
    amountIn: null, amountOut: 4.86, currency: "SGD", category: C.transport, account: A.simplygo, card: visa("4265"),
    entrySource: "statement", reconciled: true,
  },
  {
    id: "t15", date: "2026-12-13", time: "10:15", label: "Chagee", description: "CHAGEE PLAZA SINGAPURA",
    amountIn: null, amountOut: 6.9, currency: "SGD", logo: "chagee", category: C.dining, account: A.paylah,
    entrySource: "assistant", statementStatus: { state: "missing", statementStart: "2026-11-22", statementClosing: "2026-12-21" },
  },
  {
    id: "t16", date: "2026-12-13", time: "01:30", label: "Steam · Hades II", description: "STEAMGAMES.COM 4259522985 WA",
    amountIn: null, amountOut: 41.5, currency: "SGD", logo: "steam", category: C.entertainment, account: A.citi, card: visa("8812"),
    entrySource: "statement", reconciled: true,
  },
];

export const SAMPLE_LOGOS = [
  "mcdonalds", "grab", "starbucks", "trip", "sushiro", "fairprice", "openai", "ikea", "shopee", "chagee", "steam",
] as const;

export const isIncome = (t: SampleTransaction) => Number(t.amountIn || 0) > 0;
export const amountOf = (t: SampleTransaction) => Number((isIncome(t) ? t.amountIn : t.amountOut) || 0);

/** The rows by day, newest first, with each day's net (money in less out, transfers left out). */
export function sampleDays(rows: SampleTransaction[] = SAMPLE_TRANSACTIONS) {
  const days: { date: string; rows: SampleTransaction[]; net: number; spent: number }[] = [];
  for (const row of rows) {
    let day = days.find((d) => d.date === row.date);
    if (!day) days.push((day = { date: row.date, rows: [], net: 0, spent: 0 }));
    day.rows.push(row);
    if (row.linkage?.type === "internal") continue;
    day.net += Number(row.amountIn || 0) - Number(row.amountOut || 0);
    day.spent += Number(row.amountOut || 0);
  }
  return days;
}

/** "12.40" with grouping, no currency. */
export const plainAmount = (n: number) =>
  Math.abs(n).toLocaleString("en-SG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "¥68,400" / "US$20.00" for the original foreign amount. */
export const originalText = (t: SampleTransaction) => {
  if (!t.originalCurrency || t.originalAmount == null) return null;
  const symbol: Record<string, string> = { JPY: "¥", USD: "US$" };
  const digits = t.originalCurrency === "JPY" ? 0 : 2;
  return `${symbol[t.originalCurrency] || `${t.originalCurrency} `}${t.originalAmount.toLocaleString("en-SG", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
};

/** The one thing worth flagging on a row, most important first, or null. */
export function sampleFlag(t: SampleTransaction): { text: string; tone: "amber" | "neutral" } | null {
  if (t.reviewStatus === "to_review") return { text: "To review", tone: "amber" };
  if (t.statementStatus?.state === "missing") return { text: "Not on its statement", tone: "amber" };
  if (t.sgdAmountStatus === "estimated") return { text: "Estimated", tone: "amber" };
  return null;
}
