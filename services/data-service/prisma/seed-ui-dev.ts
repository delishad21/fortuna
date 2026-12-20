/**
 * Demo data for the UI dev stack (scripts/ui-dev.sh, docs/UI_DEV.md). Dev only:
 * it refuses to run unless UI_DEV_SEED=1, which only docker-compose.ui-dev.yml sets.
 *
 *   npx tsx prisma/seed-ui-dev.ts --user johan              seed (idempotent)
 *   npx tsx prisma/seed-ui-dev.ts --user johan --after-restore
 *   npx tsx prisma/seed-ui-dev.ts --user johan --password-only
 *
 * Env: UI_DEV_PASSWORD_HASH (bcrypt, made by the frontend container), sets the
 * user's password. Runs inside the data-service container, so it uses the
 * service's own code and writes logo files (fetched from the merchants' own
 * sites) into its image volume.
 *
 * Fresh database: makes the user (as registration does), accounts, cards and
 * about four months of ledger with merchant logos. Every run (and after a
 * restore, on the restored user's own accounts) replaces what this script
 * staged before: statement drafts with every row state, and entries to review
 * covering every review reason. Rows it made are told apart by their ids
 * (externalId "uidev:…", drafts by parserVersion "ui-dev-seed"), so real data is left alone.
 */
import { createHash, randomBytes } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import prisma from "../src/lib/prisma";
import { HermesWorkflowService } from "../src/modules/imports/hermes-workflow.service";
import { imageStorageDir } from "../src/modules/images/image-store";
import { findLogo, type LogoResult } from "../src/modules/merchant-logos/logo-sources";
import { runMerchantLogos } from "../src/modules/merchant-logos/merchant-logos.service";
import { writeShares } from "../src/modules/reimbursements/reimbursables.service";
import { REVIEW_REASONS } from "../src/modules/transactions/entry-review";

if (process.env.UI_DEV_SEED !== "1") {
  console.error("seed-ui-dev: refusing to run outside the UI dev stack (UI_DEV_SEED=1 is unset)");
  process.exit(1);
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const USERNAME = option("--user") || "johan";
const DATA = `http://127.0.0.1:${process.env.PORT || 4001}`;
const PREFIX = "uidev:";
/** Drafts this script staged carry it as their parserVersion (not shown in the app). */
const SEED_DRAFT = "ui-dev-seed";

// Deterministic, so a reset gives the same screens.
let state = 20261217;
const rand = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = <T>(list: T[]) => list[Math.floor(rand() * list.length)];
const between = (lo: number, hi: number) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;

const DAY = 86_400_000;
const TODAY = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
const ago = (days: number) => new Date(TODAY.getTime() - days * DAY);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const monthName = (date: Date) => date.toLocaleString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${DATA}${url}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// ---------------------------------------------------------------------------
// User, categories, accounts

const CATEGORIES = [
  ["Groceries", "#4caf50", "shopping-cart", true],
  ["Dining", "#ff9800", "utensils", true],
  ["Transportation", "#2196f3", "bus", true],
  ["Utilities", "#9c27b0", "zap", true],
  ["Entertainment", "#e91e63", "film", true],
  ["Shopping", "#f44336", "shopping-bag", true],
  ["Health", "#00bcd4", "heart-pulse", true],
  ["Income", "#8bc34a", "banknote", true],
  ["Transfers", "#607d8b", "arrow-right-left", true],
  ["Other", "#9e9e9e", "shapes", true],
  ["Uncategorized", "#9ca3af", "tag", true],
  ["Internal", "#9ca3af", "arrow-right-left", false],
  ["Reimbursement", "#22c55e", "receipt", false],
  ["Subscriptions", "#6366f1", "repeat", false],
  ["Investments", "#0ea5e9", "trending-up", false],
  ["Gifts", "#db2777", "gift", false],
] as const;

async function ensureUser() {
  const hash = process.env.UI_DEV_PASSWORD_HASH || null;
  const existing = await prisma.user.findUnique({ where: { username: USERNAME } });
  if (existing) {
    if (hash) await prisma.user.update({ where: { id: existing.id }, data: { password: hash } });
    return { user: existing, created: false };
  }
  if (!hash) throw new Error("UI_DEV_PASSWORD_HASH is needed to make the user");
  const user = await prisma.user.create({
    data: {
      username: USERNAME,
      name: "Johan",
      password: hash,
      settings: {
        create: { theme: "dark", currency: "SGD", dateFormat: "dd/MM/yyyy", defaultTimeframe: "month", workflowMode: "daily" },
      },
    },
  });
  await call("POST", "/api/transactions/import-rules/bootstrap", { userId: user.id });
  return { user, created: true };
}

async function ensureCategories(userId: string) {
  for (const [name, color, icon, isDefault] of CATEGORIES) {
    await prisma.category.upsert({
      where: { userId_name: { userId, name } },
      update: {},
      create: {
        userId, name, color, icon, isDefault,
        countInSpending: !["Internal", "Transfers", "Investments", "Reimbursement"].includes(name),
      },
    });
  }
  const rows = await prisma.category.findMany({ where: { userId } });
  return Object.fromEntries(rows.map((row) => [row.name, row.id])) as Record<string, string>;
}

type Acct = { id: string; identifier: string; name: string; institution: string | null };

async function ensureAccount(userId: string, name: string, type: string, institution: string, identifier: string, color: string): Promise<Acct> {
  const known = await prisma.accountIdentifier.findUnique({
    where: { userId_accountIdentifier: { userId, accountIdentifier: identifier } },
    include: { account: true },
  });
  if (known?.account) return { id: known.account.id, identifier, name: known.account.name, institution: known.account.institution };
  const account = await prisma.financialAccount.create({ data: { userId, name, type, institution, color } });
  await prisma.accountIdentifier.upsert({
    where: { userId_accountIdentifier: { userId, accountIdentifier: identifier } },
    update: { accountId: account.id },
    create: { userId, accountIdentifier: identifier, accountId: account.id, color, label: name },
  });
  return { id: account.id, identifier, name, institution };
}

async function ensureCard(userId: string, accountId: string, last4: string, network: string, nickname?: string) {
  return prisma.card.upsert({
    where: { accountId_last4: { accountId, last4 } },
    update: {},
    create: { userId, accountId, last4, network, nickname },
  });
}

// ---------------------------------------------------------------------------
// Merchants

type Merchant = { text: string; label: string; category: string; lo: number; hi: number; domain?: string };
const MERCHANTS: Merchant[] = [
  { text: "NTUC FAIRPRICE TAMPINES", label: "FairPrice", category: "Groceries", lo: 18, hi: 96 },
  { text: "COLD STORAGE JEWEL", label: "Cold Storage", category: "Groceries", lo: 22, hi: 74 },
  { text: "SHENG SIONG BEDOK", label: "Sheng Siong", category: "Groceries", lo: 12, hi: 48 },
  { text: "DON DON DONKI ORCHARD", label: "Don Don Donki", category: "Groceries", lo: 9, hi: 45 },
  { text: "TOAST BOX TAMPINES MALL", label: "Toast Box", category: "Dining", lo: 5, hi: 12, domain: "toastbox.com.sg" },
  { text: "GRAB *GRABFOOD", label: "GrabFood", category: "Dining", lo: 14, hi: 38 },
  { text: "DIN TAI FUNG JEWEL", label: "Din Tai Fung", category: "Dining", lo: 38, hi: 92, domain: "dintaifung.com.sg" },
  { text: "MCDONALD'S PASIR RIS", label: "McDonald's", category: "Dining", lo: 7, hi: 16 },
  { text: "STARBUCKS RAFFLES CITY", label: "Starbucks", category: "Dining", lo: 7, hi: 14 },
  { text: "KOPITIAM BEDOK", label: "Kopitiam", category: "Dining", lo: 4, hi: 11, domain: "kopitiam.biz" },
  { text: "GRAB *RIDES", label: "Grab", category: "Transportation", lo: 9, hi: 28 },
  { text: "GOJEK SINGAPORE", label: "Gojek", category: "Transportation", lo: 10, hi: 24 },
  { text: "SHOPEE SINGAPORE MP", label: "Shopee", category: "Shopping", lo: 9, hi: 88 },
  { text: "UNIQLO 313 SOMERSET", label: "Uniqlo", category: "Shopping", lo: 29, hi: 119 },
  { text: "LAZADA SG", label: "Lazada", category: "Shopping", lo: 12, hi: 65 },
  { text: "IKEA TAMPINES", label: "IKEA", category: "Shopping", lo: 15, hi: 160 },
  { text: "GOLDEN VILLAGE PLAZA SING", label: "Golden Village", category: "Entertainment", lo: 13, hi: 32, domain: "gv.com.sg" },
  { text: "STEAMGAMES.COM 4259522985", label: "Steam", category: "Entertainment", lo: 8, hi: 69, domain: "store.steampowered.com" },
  { text: "GUARDIAN HEALTH BEDOK", label: "Guardian", category: "Health", lo: 6, hi: 38 },
  { text: "WATSONS TAMPINES 1", label: "Watsons", category: "Health", lo: 8, hi: 42 },
];
const EXTRA_DOMAINS: Record<string, string> = {
  "SINGTEL": "singtel.com",
  "SP DIGITAL": "spgroup.com.sg",
  "ENDOWUS": "endowus.com",
  "SINGAPORE AIRLINES": "singaporeair.com",
  "BOOKING.COM": "booking.com",
  "SISTIC": "sistic.com.sg",
  "BURNT ENDS": "burntends.com.sg",
  "TONKOTSU KAZAN": "tonkotsukazan.com",
  "KLOOK": "klook.com",
  "AGODA": "agoda.com",
  "APPLE.COM": "apple.com",
  "CHATGPT": "openai.com",
  ...Object.fromEntries(MERCHANTS.filter((m) => m.domain).map((m) => [m.text.split(" ").slice(0, 2).join(" "), m.domain!])),
};

/** The merchant's own site icon; logo.dev isn't asked (no key in dev). */
async function siteLogo(domain: string): Promise<LogoResult> {
  const found = await Promise.race([
    findLogo(domain, { key: null }).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
  ]);
  return found ?? { found: false, reason: "not_found" };
}

/** Files the user's rows under their merchants and attaches the logos their sites give. */
async function attachLogos(userId: string) {
  const stats = await runMerchantLogos(prisma as any, userId, {
    delayMs: 0,
    maxLookups: 300,
    hasLogoDevKey: false,
    find: siteLogo,
    guess: async (_user, merchants) =>
      merchants.map((m) => {
        const text = `${m.text} ${m.label ?? ""}`.toUpperCase();
        const hit = Object.entries(EXTRA_DOMAINS).find(([needle]) => text.includes(needle));
        return { key: m.key, domain: hit?.[1] ?? null, confidence: hit ? 1 : 0 };
      }),
  });
  console.log(`  logos: ${stats.looked} looked up, ${stats.found} found, ${stats.attached} rows given one`);
}

/**
 * After a restore: the image files live in prod's volume, not here. Images
 * without a file are dropped and their merchants looked up again, so the
 * logos come back from the merchants' sites.
 */
async function dropMissingImages(userId: string) {
  const images = await prisma.storedImage.findMany({ where: { userId }, select: { id: true, storagePath: true } });
  const missing: string[] = [];
  for (const image of images)
    if (!(await access(path.join(imageStorageDir(), image.storagePath)).then(() => true, () => false))) missing.push(image.id);
  if (!missing.length) return;
  await prisma.storedImage.deleteMany({ where: { id: { in: missing } } });
  await prisma.merchantLogo.updateMany({
    where: { userId, imageId: null, status: "ready" },
    data: { status: "pending", nextAttemptAt: null, attempts: 0 },
  });
  await prisma.transaction.updateMany({ where: { userId, imageId: null, imageSource: "auto" }, data: { imageSource: null } });
  console.log(`  ${missing.length} image(s) aren't in the snapshot; their merchants' logos are fetched again`);
}

// ---------------------------------------------------------------------------
// Ledger (fresh database only)

type Row = {
  date: Date;
  description: string;
  label?: string;
  category: string;
  amountIn?: number;
  amountOut?: number;
  acct: Acct;
  cardId?: string | null;
  originalCurrency?: string;
  originalAmount?: number;
  reimbursable?: boolean;
  reimbursableAmount?: number;
  reimbursableOwedBy?: string;
  reimbursableNote?: string;
  /** Several people owing their own amounts; reimbursableAmount and reimbursableOwedBy follow from them. */
  reimbursableShares?: Array<{ name: string; amount: number }>;
};

async function seedLedger(userId: string, cats: Record<string, string>, a: Accounts) {
  const rows: Row[] = [];
  const add = (row: Row) => rows.push(row);
  const cardFor = (acct: Acct) =>
    acct === a.uob ? pick([a.cards.uobPay!.id, a.cards.uobPay!.id, a.cards.uob!.id]) : acct === a.citi ? a.cards.citi!.id : acct === a.dbs ? a.cards.dbs!.id : null;

  // Everyday spending, 120 days back to 3 days ago.
  for (let d = 120; d >= 3; d--) {
    const n = rand() < 0.45 ? 1 : rand() < 0.5 ? 0 : 2;
    for (let i = 0; i < n; i++) {
      const m = pick(MERCHANTS);
      const where = rand();
      const acct = where < 0.5 ? a.uob : where < 0.75 ? a.citi : where < 0.88 ? a.paylah : a.dbs;
      add({ date: ago(d), description: m.text, label: rand() < 0.8 ? m.label : undefined, category: m.category, amountOut: between(m.lo, m.hi), acct, cardId: cardFor(acct) });
    }
  }
  // Monthly items.
  for (let k = 0; k < 4; k++) {
    const base = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth() - k, 1));
    const on = (day: number) => new Date(base.getTime() + (day - 1) * DAY);
    const due = (day: number) => on(day) < ago(2) && on(day) > ago(121);
    const monthly: Array<[number, Row]> = [
      [25, { date: on(25), description: "SALARY GIRO ACME ANALYTICS PTE LTD", label: "Salary", category: "Income", amountIn: 6850, acct: a.dbs }],
      [3, { date: on(3), description: "NETFLIX.COM", label: "Netflix", category: "Subscriptions", amountOut: 19.98, acct: a.uob, cardId: a.cards.uob!.id }],
      [8, { date: on(8), description: "SPOTIFY P2F7A1", label: "Spotify", category: "Subscriptions", amountOut: 11.98, acct: a.citi, cardId: a.cards.citi!.id }],
      [12, { date: on(12), description: "SP DIGITAL PTE LTD GIRO", label: "SP Group", category: "Utilities", amountOut: between(88, 132), acct: a.dbs }],
      [15, { date: on(15), description: "SINGTEL MOBILE GIRO", label: "Singtel", category: "Utilities", amountOut: 42.8, acct: a.dbs }],
      [26, { date: on(26), description: "ENDOWUS SG FUND TRANSFER", label: "Endowus", category: "Investments", amountOut: 1000, acct: a.dbs }],
      [18, { date: on(18), description: "BILL PAYMENT UOB CARDS", label: "UOB card payment", category: "Internal", amountOut: 1200 + k * 37.4, acct: a.dbs }],
      [19, { date: on(19), description: "PAYMENT THANK YOU", label: "Card payment received", category: "Internal", amountIn: 1200 + k * 37.4, acct: a.uob }],
      [5, { date: on(5), description: "TOP UP PAYLAH 81234567", label: "PayLah top-up", category: "Internal", amountOut: 150, acct: a.dbs }],
      [5, { date: on(5), description: "TOP-UP TO PAYLAH! FROM DBS", label: "PayLah top-up", category: "Internal", amountIn: 150, acct: a.paylah }],
      [1, { date: on(1), description: "RENT TRANSFER TO MR LIM", label: "Rent", category: "Other", amountOut: 1400, acct: a.dbs }],
      [9, { date: on(9), description: "EZ-LINK AUTO TOP-UP", label: "EZ-Link top-up", category: "Transportation", amountOut: 30, acct: a.citi, cardId: a.cards.citi!.id }],
    ];
    for (const [day, row] of monthly) if (due(day)) add(row);
  }
  // A Tokyo trip a month and a half ago, and things friends owe.
  add({ date: ago(70), description: "SINGAPORE AIRLINES 6182934", label: "SIA flights to Tokyo", category: "Other", amountOut: 1248.4, acct: a.uob, cardId: a.cards.uob!.id });
  for (const [d, text, jpy, sgd] of [[45, "UNIQLO GINZA TOKYO JP", 12900, 117.4], [44, "DON QUIJOTE SHIBUYA JP", 8640, 78.6], [42, "PARCO SHIBUYA JP", 15400, 140.1]] as const)
    add({ date: ago(d), description: text, category: "Shopping", amountOut: sgd, acct: a.uob, cardId: a.cards.uobPay!.id, originalCurrency: "JPY", originalAmount: jpy });
  add({ date: ago(33), description: "BURNT ENDS SINGAPORE", label: "Birthday dinner (paid for 4)", category: "Dining", amountOut: 312.6, acct: a.uob, cardId: a.cards.uob!.id, reimbursable: true, reimbursableNote: "Birthday dinner", reimbursableShares: [{ name: "Jun", amount: 78.15 }, { name: "Wei", amount: 78.15 }, { name: "Priya", amount: 78.15 }] });
  add({ date: ago(14), description: "SISTIC.COM.SG", label: "Concert tickets x2", category: "Entertainment", amountOut: 256, acct: a.citi, cardId: a.cards.citi!.id, reimbursable: true, reimbursableAmount: 128, reimbursableOwedBy: "Mei Ling", reimbursableNote: "One ticket" });

  // Statement batches: each account's statements up to ~5 weeks ago; newer rows are
  // assistant entries, already reviewed but not yet confirmed by a statement.
  const closings = (dayOfMonth: number) => {
    const list: Date[] = [];
    for (let k = 5; k >= 0; k--) {
      const c = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth() - k, dayOfMonth));
      if (c < ago(30) && c > ago(150)) list.push(c);
    }
    return list;
  };
  const cycles = new Map<Acct, { parser: string; file: (c: Date) => string; closings: Date[] }>([
    [a.uob, { parser: "uob_cc", file: (c) => `UOB_Card_eStatement_${iso(c).slice(0, 7)}.pdf`, closings: closings(6) }],
    [a.citi, { parser: "citi_cc", file: (c) => `Citi_Rewards_${iso(c).slice(0, 7)}.pdf`, closings: closings(22) }],
    [a.dbs, { parser: "dbs_savings", file: (c) => `DBS_Multiplier_${iso(c).slice(0, 7)}.pdf`, closings: closings(28) }],
    [a.paylah, { parser: "dbs_paylah", file: (c) => `PayLah_${iso(c).slice(0, 7)}.pdf`, closings: closings(28) }],
  ]);
  const batches = new Map<string, { id: string; filename: string; parserId: string; start: Date; closing: Date; acct: Acct; dates: Date[] }>();
  for (const [acct, cycle] of cycles) {
    let prev: Date | null = null;
    for (const closing of cycle.closings) {
      const start: Date = prev ? new Date(prev.getTime() + DAY) : new Date(closing.getTime() - 30 * DAY);
      const at = new Date(closing.getTime() + 3 * DAY + 10 * 3600_000);
      const batch = await prisma.importBatch.create({
        data: { userId, filename: cycle.file(closing), fileType: "pdf", parserId: cycle.parser, status: "COMMITTED", uploadedAt: at, committedAt: at, expiresAt: new Date(at.getTime() + DAY) },
      });
      batches.set(batch.id, { id: batch.id, filename: batch.filename, parserId: cycle.parser, start, closing, acct, dates: [] });
      prev = closing;
    }
  }
  const batchOf = (row: Row) => [...batches.values()].find((b) => b.acct === row.acct && row.date >= b.start && row.date <= b.closing) ?? null;

  let ext = 0;
  for (const row of rows.sort((x, y) => x.date.getTime() - y.date.getTime())) {
    const batch = batchOf(row);
    if (batch) batch.dates.push(row.date);
    const type = row.category === "Internal" ? "internal" : row.category === "Reimbursement" ? "reimbursement" : null;
    const shares = row.reimbursableShares;
    // The transaction carries the shares' sum and joined names, so the trigger's one share is just replaced below.
    const owed = shares ? Math.round(shares.reduce((sum, share) => sum + share.amount, 0) * 100) / 100 : row.reimbursableAmount;
    const owedBy = shares ? shares.map((share) => share.name).join(", ") : row.reimbursableOwedBy;
    const saved = await prisma.transaction.create({
      data: {
        userId,
        date: row.date,
        description: row.description,
        label: row.label ?? null,
        categoryId: cats[row.category],
        amountIn: row.amountIn ?? null,
        amountOut: row.amountOut ?? null,
        accountId: row.acct.id,
        accountIdentifier: row.acct.identifier,
        cardId: row.cardId ?? null,
        originalCurrency: row.originalCurrency ?? null,
        originalAmount: row.originalAmount ?? null,
        sgdAmountSource: row.originalCurrency ? "statement" : null,
        entrySource: batch ? "statement" : "assistant",
        reconciled: Boolean(batch),
        reconciledAt: batch ? new Date(batch.closing.getTime() + 3 * DAY) : null,
        importBatchId: batch?.id ?? null,
        externalId: batch ? null : `${PREFIX}ledger:${++ext}`,
        reviewStatus: "reviewed",
        reviewedAt: batch ? null : new Date(row.date.getTime() + DAY),
        source: batch ? row.acct.institution : null,
        reimbursable: Boolean(row.reimbursable),
        reimbursableAmount: owed ?? null,
        reimbursableOwedBy: owedBy ?? null,
        reimbursableNote: row.reimbursableNote ?? null,
        metadata: batch ? { sourceFilename: batch.filename } : { channel: "notification" },
        ...(type ? { linkage: { type } } : {}),
      },
    });
    if (shares) await writeShares(prisma, userId, saved.id, shares.map((share) => ({ ...share, note: null })));
  }
  for (const b of batches.values()) {
    const dates = b.dates.sort((x, y) => x.getTime() - y.getTime());
    await prisma.statementPeriod.create({
      data: {
        userId, accountId: b.acct.id, periodStart: b.start, periodEnd: b.closing, statementDate: b.closing, closingDate: b.closing,
        basis: "printed_period", firstRowDate: dates[0] ?? null, lastRowDate: dates.at(-1) ?? null, rowCount: dates.length,
        importBatchId: b.id, sourceFilename: b.filename, parserId: b.parserId,
      },
    });
  }
  // A few rules so drafts show rule-applied rows.
  let order = 100;
  for (const rule of [
    { name: "Salary", matchValue: "SALARY GIRO", setCategoryName: "Income", setLabel: "Salary", hitCount: 3 },
    { name: "Netflix", matchValue: "NETFLIX", setCategoryName: "Subscriptions", setLabel: "Netflix", hitCount: 4 },
    { name: "Spotify", matchValue: "SPOTIFY", setCategoryName: "Subscriptions", setLabel: "Spotify", hitCount: 4 },
    { name: "Rent to Mr Lim", matchValue: "RENT TRANSFER TO MR LIM", setCategoryName: "Other", setLabel: "Rent", accountId: a.dbs.id, hitCount: 4 },
    { name: "UOB card payment", matchValue: "BILL PAYMENT UOB CARDS", markInternal: true, setLabel: "UOB card payment", hitCount: 3 },
  ])
    await prisma.importRule.create({ data: { userId, matchType: "description_contains", sortOrder: order++, lastHitAt: ago(5), ...rule } });
  await prisma.classificationInstruction.create({
    data: { userId, text: "Shopee orders under S$20 are household supplies: file them under Groceries.", scopeType: "merchant", merchantPattern: "SHOPEE", author: "user" },
  });
  console.log(`  ledger: ${rows.length} transactions, ${batches.size} statements`);
}

// ---------------------------------------------------------------------------
// Accounts the staging and review data use

type CardRef = { id: string; last4: string };
type Accounts = {
  uob: Acct; citi: Acct; dbs: Acct; paylah: Acct; youtrip: Acct;
  cards: { uob: CardRef | null; uobPay: CardRef | null; citi: CardRef | null; dbs: CardRef | null };
};

/** After a restore: the user's own accounts play the demo roles, so nothing fake joins the real list. */
async function realAccounts(userId: string): Promise<Accounts | null> {
  const accounts = await prisma.financialAccount.findMany({
    where: { userId, archived: false, autoCreated: false },
    include: { identifiers: { orderBy: { createdAt: "asc" }, take: 1 }, cards: { orderBy: { createdAt: "asc" } }, _count: { select: { transactions: true } } },
    orderBy: { createdAt: "asc" },
  });
  const usable = accounts
    .filter((x) => x.identifiers.length)
    .sort((x, y) => y._count.transactions - x._count.transactions)
    .map((x) => ({ acct: { id: x.id, identifier: x.identifiers[0].accountIdentifier, name: x.name, institution: x.institution } as Acct, type: x.type, cards: x.cards }));
  if (!usable.length) return null;
  const take = (types: string[], skip: Set<string>) =>
    usable.find((x) => types.includes(x.type) && !skip.has(x.acct.id)) ?? usable.find((x) => !skip.has(x.acct.id)) ?? usable[0];
  const used = new Set<string>();
  const role = (types: string[]) => {
    const found = take(types, used);
    used.add(found.acct.id);
    return found;
  };
  const uob = role(["credit_card"]);
  const citi = role(["credit_card"]);
  const dbs = role(["savings", "current"]);
  const paylah = role(["other"]);
  const youtrip = role(["other"]);
  const card = (x: { cards: Array<{ id: string; last4: string }> }, i = 0) => (x.cards[i] ? { id: x.cards[i].id, last4: x.cards[i].last4 } : null);
  return {
    uob: uob.acct, citi: citi.acct, dbs: dbs.acct, paylah: paylah.acct, youtrip: youtrip.acct,
    cards: { uob: card(uob), uobPay: card(uob, 1) ?? card(uob), citi: card(citi), dbs: card(dbs) },
  };
}

async function ensureAccounts(userId: string): Promise<Accounts> {
  const uob = await ensureAccount(userId, "UOB One Card", "credit_card", "UOB", "4265-XXXX-XXXX-1234", "#1d4ed8");
  const citi = await ensureAccount(userId, "Citi Rewards", "credit_card", "Citibank", "5425-XXXX-XXXX-4591", "#0891b2");
  const dbs = await ensureAccount(userId, "DBS Multiplier", "savings", "DBS", "120-345678-9", "#dc2626");
  const paylah = await ensureAccount(userId, "DBS PayLah!", "other", "DBS", "PayLah 8123 4567", "#e11d48");
  const youtrip = await ensureAccount(userId, "YouTrip", "other", "YouTrip", "YouTrip 5520 1188", "#7c3aed");
  const cards = {
    uob: await ensureCard(userId, uob.id, "1234", "visa", "Physical"),
    uobPay: await ensureCard(userId, uob.id, "8802", "visa", "Apple Pay"),
    citi: await ensureCard(userId, citi.id, "4591", "mastercard"),
    dbs: await ensureCard(userId, dbs.id, "7310", "visa", "Debit"),
  };
  return { uob, citi, dbs, paylah, youtrip, cards };
}

// ---------------------------------------------------------------------------
// Staged imports

type Staged = {
  date: Date;
  description: string;
  amountIn?: number;
  amountOut?: number;
  label?: string;
  category?: string;
  currency?: string;
  foreign?: [string, number];
  /** What to do to the row after staging. */
  state?: "edited" | "proposed" | "accepted" | "rejected" | "deselected" | "warning" | "suggested";
  proposal?: { label?: string; category?: string; linkage?: Record<string, unknown>; confidence: number; reason: string };
};

async function clearStaged(userId: string) {
  const old = await prisma.importDraft.findMany({ where: { userId, parserVersion: SEED_DRAFT }, select: { id: true } });
  if (old.length) await prisma.importDraft.deleteMany({ where: { id: { in: old.map((d) => d.id) } } });
}

async function stage(userId: string, cats: Record<string, string>, acct: Acct, filename: string, rows: Staged[]) {
  const payloads = rows.map((r) => ({
    date: r.date.toISOString(),
    description: r.description,
    amountIn: r.amountIn ?? null,
    amountOut: r.amountOut ?? null,
    currency: r.currency ?? "SGD",
    accountIdentifier: acct.identifier,
    ...(r.label ? { label: r.label } : {}),
    ...(r.category ? { categoryId: cats[r.category] } : {}),
    metadata: {
      postedDate: iso(new Date(r.date.getTime() + DAY)),
      ...(r.foreign ? { foreignCurrency: r.foreign[0], foreignAmount: r.foreign[1] } : {}),
      ...(r.state === "warning" ? { parseWarning: "The amount ran into the next column; check it against the PDF." } : {}),
    },
  }));
  const draft = await HermesWorkflowService.createDraftFromRows(
    userId,
    { sourceFilename: filename, rows: payloads, rowsAreDistinct: true },
    { actorType: "system" } as any,
  );
  await prisma.importDraft.update({ where: { id: draft.id }, data: { parserVersion: SEED_DRAFT } });
  const stored = await prisma.importDraftRow.findMany({ where: { draftId: draft.id }, orderBy: { rowIndex: "asc" } });
  for (const [i, row] of stored.entries()) {
    const spec = rows[i];
    const payload = row.currentPayload as Record<string, any>;
    if (spec.state === "edited") {
      await prisma.importDraftRow.update({
        where: { id: row.id },
        data: { version: 2, reviewStatus: "edited", currentPayload: { ...payload, label: spec.label ? `${spec.label} (edited)` : "Gift for Mum", categoryId: cats[spec.category ?? "Gifts"] } },
      });
    } else if (spec.state === "deselected") {
      await prisma.importDraftRow.update({ where: { id: row.id }, data: { selected: false } });
    } else if (spec.state === "suggested") {
      await prisma.importDraftRow.update({
        where: { id: row.id },
        data: {
          currentPayload: {
            ...payload, label: spec.label ?? "Grab", categoryId: cats[spec.category ?? "Transportation"],
            suggestedLabel: spec.label ?? "Grab", suggestedCategoryId: cats[spec.category ?? "Transportation"],
            suggestionSource: "history", suggestionConfidence: 0.86, suggestionApplied: true,
            metadata: { ...payload.metadata, suggestionReason: "Matches 6 earlier rows with the same text" },
          },
        },
      });
    }
    if (spec.proposal && (spec.state === "proposed" || spec.state === "accepted" || spec.state === "rejected")) {
      const p = spec.proposal;
      const status = spec.state;
      const rowStatus = status === "proposed" ? "proposed" : status;
      await prisma.classificationProposal.create({
        data: {
          draftId: draft.id, draftRowId: row.id, inputDraftVersion: 1, inputRowVersion: 1,
          proposedLabel: p.label ?? null, proposedCategoryId: p.category ? cats[p.category] : null,
          proposedLinkage: (p.linkage as any) ?? undefined,
          confidence: p.confidence, reason: p.reason, model: "gpt-5.2", effort: "low", promptVersion: "ui-dev-seed",
          status, decidedAt: status === "proposed" ? null : new Date(),
          idempotencyKey: `${PREFIX}${draft.id}:${row.rowIndex}`,
          payloadHash: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
        },
      });
      const accepted = status === "accepted"
        ? { label: p.label ?? payload.label, categoryId: p.category ? cats[p.category] : payload.categoryId, ...(p.linkage ? { linkage: p.linkage } : {}) }
        : {};
      await prisma.importDraftRow.update({
        where: { id: row.id },
        data: { reviewStatus: rowStatus, currentPayload: { ...payload, ...accepted } },
      });
    }
  }
  return draft.id;
}

async function seedStaged(userId: string, cats: Record<string, string>, a: Accounts) {
  await clearStaged(userId);
  const month = monthName(ago(4));
  // Everyday rows that also exist in the ledger make "possible duplicate" at validate.
  const ledgerTwins = await prisma.transaction.findMany({
    where: { userId, accountId: a.uob.id, amountOut: { not: null }, date: { gte: ago(30) }, entrySource: { not: "statement" } },
    orderBy: { date: "asc" },
    take: 4,
  });
  const twins: Staged[] = ledgerTwins.map((t) => ({ date: t.date, description: t.description, amountOut: Number(t.amountOut) }));

  const uob: Staged[] = [
    ...twins,
    { date: ago(28), description: "GRAB *RIDES 8XK2 SINGAPORE", amountOut: 18.4, state: "suggested", label: "Grab", category: "Transportation" },
    { date: ago(27), description: "TONKOTSU KAZAN JEWEL", amountOut: 24.6 },
    { date: ago(25), description: "NETFLIX.COM", amountOut: 19.98 },
    { date: ago(24), description: "AMAZON MKTPLACE PMTS", amountOut: 47.9, state: "proposed", proposal: { label: "Amazon", category: "Shopping", confidence: 0.78, reason: "Amazon marketplace orders are filed under Shopping in your history" } },
    { date: ago(22), description: "KLOOK TRAVEL TECHNOLOGY", amountOut: 86.3, state: "proposed", proposal: { label: "Klook: Universal Studios tickets", category: "Entertainment", confidence: 0.64, reason: "Klook sells attraction tickets; amount matches two adult USS tickets" } },
    { date: ago(21), description: "AGODA.COM HOTEL BKK", amountOut: 412.8, foreign: ["THB", 10450] },
    { date: ago(20), description: "IKEA TAMPINES", amountOut: 159.0, label: "IKEA", category: "Shopping", state: "edited" },
    { date: ago(18), description: "PAYMENT THANK YOU", amountIn: 1311.6, label: "Card payment received", category: "Internal" },
    { date: ago(16), description: "APPLE.COM/BILL", amountOut: 4.98, state: "accepted", proposal: { label: "iCloud+ 200 GB", category: "Subscriptions", confidence: 0.93, reason: "S$4.98 monthly from Apple is your iCloud plan" } },
    { date: ago(15), description: "CHATGPT SUBSCRIPTION", amountOut: 28.75, foreign: ["USD", 20] },
    { date: ago(13), description: "DIN TAI FUNG JEWEL", amountOut: 76.3, state: "rejected", proposal: { label: "Din Tai Fung", category: "Groceries", confidence: 0.41, reason: "Jewel purchases are often groceries" } },
    { date: ago(12), description: "UOB ANNUAL FEE WAIVER REVERSAL", amountIn: 196.2, state: "deselected" },
    { date: ago(11), description: "UOB CARD ANNUAL FEE", amountOut: 196.2, state: "deselected" },
    { date: ago(9), description: "SHOPEE SINGAPORE MP", amountOut: 14.9 },
    { date: ago(8), description: "GOLDEN VILLAGE PLAZA SING", amountOut: 27.0, label: "Movie: Dune 3", category: "Entertainment" },
    { date: ago(6), description: "GUARDIAN HEALTH BEDOK", amountOut: 21.35, state: "warning" },
  ];
  const citi: Staged[] = [
    { date: ago(26), description: "SPOTIFY P2F7A1", amountOut: 11.98 },
    { date: ago(25), description: "EZ-LINK AUTO TOP-UP", amountOut: 30, label: "EZ-Link top-up", category: "Transportation" },
    { date: ago(23), description: "SEVEN-ELEVEN BANGKOK TH", amountOut: 6.42, foreign: ["THB", 162] },
    { date: ago(22), description: "GRAB* A-7QW2 BANGKOK TH", amountOut: 11.85, foreign: ["THB", 299] },
    { date: ago(21), description: "CENTRAL WORLD BANGKOK TH", amountOut: 88.1, foreign: ["THB", 2230], state: "proposed", proposal: { label: "Central World shopping", category: "Shopping", confidence: 0.55, reason: "A department store in Bangkok during your trip" } },
    { date: ago(19), description: "JIM THOMPSON HOUSE TH", amountOut: 9.9, foreign: ["THB", 250] },
    { date: ago(17), description: "FOREIGN TRANSACTION FEE", amountOut: 3.47 },
    { date: ago(14), description: "SISTIC.COM.SG", amountOut: 256, label: "Concert tickets x2", category: "Entertainment" },
    { date: ago(12), description: "PAYMENT - THANK YOU", amountIn: 864.2, state: "proposed", proposal: { label: "Citi card payment", category: "Internal", linkage: { type: "internal" }, confidence: 0.97, reason: "Matches the S$864.20 transfer from DBS Multiplier the day before" } },
    { date: ago(10), description: "STEAMGAMES.COM 4259522985", amountOut: 69.9 },
    { date: ago(7), description: "COLD STORAGE JEWEL", amountOut: 44.15 },
    { date: ago(5), description: "GOJEK SINGAPORE", amountOut: 16.2, state: "suggested", label: "Gojek", category: "Transportation" },
  ];
  const dbs: Staged[] = [
    { date: ago(29), description: "RENT TRANSFER TO MR LIM", amountOut: 1400 },
    { date: ago(27), description: "PAYNOW TRANSFER TO WEI LING", amountOut: 35 },
    { date: ago(25), description: "TOP UP PAYLAH 81234567", amountOut: 150 },
    { date: ago(22), description: "SALARY GIRO ACME ANALYTICS PTE LTD", amountIn: 6850 },
    { date: ago(21), description: "ENDOWUS SG FUND TRANSFER", amountOut: 1000, label: "Endowus", category: "Investments" },
    { date: ago(19), description: "FAST TRANSFER CITIBANK CARD", amountOut: 864.2, state: "proposed", proposal: { label: "Citi card payment", category: "Internal", linkage: { type: "internal" }, confidence: 0.95, reason: "Pays the Citi Rewards statement" } },
    { date: ago(17), description: "BILL PAYMENT UOB CARDS", amountOut: 1311.6 },
    { date: ago(15), description: "PAYNOW FROM TAN JUN HAO", amountIn: 78.15, state: "proposed", proposal: { label: "Jun's share of dinner", category: "Reimbursement", linkage: { type: "reimbursement", reimbursesAllocations: [] }, confidence: 0.82, reason: "Jun is named on the Burnt Ends dinner you paid for 4" } },
    { date: ago(13), description: "SINGTEL MOBILE GIRO", amountOut: 42.8 },
    { date: ago(11), description: "INTEREST CREDIT", amountIn: 18.63 },
    { date: ago(10), description: "ATM WITHDRAWAL DBS TAMPINES", amountOut: 200, state: "edited", label: "Cash", category: "Other" },
    { date: ago(8), description: "SP DIGITAL PTE LTD GIRO", amountOut: 104.2 },
    { date: ago(6), description: "PAYNOW TRANSFER TO 9XXX4417", amountOut: 62 },
  ];
  const youtrip: Staged[] = [
    { date: ago(23), description: "TOP UP FROM DBS", amountIn: 300, label: "YouTrip top-up", category: "Internal" },
    { date: ago(23), description: "FX SGD TO THB", amountOut: 300, foreign: ["THB", 7620], label: "Exchange to THB", category: "Transfers" },
    { date: ago(22), description: "BTS SKYTRAIN SIAM", amountOut: 2.36, currency: "SGD", foreign: ["THB", 60] },
    { date: ago(22), description: "THIPSAMAI PAD THAI", amountOut: 9.45, foreign: ["THB", 240] },
    { date: ago(21), description: "ICONSIAM BANGKOK", amountOut: 51.2, foreign: ["THB", 1300] },
    { date: ago(20), description: "MBK CENTER", amountOut: 18.9, foreign: ["THB", 480], state: "deselected" },
    { date: ago(20), description: "AFTER YOU DESSERT CAFE", amountOut: 13.4, foreign: ["THB", 340], state: "proposed", proposal: { label: "After You dessert", category: "Dining", confidence: 0.88, reason: "A dessert cafe" } },
  ];
  const ids = [
    await stage(userId, cats, a.uob, `UOB_Card_eStatement_${month}.pdf`.replace(" ", "-"), uob),
    await stage(userId, cats, a.citi, `Citi_Rewards_${month}.pdf`.replace(" ", "-"), citi),
    await stage(userId, cats, a.dbs, `DBS_Multiplier_${month}.pdf`.replace(" ", "-"), dbs),
    await stage(userId, cats, a.youtrip, `YouTrip_transactions.csv`, youtrip),
  ];
  // Read each once, as the Imports page does: import rules apply on read.
  for (const id of ids) await HermesWorkflowService.getDraft(userId, id);
  console.log(`  staged: ${ids.length} drafts, ${uob.length + citi.length + dbs.length + youtrip.length} rows`);
}

// ---------------------------------------------------------------------------
// Entries to review, through the assistant API so the service sets the reasons

async function seedReview(userId: string, a: Accounts) {
  const old = await prisma.transaction.findMany({ where: { userId, externalId: { startsWith: `${PREFIX}review:` } }, select: { id: true } });
  if (old.length) await prisma.transaction.deleteMany({ where: { id: { in: old.map((t) => t.id) } } });
  await prisma.financialAccount.deleteMany({ where: { userId, autoCreated: true, autoCreatedFrom: { contains: PREFIX } } });

  const tokenId = randomBytes(8).toString("hex");
  const secret = randomBytes(24).toString("hex");
  await prisma.apiToken.create({
    data: { id: tokenId, userId, name: "ui-dev seed (temporary)", secretHash: createHash("sha256").update(secret).digest("hex"), scopes: ["transactions:write", "transactions:review", "accounts:read"] },
  });
  const bearer = { Authorization: `Bearer pfa_${tokenId}.${secret}` };
  // A ledger row to echo, so one entry is a possible duplicate.
  const twin = await prisma.transaction.findFirst({
    where: { userId, accountId: a.uob.id, amountOut: { not: null }, entrySource: "statement" },
    orderBy: { date: "desc" },
  });
  // A card when the account has one, else the account itself.
  const via = (acct: Acct, card: CardRef | null) => (card ? { card: { last4: card.last4 } } : { account: acct.identifier });
  let n = 0;
  // A fresh id each run: the service skips ids of entries that were deleted.
  const run = Date.now().toString(36);
  const id = () => `${PREFIX}review:${run}:${++n}`;
  const d = (days: number) => iso(ago(days));
  const entries: Array<Record<string, unknown>> = [
    { date: d(1), time: "12:41", description: "TONKOTSU KAZAN JEWEL", amountOut: 24.6, ...via(a.uob, a.cards.uobPay), decision: { category: "Dining", merchant: "Tonkotsu Kazan", confidence: 0.92, transactionType: "purchase" } },
    { date: d(1), time: "19:05", description: "NTUC FAIRPRICE TAMPINES", amountOut: 63.15, ...via(a.uob, a.cards.uob), decision: { category: "Groceries", merchant: "FairPrice", confidence: 0.95, transactionType: "purchase" } },
    { date: d(2), time: "08:12", description: "GRAB *RIDES", amountOut: 18.4, ...via(a.uob, a.cards.uobPay) },
    { date: d(2), time: "21:30", description: "AMAZON MKTPLACE PMTS", amountOut: 47.9, ...via(a.citi, a.cards.citi), decision: { category: "Shopping", merchant: "Amazon", confidence: 0.45, reason: "Could be a gift; not sure" }, questions: [{ field: "category", prompt: "Was this a gift or for yourself?", options: ["Gifts", "Shopping"] }] },
    { date: d(3), time: "13:02", description: "PAYNOW TRANSFER TO WEI LING", amountOut: 35, account: a.dbs.identifier, decision: { category: "Dining", transactionType: "transfer_to_person", confidence: 0.55, reason: "Split lunch?" }, questions: [{ field: "reimbursable", prompt: "Is this your share of lunch, or money Wei Ling will pay back?", options: ["My share", "She'll pay me back"] }] },
    { date: d(3), time: "16:20", description: "AMAZON JP", originalCurrency: "JPY", originalAmount: 5980, ...via(a.uob, a.cards.uob), decision: { category: "Shopping", merchant: "Amazon Japan", confidence: 0.8 } },
    { date: d(4), time: "10:15", description: "LAZADA SG", originalCurrency: "USD", originalAmount: 42, ...via(a.citi, a.cards.citi) },
    { date: d(4), time: "20:14", description: "SHOPEE SINGAPORE MP", amountOut: 32.5, card: { last4: "9917" }, decision: { category: "Shopping", merchant: "Shopee", confidence: 0.7 } },
    { date: d(5), time: "09:03", description: "COFFEE BEAN CHANGI T3", amountOut: 9.8, account: "Trust Card 6620", accountName: "Trust Bank card", decision: { category: "Dining", merchant: "Coffee Bean", confidence: 0.9 } },
    { date: d(1), time: "18:40", description: "PAYNOW FROM PRIYA NAIR", amountIn: 78.15, account: a.paylah.identifier, decision: { category: "Reimbursement", transactionType: "reimbursement", confidence: 0.75, reason: "Likely Priya's share of the Burnt Ends dinner" } },
    { date: d(0), time: "09:12", description: "PAYNOW FROM MEI LING TAN", amountIn: 128, account: a.dbs.identifier },
    { date: d(6), time: "11:55", description: "SHOPEE SINGAPORE MP", amountOut: 12.9, ...via(a.uob, a.cards.uobPay) },
    { date: d(2), time: "07:58", description: "STARBUCKS RAFFLES CITY", amountOut: 8.9, ...via(a.uob, a.cards.uobPay), decision: { category: "Dining", merchant: "Starbucks", confidence: 0.97 } },
    ...(twin
      ? [{ date: iso(twin.date), time: "14:00", description: twin.description, amountOut: Number(twin.amountOut), ...via(a.uob, a.cards.uob), decision: { category: "Shopping", confidence: 0.7 } }]
      : []),
  ];
  const sent: Array<{ externalId: string; body: Record<string, unknown> }> = [];
  for (const body of entries) {
    const externalId = id();
    await call("POST", "/api/agent/transactions", { externalId, ...body }, bearer);
    sent.push({ externalId, body });
  }
  // A message sent again with another amount after it was reviewed: message_changed.
  const resent = sent.find((s) => s.body.description === "STARBUCKS RAFFLES CITY")!;
  await prisma.transaction.updateMany({
    where: { userId, externalId: resent.externalId },
    data: { reviewStatus: "reviewed", reviewReasons: [], reviewedAt: new Date(), label: "Starbucks" },
  });
  await call("POST", "/api/agent/transactions", { externalId: resent.externalId, ...resent.body, amountOut: 18.9 }, bearer).catch((e) =>
    console.warn("  resend:", (e as Error).message),
  );
  await prisma.apiToken.delete({ where: { id: tokenId } });

  // Whatever reason the service didn't produce, add it on a spare entry so every chip shows.
  const mine = await prisma.transaction.findMany({ where: { userId, externalId: { startsWith: `${PREFIX}review:` } }, orderBy: { date: "desc" } });
  const have = new Set(mine.filter((t) => t.reviewStatus === "to_review").flatMap((t) => t.reviewReasons));
  const missing = REVIEW_REASONS.filter((reason) => !have.has(reason));
  const spare = mine.filter((t) => t.reviewStatus === "to_review" && t.amountOut != null && !t.reviewReasons.includes("question"));
  for (const [i, reason] of missing.entries()) {
    const row = spare[i % Math.max(spare.length, 1)];
    if (!row) break;
    await prisma.transaction.update({ where: { id: row.id }, data: { reviewReasons: [...new Set([...row.reviewReasons, reason])] } });
    row.reviewReasons.push(reason);
  }
  const counts: Record<string, number> = {};
  for (const t of await prisma.transaction.findMany({ where: { userId, reviewStatus: "to_review" }, select: { reviewReasons: true } }))
    for (const r of t.reviewReasons) counts[r] = (counts[r] ?? 0) + 1;
  console.log(`  to review: ${mine.filter((t) => t.reviewStatus === "to_review").length} seeded entries; reasons ${JSON.stringify(counts)}`);
  if (missing.length) console.log(`  (added by hand: ${missing.join(", ")})`);
}

// ---------------------------------------------------------------------------

/** After a restore: nothing in the dev copy may reach real mailboxes, SimplyGo or chat accounts. */
async function scrubRestored() {
  const [sessions, tokens, mail, simplygo, chat, oauth] = await Promise.all([
    prisma.session.deleteMany({}),
    prisma.apiToken.deleteMany({}),
    prisma.mailConnection.deleteMany({}),
    prisma.simplyGoConnection.deleteMany({}),
    prisma.chatConnection.deleteMany({}),
    prisma.account.deleteMany({}),
  ]);
  console.log(`  scrubbed: ${sessions.count} sessions, ${tokens.count} API tokens, ${mail.count} mail, ${simplygo.count} SimplyGo, ${chat.count} chat and ${oauth.count} sign-in connections`);
}

async function main() {
  if (flag("--password-only")) {
    if (!process.env.UI_DEV_PASSWORD_HASH) throw new Error("UI_DEV_PASSWORD_HASH is unset");
    await prisma.user.update({ where: { username: USERNAME }, data: { password: process.env.UI_DEV_PASSWORD_HASH } });
    return;
  }
  if (flag("--after-restore")) {
    await scrubRestored();
    if (!(await prisma.user.findUnique({ where: { username: USERNAME } }))) {
      // Sign in as the restored user with the most transactions, under the dev name.
      const top = await prisma.transaction.groupBy({ by: ["userId"], _count: true, orderBy: { _count: { userId: "desc" } }, take: 1 });
      if (!top[0]) throw new Error("The snapshot has no transactions");
      const owner = await prisma.user.findUniqueOrThrow({ where: { id: top[0].userId } });
      await prisma.user.update({ where: { id: owner.id }, data: { username: USERNAME } });
      console.log(`  the snapshot's user "${owner.username}" signs in as "${USERNAME}" here`);
    }
    // Snapshots come with users.password blanked; set the dev one before the
    // longer seeding below, so a failure there still leaves a user you can sign in as.
    if (!process.env.UI_DEV_PASSWORD_HASH) throw new Error("UI_DEV_PASSWORD_HASH is needed after a restore");
    await prisma.user.update({ where: { username: USERNAME }, data: { password: process.env.UI_DEV_PASSWORD_HASH } });
    console.log(`  set the dev password on "${USERNAME}"`);
  }
  console.log(`Seeding the UI dev database for "${USERNAME}"…`);
  const { user, created } = await ensureUser();
  const cats = await ensureCategories(user.id);
  const accounts = (flag("--after-restore") && (await realAccounts(user.id))) || (await ensureAccounts(user.id));
  const hasLedger = await prisma.transaction.count({ where: { userId: user.id, reviewStatus: "reviewed" } });
  if (created || !hasLedger) await seedLedger(user.id, cats, accounts);
  if (flag("--after-restore")) await dropMissingImages(user.id);
  await seedStaged(user.id, cats, accounts);
  await seedReview(user.id, accounts);
  await attachLogos(user.id);
  console.log("Done.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
