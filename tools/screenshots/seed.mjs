// Seeds a realistic "demo" user for screenshots. Re-running replaces the user.
//   node seed.mjs <checkout-dir>
// Env: DATABASE_URL (default: the screenshot Postgres on 55678), WEB_URL (http://127.0.0.1:3678),
//      DATA_URL (http://127.0.0.1:4678). Needs the frontend and data-service running
// (registration seeds default categories and import rules; trips, reimbursement links
// and assistant entries go through the data-service API).
import { createRequire } from "node:module";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";

const checkout = path.resolve(process.argv[2] || process.cwd());
const require = createRequire(path.join(checkout, "services/data-service/package.json"));
const { PrismaClient, Prisma } = require("@prisma/client");

const DATABASE_URL =
  process.env.DATABASE_URL ||
  "postgresql://financeuser:financepass@127.0.0.1:55678/personal_finance?schema=public";
const WEB = process.env.WEB_URL || "http://127.0.0.1:3678";
const DATA = process.env.DATA_URL || "http://127.0.0.1:4678";
const INTERNAL = process.env.INTERNAL_SERVICE_TOKEN || "development-only-internal-service-token";
export const USERNAME = "demo";
export const PASSWORD = "fortuna-demo-1";

const prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });

// Deterministic randomness so BEFORE and AFTER runs see the same data.
let seed = 640;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (lo, hi) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;
const day = (iso) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => iso(new Date(day(s).getTime() + n * 86400000));

async function call(base, method, url, body, headers = {}) {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

async function main() {
  await prisma.user.deleteMany({ where: { username: USERNAME } });
  await call(WEB, "POST", "/api/auth/register", {
    name: "Alex Tan",
    username: USERNAME,
    password: PASSWORD,
    baseCurrency: "SGD",
  });
  const user = await prisma.user.findUniqueOrThrow({ where: { username: USERNAME } });
  const userId = user.id;
  const internal = { "x-internal-service-token": INTERNAL, "x-authenticated-user-id": userId };
  const ds = (method, url, body) => call(DATA, method, url, body && { userId, ...body }, internal);

  await prisma.userSettings.update({ where: { userId }, data: { workflowMode: "daily", dateFormat: "dd/MM/yyyy" } });

  // ---- Categories ---------------------------------------------------------
  const extraCategories = [
    { name: "Subscriptions", color: "#6366f1", icon: "repeat" },
    { name: "Investments", color: "#0ea5e9", icon: "trending-up", countInSpending: false },
    { name: "Gifts", color: "#db2777", icon: "gift" },
  ];
  for (const c of extraCategories) await prisma.category.create({ data: { userId, ...c } });
  const tripCats = [
    { name: "Flights", color: "#3b82f6", icon: "plane" },
    { name: "Accommodation", color: "#8b5cf6", icon: "bed" },
    { name: "Attractions", color: "#f59e0b", icon: "ticket" },
    { name: "Fees", color: "#ef4444", icon: "receipt" },
  ];
  for (const c of tripCats)
    await prisma.category.create({ data: { userId, ...c, tripOnly: true, isDefault: true } });
  await prisma.user.update({ where: { id: userId }, data: { tripCategoriesSeeded: true } });
  await prisma.category.updateMany({ where: { userId, name: { in: ["Transfers", "Internal"] } }, data: { countInSpending: false } });
  const cats = Object.fromEntries(
    (await prisma.category.findMany({ where: { userId } })).map((c) => [c.name, c.id]),
  );

  // ---- Accounts and cards -------------------------------------------------
  const account = async (name, type, institution, identifier, color) => {
    const a = await prisma.financialAccount.create({ data: { userId, name, type, institution, color } });
    await prisma.accountIdentifier.create({ data: { userId, accountIdentifier: identifier, accountId: a.id, color } });
    return { ...a, identifier };
  };
  const uob = await account("UOB One Card", "credit_card", "UOB", "4265-XXXX-XXXX-1234", "#1d4ed8");
  const citi = await account("Citi Rewards", "credit_card", "Citibank", "5425-XXXX-XXXX-4591", "#0891b2");
  const dbs = await account("DBS Multiplier", "savings", "DBS", "120-345678-9", "#dc2626");
  const paylah = await account("DBS PayLah!", "other", "DBS", "PayLah 8123 4567", "#e11d48");
  const ezlink = await account("EZ-Link", "other", "EZ-Link", "EZ-Link 1009 2233 4455", "#16a34a");
  const cardUobPhys = await prisma.card.create({ data: { userId, accountId: uob.id, last4: "1234", network: "visa", nickname: "Physical" } });
  const cardUobPay = await prisma.card.create({ data: { userId, accountId: uob.id, last4: "8802", network: "visa", nickname: "Apple Pay" } });
  const cardCiti = await prisma.card.create({ data: { userId, accountId: citi.id, last4: "4591", network: "mastercard" } });
  const cardDbsDebit = await prisma.card.create({ data: { userId, accountId: dbs.id, last4: "7310", network: "visa", nickname: "Debit" } });
  await prisma.transactionSource.createMany({
    data: [
      { userId, accountId: uob.id, kind: "notification", name: "UOB TMRW", senders: ["com.uob.mighty.app"], identifiers: ["ending 1234", "ending 8802"], enabled: true },
      { userId, accountId: citi.id, cardId: cardCiti.id, kind: "email", name: "Citi alerts", senders: ["alerts@citibank.com.sg"], identifiers: ["4591"], enabled: true },
      { userId, accountId: dbs.id, kind: "notification", name: "DBS digibank", senders: ["com.dbs.sg.digibank"], identifiers: ["7310", "120-345678-9"], enabled: true },
      { userId, accountId: paylah.id, kind: "email", name: "PayLah emails", senders: ["paylah.alert@dbs.com"], enabled: true },
    ],
  });

  // ---- Statement imports (Sep–Nov) and ledger ------------------------------
  const rows = []; // transactions to create
  const add = (r) => rows.push(r);
  const merchants = {
    "Groceries": [["NTUC FAIRPRICE TAMPINES", 18, 96], ["COLD STORAGE JEWEL", 22, 74], ["SHENG SIONG BEDOK", 12, 48]],
    "Dining": [["TOAST BOX TAMPINES MALL", 5, 12], ["GRAB *GRABFOOD", 14, 38], ["DIN TAI FUNG JEWEL", 38, 92], ["KOPITIAM BEDOK", 4, 11], ["MCDONALD'S PASIR RIS", 7, 16]],
    "Transportation": [["GRAB *RIDES", 9, 28], ["GOJEK SINGAPORE", 10, 24]],
    "Shopping": [["SHOPEE SINGAPORE", 9, 88], ["UNIQLO 313 SOMERSET", 29, 119], ["LAZADA SG", 12, 65], ["DAISO JEM", 4, 24]],
    "Entertainment": [["GOLDEN VILLAGE PLAZA SING", 13, 32], ["STEAMGAMES.COM", 8, 69]],
    "Health": [["GUARDIAN HEALTH BEDOK", 6, 38], ["WATSONS TAMPINES 1", 8, 42]],
  };
  const cycles = {
    uob: { acct: uob, closings: ["2026-09-06", "2026-10-06", "2026-11-06", "2026-12-06"], parser: "uob_cc", file: (c) => `UOB_Card_eStatement_${c.slice(0, 7)}.pdf` },
    citi: { acct: citi, closings: ["2026-09-22", "2026-10-22", "2026-11-22"], parser: "citi_cc", file: (c) => `Citi_Rewards_${c.slice(0, 7)}.pdf` },
    dbs: { acct: dbs, closings: ["2026-09-30", "2026-10-31", "2026-11-30"], parser: "dbs_savings", file: (c) => `DBS_Multiplier_${c.slice(0, 7)}.pdf` },
    paylah: { acct: paylah, closings: ["2026-09-30", "2026-10-31", "2026-11-30"], parser: "dbs_paylah", file: (c) => `PayLah_${c.slice(0, 7)}.pdf` },
  };
  const lastClosing = (k) => cycles[k].closings[cycles[k].closings.length - 1];

  // Spending, Sep 1 – Dec 14 (skipping the Tokyo trip days).
  for (let d = "2026-09-01"; d <= "2026-12-14"; d = addDays(d, 1)) {
    if (d >= "2026-11-28" && d <= "2026-12-05") continue;
    const n = rand() < 0.45 ? 1 : rand() < 0.5 ? 0 : 2;
    for (let i = 0; i < n; i++) {
      const category = pick(["Groceries", "Dining", "Dining", "Dining", "Transportation", "Shopping", "Entertainment", "Health", "Groceries"]);
      const [description, lo, hi] = pick(merchants[category]);
      const where = rand();
      const acct = where < 0.55 ? "uob" : where < 0.75 ? "citi" : where < 0.9 ? "paylah" : "dbs";
      add({ date: d, description, category, amountOut: between(lo, hi), acct, card: acct === "uob" ? (rand() < 0.6 ? cardUobPay : cardUobPhys) : acct === "citi" ? cardCiti : acct === "dbs" ? cardDbsDebit : null });
    }
  }
  for (const m of ["09", "10", "11"]) {
    add({ date: `2026-${m}-25`, description: "SALARY GIRO ACME ANALYTICS PTE LTD", category: "Income", amountIn: 6850, acct: "dbs", label: "Salary" });
    add({ date: `2026-${m}-03`, description: "NETFLIX.COM", category: "Subscriptions", amountOut: 19.98, acct: "uob", card: cardUobPhys, label: "Netflix" });
    add({ date: `2026-${m}-08`, description: "SPOTIFY P2F7A1", category: "Subscriptions", amountOut: 11.98, acct: "citi", card: cardCiti, label: "Spotify" });
    add({ date: `2026-${m}-12`, description: "SP DIGITAL PTE LTD GIRO", category: "Utilities", amountOut: between(88, 132), acct: "dbs", label: "SP Group" });
    add({ date: `2026-${m}-15`, description: "SINGTEL MOBILE GIRO", category: "Utilities", amountOut: 42.8, acct: "dbs", label: "Singtel" });
    add({ date: `2026-${m}-26`, description: "ENDOWUS SG FUND TRANSFER", category: "Investments", amountOut: 1000, acct: "dbs", label: "Endowus" });
    add({ date: `2026-${m}-18`, description: "BILL PAYMENT UOB CARDS", category: "Internal", amountOut: between(900, 1500), acct: "dbs", label: "UOB card payment" });
    add({ date: `2026-${m}-19`, description: "PAYMENT THANK YOU", category: "Internal", amountIn: between(900, 1500), acct: "uob", label: "Card payment received" });
    add({ date: `2026-${m}-05`, description: "TOP-UP TO PAYLAH! FROM DBS", category: "Internal", amountIn: 150, acct: "paylah", label: "PayLah top-up" });
    add({ date: `2026-${m}-05`, description: "TOP UP PAYLAH 81234567", category: "Internal", amountOut: 150, acct: "dbs", label: "PayLah top-up" });
    add({ date: `2026-${m}-01`, description: "RENT TRANSFER TO MR LIM", category: "Other", amountOut: 1400, acct: "dbs", label: "Rent" });
    add({ date: `2026-${m}-09`, description: "EZ-LINK AUTO TOP-UP", category: "Transportation", amountOut: 30, acct: "citi", card: cardCiti, label: "EZ-Link top-up" });
  }
  add({ date: "2026-12-03", description: "NETFLIX.COM", category: "Subscriptions", amountOut: 19.98, acct: "uob", card: cardUobPhys, label: "Netflix" });
  add({ date: "2026-12-01", description: "RENT TRANSFER TO MR LIM", category: "Other", amountOut: 1400, acct: "dbs", label: "Rent" });
  add({ date: "2026-12-08", description: "SPOTIFY P2F7A1", category: "Subscriptions", amountOut: 11.98, acct: "citi", card: cardCiti, label: "Spotify" });
  add({ date: "2026-12-12", description: "SP DIGITAL PTE LTD GIRO", category: "Utilities", amountOut: 104.2, acct: "dbs", label: "SP Group" });

  // Trip-related ledger rows.
  const flights = { date: "2026-10-14", description: "SINGAPORE AIRLINES 6182934", category: "Other", amountOut: 1248.4, acct: "uob", card: cardUobPhys, label: "SIA flights to Tokyo", key: "flights" };
  const hotel = { date: "2026-11-20", description: "BOOKING.COM HOTEL GRACERY SHINJUKU", category: "Other", amountOut: 986.5, acct: "citi", card: cardCiti, label: "Hotel Gracery Shinjuku", key: "hotel" };
  const revolutTopup = { date: "2026-11-24", description: "FAST TRANSFER REVOLUT LTD", category: "Transfers", amountOut: 600, acct: "dbs", label: "Revolut top-up", key: "revolut" };
  const cashChange = { date: "2026-11-26", description: "CASH WITHDRAWAL ATM DBS TAMPINES", category: "Transfers", amountOut: 300, acct: "dbs", label: "Yen cash", key: "cash" };
  [flights, hotel, revolutTopup, cashChange].forEach(add);
  for (const [d, desc, jpy, sgd] of [
    ["2026-11-29", "UNIQLO GINZA TOKYO JP", 12900, 117.4],
    ["2026-12-01", "DON QUIJOTE SHIBUYA JP", 8640, 78.6],
    ["2026-12-03", "PARCO SHIBUYA JP", 15400, 140.1],
  ])
    add({ date: d, description: desc, category: "Shopping", amountOut: sgd, acct: "uob", card: cardUobPay, originalCurrency: "JPY", originalAmount: jpy });

  // Reimbursements.
  const groupDinner = { date: "2026-11-14", description: "BURNT ENDS SINGAPORE", category: "Dining", amountOut: 312.6, acct: "uob", card: cardUobPhys, label: "Birthday dinner (paid for 4)", reimbursable: true, reimbursableNote: "Birthday dinner", shares: [{ name: "Jun", amount: 78.15 }, { name: "Wei", amount: 78.15 }, { name: "Priya", amount: 78.15 }], key: "dinner" };
  const junPaid = { date: "2026-11-16", description: "PAYNOW FROM TAN JUN HAO", category: "Reimbursement", amountIn: 78.15, acct: "paylah", label: "Jun's share of dinner", key: "jun" };
  const concert = { date: "2026-12-02", description: "SISTIC.COM.SG", category: "Entertainment", amountOut: 256, acct: "citi", card: cardCiti, label: "Concert tickets x2", reimbursable: true, reimbursableAmount: 128, reimbursableOwedBy: "Mei", reimbursableNote: "Mei's ticket", key: "concert" };
  [groupDinner, junPaid, concert].forEach(add);

  // Import batches, one per statement, and its period.
  const batchFor = new Map();
  for (const [k, c] of Object.entries(cycles)) {
    let prev = null;
    for (const closing of c.closings) {
      const start = prev ? addDays(prev, 1) : addDays(closing, -30);
      const committed = new Date(day(addDays(closing, 3)).getTime() + 10 * 3600000);
      const batch = await prisma.importBatch.create({
        data: { userId, filename: c.file(closing), fileType: "pdf", parserId: c.parser, status: "COMMITTED", uploadedAt: committed, committedAt: committed, expiresAt: new Date(committed.getTime() + 86400000) },
      });
      batchFor.set(`${k}:${closing}`, { batch, start, closing, rows: [] });
      prev = closing;
    }
  }
  const statementOf = (r) => {
    const c = cycles[r.acct];
    let prev = null;
    for (const closing of c.closings) {
      const start = prev ? addDays(prev, 1) : addDays(closing, -30);
      if (r.date >= start && r.date <= closing) return batchFor.get(`${r.acct}:${closing}`);
      prev = closing;
    }
    return null;
  };

  const ids = {};
  let ext = 0;
  for (const r of rows.sort((a, b) => a.date.localeCompare(b.date))) {
    const acct = cycles[r.acct].acct;
    const stmt = statementOf(r);
    const fromStatement = Boolean(stmt);
    // Several people owing their own amounts: the transaction carries their sum and joined names.
    const owed = r.shares ? Math.round(r.shares.reduce((sum, s) => sum + s.amount, 0) * 100) / 100 : r.reimbursableAmount;
    const owedBy = r.shares ? r.shares.map((s) => s.name).join(", ") : r.reimbursableOwedBy;
    const data = {
      userId,
      date: day(r.date),
      description: r.description,
      label: r.label ?? null,
      categoryId: cats[r.category],
      amountIn: r.amountIn ?? null,
      amountOut: r.amountOut ?? null,
      accountId: acct.id,
      cardId: r.card?.id ?? null,
      currency: "SGD",
      originalCurrency: r.originalCurrency ?? null,
      originalAmount: r.originalAmount ?? null,
      entrySource: fromStatement ? "statement" : "assistant",
      reconciled: fromStatement,
      reconciledAt: fromStatement ? day(addDays(stmt.closing, 3)) : null,
      importBatchId: stmt?.batch.id ?? null,
      externalId: fromStatement ? null : `seed-entry-${++ext}`,
      reviewStatus: "reviewed",
      reviewedAt: fromStatement ? null : day(addDays(r.date, 1)),
      source: fromStatement ? acct.institution : null,
      reimbursable: Boolean(r.reimbursable),
      reimbursableAmount: owed ?? null,
      reimbursableOwedBy: owedBy ?? null,
      reimbursableNote: r.reimbursableNote ?? null,
      metadata: fromStatement ? { sourceFilename: stmt.batch.filename } : { channel: "notification" },
      ...(r.category === "Reimbursement" ? { linkage: { type: "reimbursement" } } : {}),
      ...(r.category === "Internal" ? { linkage: { type: "internal" } } : {}),
    };
    const t = await prisma.transaction.create({ data });
    if (r.shares) {
      // The trigger made one share from the transaction's fields; replace it with one per person.
      await prisma.reimbursableShare.deleteMany({ where: { transactionId: t.id } });
      await prisma.reimbursableShare.createMany({
        data: r.shares.map((s, position) => ({ userId, transactionId: t.id, position, name: s.name, amount: s.amount, note: null })),
      });
    }
    if (stmt) stmt.rows.push(r.date);
    if (r.key) ids[r.key] = t.id;
  }
  for (const [key, s] of batchFor) {
    const [, closing] = key.split(":");
    const acct = cycles[key.split(":")[0]].acct;
    const dates = s.rows.sort();
    await prisma.statementPeriod.create({
      data: {
        userId, accountId: acct.id, periodStart: day(s.start), periodEnd: day(closing), statementDate: day(closing), closingDate: day(closing),
        basis: "printed_period", firstRowDate: dates[0] ? day(dates[0]) : null, lastRowDate: dates.at(-1) ? day(dates.at(-1)) : null,
        rowCount: dates.length, importBatchId: s.batch.id, sourceFilename: s.batch.filename, parserId: s.batch.parserId,
      },
    });
  }

  // Reimbursement link: Jun's PayNow pays back part of the dinner.
  await ds("PUT", "/api/reimbursements/links", {
    subject: { transactionId: ids.jun },
    role: "reimbursement",
    links: [{ other: { transactionId: ids.dinner }, amount: 78.15 }],
  });

  // ---- Import rules (on top of the bootstrapped defaults) ------------------
  const rules = [
    { name: "Salary", matchValue: "SALARY GIRO", setCategoryName: "Income", setLabel: "Salary", hitCount: 3 },
    { name: "Netflix", matchValue: "NETFLIX", setCategoryName: "Subscriptions", setLabel: "Netflix", hitCount: 4 },
    { name: "Spotify", matchValue: "SPOTIFY", setCategoryName: "Subscriptions", setLabel: "Spotify", hitCount: 4 },
    { name: "Grab rides", matchValue: "GRAB *RIDES", setCategoryName: "Transportation", amountMax: 60, hitCount: 9 },
    { name: "Rent to Mr Lim", matchValue: "RENT TRANSFER TO MR LIM", setCategoryName: "Other", setLabel: "Rent", accountId: dbs.id, hitCount: 4 },
    { name: "UOB card payment", matchValue: "BILL PAYMENT UOB CARDS", markInternal: true, setLabel: "UOB card payment", hitCount: 3 },
    { name: "SP Group bill", matchValue: "SP DIGITAL", setCategoryName: "Utilities", setLabel: "SP Group", origin: "assistant_detected", reason: "Every month around the 12th, SP DIGITAL GIRO is filed under Utilities.", hitCount: 1 },
  ];
  let order = 100;
  for (const r of rules)
    await prisma.importRule.create({ data: { userId, matchType: "description_contains", sortOrder: order++, lastHitAt: day("2026-12-12"), ...r } });

  // ---- Assistant API token and entries still to review --------------------
  const tokenId = randomBytes(8).toString("hex");
  const secret = randomBytes(24).toString("hex");
  await prisma.apiToken.create({
    data: { id: tokenId, userId, name: "Hermes", secretHash: createHash("sha256").update(secret).digest("hex"), scopes: ["transactions:write", "transactions:review", "accounts:read"], lastUsedAt: day("2026-12-15") },
  });
  const bearer = { Authorization: `Bearer pfa_${tokenId}.${secret}` };
  const entry = (body) => call(DATA, "POST", "/api/agent/transactions", body, bearer);
  const now = Date.parse("2026-12-14T10:00:00Z");
  const notif = (pkg, i) => `notif:${pkg}:0|${pkg}|${i}|null|10${i}:${now - i * 3600000}`;
  const toReview = [
    { date: "2026-12-07", time: "12:41", description: "TONKOTSU KAZAN JEWEL", amountOut: 24.6, card: { last4: "8802" }, decision: { category: "Dining", merchant: "Tonkotsu Kazan", confidence: 0.92, transactionType: "purchase" } },
    { date: "2026-12-08", time: "19:05", description: "NTUC FAIRPRICE TAMPINES", amountOut: 63.15, card: { last4: "1234" }, decision: { category: "Groceries", merchant: "FairPrice", confidence: 0.95, transactionType: "purchase" } },
    { date: "2026-12-09", time: "08:12", description: "GRAB *RIDES", amountOut: 18.4, card: { last4: "8802" }, decision: { category: "Transportation", merchant: "Grab", confidence: 0.9 } },
    { date: "2026-12-10", time: "21:30", description: "AMAZON MKTPLACE PMTS", amountOut: 47.9, card: { last4: "4591" }, decision: { category: "Shopping", merchant: "Amazon", confidence: 0.45, reason: "Could be a gift; not sure" }, questions: [{ field: "category", prompt: "Was this a gift or for yourself?", options: ["Gifts", "Shopping"] }] },
    { date: "2026-12-11", time: "13:02", description: "PAYNOW TRANSFER TO WEI LING", amountOut: 35, account: dbs.identifier, decision: { category: "Dining", transactionType: "transfer_to_person", confidence: 0.55, reason: "Split lunch?" }, questions: [{ field: "reimbursable", prompt: "Is this your share of lunch, or money Wei Ling will pay back?", options: ["My share", "She'll pay me back"] }] },
    { date: "2026-12-12", time: "10:47", description: "STEAMGAMES.COM 4259522985", amountOut: 69.9, card: { last4: "4591" }, decision: { category: "Entertainment", merchant: "Steam", confidence: 0.88 } },
    { date: "2026-12-12", time: "16:20", description: "AMAZON JP", originalCurrency: "JPY", originalAmount: 5980, card: { last4: "1234" }, decision: { category: "Shopping", merchant: "Amazon Japan", confidence: 0.8 } },
    { date: "2026-12-13", time: "11:55", description: "PAYLAH! TO KOPI & TOAST", amountOut: 6.8, account: paylah.identifier, decision: { category: "Dining", confidence: 0.85 } },
    { date: "2026-12-13", time: "20:14", description: "SHOPEE SINGAPORE MP", amountOut: 32.5, card: { last4: "9917" }, decision: { category: "Shopping", merchant: "Shopee", confidence: 0.7 } },
    { date: "2026-12-14", time: "09:03", description: "GUARDIAN HEALTH BEDOK", amountOut: 21.35, card: { last4: "8802" }, decision: { category: "Health", merchant: "Guardian", confidence: 0.9 } },
    { date: "2026-12-14", time: "18:40", description: "PAYNOW FROM PRIYA NAIR", amountIn: 78.15, account: paylah.identifier, decision: { category: "Reimbursement", transactionType: "reimbursement", confidence: 0.75, reason: "Likely Priya's share of the Burnt Ends dinner" } },
  ];
  let i = 0;
  for (const e of toReview) {
    const pkg = e.account === paylah.identifier ? "com.dbs.dbspaylah" : e.account ? "com.dbs.sg.digibank" : "com.uob.mighty.app";
    await entry({ externalId: notif(pkg, ++i), ...e });
  }

  // ---- Tokyo trip ---------------------------------------------------------
  const { trip } = await ds("POST", "/api/trips", { name: "Tokyo", startDate: "2026-11-28", endDate: "2026-12-05", notes: "Winter trip with Mei" });
  const { wallet: revolut } = await ds("POST", `/api/trips/${trip.id}/wallets`, { name: "Revolut", currency: "JPY", color: "#0f172a" });
  const { wallet: cash } = await ds("POST", `/api/trips/${trip.id}/wallets`, { name: "Cash", currency: "JPY", color: "#16a34a" });
  await ds("POST", `/api/trips/${trip.id}/fundings`, { walletId: revolut.id, bankTransactionId: ids.revolut, sourceCurrency: "SGD", sourceAmount: 600, destinationCurrency: "JPY", destinationAmount: 66420 });
  await ds("POST", `/api/trips/${trip.id}/fundings`, { walletId: cash.id, bankTransactionId: ids.cash, sourceCurrency: "SGD", sourceAmount: 300, destinationCurrency: "JPY", destinationAmount: 33000 });
  await ds("POST", `/api/trips/${trip.id}/entries/from-main`, {
    items: [
      { transactionId: ids.flights, entryType: "spending", categoryId: cats.Flights },
      { transactionId: ids.hotel, entryType: "spending", categoryId: cats.Accommodation },
    ],
  });
  const participants = await ds("POST", `/api/trips/${trip.id}/participants`, { name: "Mei" }).catch((e) => (console.warn(e.message), null));
  const meiId = participants?.participant?.id ?? participants?.id ?? null;
  const spend = [
    ["2026-11-28", "Narita Express", "Transportation", revolut, 3070],
    ["2026-11-28", "Ichiran Shinjuku", "Dining", cash, 2360],
    ["2026-11-29", "Suica top-up", "Transportation", cash, 5000],
    ["2026-11-29", "Tsukiji outer market", "Dining", cash, 4200],
    ["2026-11-30", "teamLab Planets", "Attractions", revolut, 7600],
    ["2026-11-30", "Afuri ramen", "Dining", revolut, 2780],
    ["2026-12-01", "Shibuya Sky", "Attractions", revolut, 4400],
    ["2026-12-01", "7-Eleven", "Groceries", cash, 1180],
    ["2026-12-02", "Hakone Free Pass", "Transportation", revolut, 12200],
    ["2026-12-02", "Ryokan dinner", "Dining", revolut, 9800],
    ["2026-12-03", "Pokemon Center", "Shopping", revolut, 6930],
    ["2026-12-04", "Sushi Dai", "Dining", cash, 9000],
    ["2026-12-04", "Coin lockers", "Fees", cash, 800],
    ["2026-12-05", "Haneda limousine bus", "Transportation", revolut, 3600],
  ];
  for (const [date, description, category, wallet, amount] of spend)
    await ds("POST", `/api/trips/${trip.id}/entries`, { walletId: wallet.id, type: "spending", date, description, categoryId: cats[category], localCurrency: "JPY", localAmount: amount });
  if (meiId)
    await ds("POST", `/api/trips/${trip.id}/entries`, { type: "spending", paidByParticipantId: meiId, date: "2026-12-03", description: "Yakiniku dinner (Mei paid)", categoryId: cats.Dining, localCurrency: "JPY", localAmount: 8400, baseAmount: 76.4 }).catch((e) => console.warn("IOU:", e.message));

  // A past trip so the list has more than one card.
  const { trip: bali } = await ds("POST", "/api/trips", { name: "Bali long weekend", startDate: "2026-09-11", endDate: "2026-09-14" });
  const { wallet: idr } = await ds("POST", `/api/trips/${bali.id}/wallets`, { name: "Cash", currency: "IDR", color: "#f59e0b" });
  await ds("POST", `/api/trips/${bali.id}/fundings`, { walletId: idr.id, sourceCurrency: "SGD", sourceAmount: 250, destinationCurrency: "IDR", destinationAmount: 2925000 });
  for (const [date, description, category, amount] of [
    ["2026-09-11", "Airport taxi", "Transportation", 250000],
    ["2026-09-12", "Villa Seminyak", "Accommodation", 1450000],
    ["2026-09-12", "Warung Babi Guling", "Dining", 180000],
    ["2026-09-13", "Uluwatu temple", "Attractions", 100000],
    ["2026-09-13", "La Brisa dinner", "Dining", 620000],
  ])
    await ds("POST", `/api/trips/${bali.id}/entries`, { walletId: idr.id, type: "spending", date, description, categoryId: cats[category], localCurrency: "IDR", localAmount: amount });

  const counts = await prisma.transaction.groupBy({ by: ["reviewStatus"], where: { userId }, _count: true });
  console.log(JSON.stringify({ userId, username: USERNAME, password: PASSWORD, tripId: trip.id, counts }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
