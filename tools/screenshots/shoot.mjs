// Screenshots of the main Fortuna screens (web desktop, web phone, Expo web).
//   node shoot.mjs <out-dir> [--web http://127.0.0.1:3678] [--expo http://127.0.0.1:8678] [--only web,phone,mobile]
// Env equivalents: WEB_URL, EXPO_URL, API_URL (the Next server the Expo app's
// /api calls are proxied to; defaults to WEB_URL), SHOT_USER, SHOT_PASSWORD.
// SHOT_THEME=dark|light (default dark). Playwright comes from frontend/node_modules (override
// with PLAYWRIGHT_DIR=<dir containing package.json with playwright>).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(
  path.join(process.env.PLAYWRIGHT_DIR || path.resolve(here, "../../frontend"), "package.json"),
);
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const outDir = path.resolve(args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) || "shots");
const WEB = (flag("web", process.env.WEB_URL || "http://127.0.0.1:3678")).replace(/\/$/, "");
const EXPO = (flag("expo", process.env.EXPO_URL || "http://127.0.0.1:8678")).replace(/\/$/, "");
const API = (process.env.API_URL || WEB).replace(/\/$/, "");
const ONLY = new Set((flag("only", "web,phone,mobile")).split(","));
// Infinite lists keep loading as the page grows; stop there.
const MAX_HEIGHT = Number(process.env.SHOT_MAX_HEIGHT || 9000);
const USER = process.env.SHOT_USER || "demo";
const PASSWORD = process.env.SHOT_PASSWORD || "fortuna-demo-1";
mkdirSync(outDir, { recursive: true });

const results = [];
const problems = [];

const settle = async (page, ms = 800) => {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

/**
 * Full-page shot. Pages that scroll inside an element (the app shell, React
 * Native web) are captured by growing the viewport by that element's overflow.
 */
async function shot(page, name, { grow = true } = {}) {
  const file = path.join(outDir, `${name}.png`);
  const base = page.viewportSize();
  try {
    if (grow) {
      // Scrollers inside the page (app shell, virtualised tables, RN lists) are
      // grown to their content, with their ancestors, until none overflows;
      // the viewport then grows to the document. Restored after the shot.
      for (let round = 0; round < 8; round++) {
        const extra = await page.evaluate(() => {
          const restore = (window.__shotRestore ||= []);
          const force = (el, height) => {
            restore.push([el, el.style.minHeight, el.style.maxHeight, el.style.flexShrink]);
            el.style.minHeight = `${Math.ceil(height)}px`;
            el.style.maxHeight = "none";
            el.style.flexShrink = "0";
          };
          const scrolls = (el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY);
          // Skip screens kept mounted but hidden or covered (inactive tabs, stack screens below).
          const visible = (el) => {
            if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
            const r = el.getBoundingClientRect();
            return r.right > 0 && r.left < window.innerWidth && r.width > 0;
          };
          const onTop = (el) => {
            const r = el.getBoundingClientRect();
            const y = Math.max(0, r.top) + Math.min(r.height / 2, 60);
            const hit = document.elementFromPoint(Math.max(0, r.left) + Math.min(r.width, window.innerWidth) / 2, Math.min(y, window.innerHeight - 1));
            return Boolean(hit && (el.contains(hit) || hit.contains(el)));
          };
          const covered = [...document.querySelectorAll("body *")].filter((el) => scrolls(el) && el.clientHeight > 120 && (!visible(el) || !onTop(el)));
          const shown = (el) => visible(el) && !covered.some((c) => c.contains(el));
          let changed = 0;
          for (const el of document.querySelectorAll("body *")) {
            if (!scrolls(el) || !shown(el)) continue;
            const over = el.scrollHeight - el.clientHeight;
            if (over <= 2 || el.clientHeight <= 120) continue;
            changed++;
            const rr = el.getBoundingClientRect();
            (window.__shotLog ||= []).push(`${Math.round(rr.left)},${Math.round(rr.top)} ${Math.round(rr.width)}x${Math.round(rr.height)} sh=${el.scrollHeight} ${el.getAttribute("data-testid") || ""} ${(el.innerText || "").slice(0, 40).replace(/\n/g, " ")}`);
            force(el, el.getBoundingClientRect().height + over);
            for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
              force(a, a.getBoundingClientRect().height + over);
              if (scrolls(a)) break;
            }
          }
          // With html/body overflow hidden the document never scrolls: use the lowest content.
          let leaf = 0;
          for (const el of document.querySelectorAll("body *")) {
            if (el.children.length || !shown(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.width >= 1 && r.height >= 1) leaf = Math.max(leaf, r.bottom + window.scrollY);
          }
          const doc = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, Math.ceil(leaf));
          return { changed, docOver: doc - window.innerHeight };
        });
        await page.waitForTimeout(500);
        const size = page.viewportSize();
        if (process.env.SHOT_DEBUG) console.log(name, round, JSON.stringify(extra), size.height, await page.evaluate(() => (window.__shotLog || []).splice(0).join(" | ")));
        if (extra.docOver > 2 && size.height < MAX_HEIGHT)
          await page.setViewportSize({ width: base.width, height: Math.min(size.height + extra.docOver + 48, MAX_HEIGHT) });
        else if (!extra.changed) break;
        await page.waitForTimeout(400);
      }
    }
    // Trim the empty space growing leaves below the last visible content.
    const bottom = grow
      ? await page.evaluate(() => {
          let max = 0;
          for (const el of document.querySelectorAll("body *")) {
            if (el.children.length) continue;
            if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
            const r = el.getBoundingClientRect();
            if (r.right <= 0 || r.left >= window.innerWidth) continue;
            const st = getComputedStyle(el);
            if (r.width < 1 || r.height < 1 || st.visibility === "hidden" || st.display === "none") continue;
            if (/nextjs-portal/i.test(el.tagName)) continue;
            max = Math.max(max, r.bottom + window.scrollY);
          }
          return Math.ceil(max);
        })
      : 0;
    const vp = page.viewportSize();
    if (process.env.SHOT_DEBUG) console.log(name, "bottom", bottom, vp.height);
    await page.screenshot({
      path: file,
      fullPage: true,
      ...(bottom > 0 && bottom + 48 < vp.height ? { clip: { x: 0, y: 0, width: vp.width, height: Math.max(bottom + 48, base.height) } } : {}),
    });
    results.push(path.relative(outDir, file));
  } finally {
    await page
      .evaluate(() => {
        for (const [el, minH, maxH, shrink] of (window.__shotRestore || []).reverse())
          Object.assign(el.style, { minHeight: minH, maxHeight: maxH, flexShrink: shrink });
        window.__shotRestore = [];
      })
      .catch(() => {});
    await page.setViewportSize(base);
  }
}

async function step(name, work) {
  try {
    await work();
  } catch (error) {
    problems.push(`${name}: ${String(error.message || error).split("\n")[0]}`);
    console.warn(`! ${name}: ${String(error.message || error).split("\n")[0]}`);
  }
}

async function webLogin(page) {
  await page.goto(`${WEB}/login`);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASSWORD);
  await Promise.all([
    page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60000 }),
    page.locator('button[type="submit"]').click(),
  ]);
  await settle(page);
}

// Ids of the demo user's UOB account, staged import and Tokyo trip (env overrides).
async function demoIds() {
  const db = createRequire(path.resolve(here, "../../services/data-service/package.json"))("@prisma/client");
  const prisma = new db.PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL || "postgresql://financeuser:financepass@127.0.0.1:55678/personal_finance?schema=public" } } });
  try {
    const user = await prisma.user.findUniqueOrThrow({ where: { username: USER } });
    const uob = await prisma.financialAccount.findFirst({ where: { userId: user.id, name: "UOB One Card" } });
    const draft = await prisma.importDraft.findFirst({ where: { userId: user.id, status: "review" } });
    const trip = await prisma.trip.findFirst({ where: { userId: user.id, name: "Tokyo" } });
    return { UOB: uob?.id, DRAFT: draft?.id, TRIP: trip?.id };
  } finally {
    await prisma.$disconnect();
  }
}
const ids = process.env.UOB_ID ? {} : await demoIds();
const UOB = process.env.UOB_ID || ids.UOB, DRAFT = process.env.DRAFT_ID || ids.DRAFT, TRIP = process.env.TRIP_ID || ids.TRIP;
const THEME = process.env.SHOT_THEME || "dark";
const ALL_WEB_PAGES = [
  ["dashboard", "/dashboard"],
  // The dashboard's second tab (Statements or Overview, by workflow mode).
  ["dashboard-statements", "/dashboard", async (page) => {
    await page.getByRole("button", { name: /^(Statements|Overview)$/ }).first().click();
    await settle(page, 1500);
  }],
  ["transactions", "/transactions"],
  // Transactions and To review with their controls open (stage 2 of the visual refresh).
  ["transactions-open", "/transactions", async (page) => {
    await page.locator('button[title="Expand"]').first().click();
    await settle(page, 600);
  }],
  // Menus close on resize, so these are shot at the window's size.
  ["transactions-menu", "/transactions", async (page) => {
    await page.getByRole("button", { name: "Transaction actions" }).first().click();
    await settle(page, 400);
  }, { grow: false }],
  ["transactions-bulk", "/transactions", async (page) => {
    const boxes = page.locator('[role="checkbox"]');
    await boxes.nth(1).click();
    await boxes.nth(2).click();
    await page.locator("button:has(svg.lucide-ellipsis), button:has(svg.lucide-more-horizontal)").first().click();
    await settle(page, 400);
  }, { grow: false }],
  ["review", "/review"],
  ["review-open", "/review", async (page) => {
    // The table's chevron, or "More" on the cards at phone width.
    await page.getByRole("button", { name: /^Show details for/ }).or(page.getByRole("button", { name: "More", exact: true })).nth(1).click();
    await settle(page, 600);
  }],
  ["review-category", "/review", async (page) => {
    await page.locator('[data-col="category"], button[aria-label="Category"]').first().click();
    await settle(page, 400);
  }, { grow: false }],
  ["review-selected", "/review", async (page) => {
    const boxes = page.locator('tbody [role="checkbox"], [role="checkbox"][aria-label^="Select "]');
    await boxes.nth(0).click();
    await boxes.nth(1).click();
    await settle(page, 400);
  }],
  ["staged-import", `/imports/drafts/${DRAFT}`],
  // The staged import with its controls open (stage 3 of the visual refresh).
  ["staged-import-open", `/imports/drafts/${DRAFT}`, async (page) => {
    await page.getByRole("button", { name: /^Show details for/ }).nth(4).click();
    await settle(page, 600);
  }],
  ["staged-import-category", `/imports/drafts/${DRAFT}`, async (page) => {
    await page.locator('[data-col="category"]').nth(4).click();
    await settle(page, 400);
  }, { grow: false }],
  ["reimbursements", "/reimbursements"],
  ["trips", "/trips"],
  ["trip-tokyo", `/trips/${TRIP}`],
  ["trip-tokyo-details", `/trips/${TRIP}/details`],
  ["trip-tokyo-shared", `/trips/${TRIP}/shared`],
  ["trip-tokyo-manage", `/trips/${TRIP}/manage`],
  ["trip-tokyo-funding", `/trips/${TRIP}/manage/funding`],
  ["trip-tokyo-wallets", `/trips/${TRIP}/manage/wallets`],
  ["analytics", "/analytics"],
  ["analytics-insights", "/analytics", async (page) => {
    await page.getByRole("button", { name: /^(Insights|Month insights)$/ }).first().click();
    await settle(page, 1500);
  }],
  ["settings", "/settings"],
  ["settings-accounts", "/settings/accounts"],
  ["settings-account-uob", `/settings/accounts/${UOB}`],
  // A payment-card tile with its fields open.
  ["settings-account-uob-card", `/settings/accounts/${UOB}`, async (page) => {
    await page.getByRole("button", { name: "Edit card 1234" }).click();
    await settle(page, 400);
  }],
  ["settings-categories", "/settings/categories"],
  ["settings-rules", "/settings/rules"],
  ["settings-connections", "/settings/connections"],
  ["settings-account", "/settings/account"],
  ["imports", "/imports"],
  ["import", "/import"],
  // The Edit dialog from a transaction's row menu.
  ["transactions-edit", "/transactions", async (page) => {
    await page.getByRole("button", { name: "Transaction actions" }).first().click();
    await settle(page, 300);
    await page.getByRole("menuitem", { name: "Edit" }).or(page.getByRole("button", { name: "Edit", exact: true })).first().click();
    await settle(page, 800);
  }, { grow: false }],
];
// SHOT_PAGES=dashboard,review limits the web pages (for quick checks).
const WEB_PAGES = process.env.SHOT_PAGES
  ? ALL_WEB_PAGES.filter(([n]) => process.env.SHOT_PAGES.split(",").includes(n))
  : ALL_WEB_PAGES;

async function webRun(browser, label, viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: label.startsWith("phone") ? 2 : 1 });
  // Hide the next dev indicator / issues badge, which isn't part of the app.
  await context.addInitScript(() => {
    const add = () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.appendChild(style);
    };
    if (document.head) add();
    else document.addEventListener("DOMContentLoaded", add);
  });
  await context.addInitScript((theme) => {
    localStorage.setItem("theme-storage", JSON.stringify({ state: { theme }, version: 0 }));
  }, THEME);
  const page = await context.newPage();
  // next dev can be slow to answer the first sign-in after a recompile: retry once.
  await webLogin(page).catch(() => webLogin(page));
  // Warm-up: compile every route once so timings below reflect the app, not next dev.
  for (const [, route] of WEB_PAGES) await page.goto(`${WEB}${route}`).then(() => settle(page, 200)).catch(() => {});

  for (const [name, route, then, options] of WEB_PAGES)
    await step(`${label}/${name}`, async () => {
      await page.goto(`${WEB}${route}`);
      await settle(page, 1200);
      if (then) await then(page);
      await shot(page, `web-${label}/${name}`, options);
    });
  await context.close();
}

async function mobileRun(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await context.addInitScript((theme) => localStorage.setItem("fortuna.theme", theme), THEME);
  const page = await context.newPage();
  // Same-origin proxy for the app's /api calls, as in mobile/tests.
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(EXPO).origin) return route.continue();
    await route.continue({ url: `${API}${url.pathname}${url.search}` });
  });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(EXPO);
  await page.getByLabel("Fortuna server domain or URL", { exact: true }).fill(EXPO, { timeout: 120000 });
  await page.getByLabel("Username", { exact: true }).fill(USER);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("tab", { name: /Transactions/ }).waitFor({ timeout: 60000 });
  await settle(page, 2500);

  const tab = (name) => page.getByRole("tab", { name }).first().click();
  const back = async () => {
    const candidates = [page.getByRole("link", { name: /back/i }), page.getByRole("button", { name: /back/i })];
    for (const c of candidates)
      if (await c.first().isVisible().catch(() => false)) return c.first().click();
    await page.goBack();
  };

  const P = (n) => `mobile-${THEME}/${n}`;
  const open = async (name, go, ms = 2500) => step(name, async () => { await go(); await settle(page, ms); await shot(page, P(name)); });
  await step("home", async () => shot(page, P("home")));
  await open("home-statements", () => page.getByRole("button", { name: /^(Statements|Overview)$/ }).first().click(), 2000);
  await page.getByRole("button", { name: /^This month$/ }).first().click().catch(() => {});
  await settle(page);
  // SHOT_PAGES with only dashboard pages: the phone app's dashboard is enough.
  if (process.env.SHOT_PAGES && process.env.SHOT_PAGES.split(",").every((n) => n.startsWith("dashboard"))) return context.close();
  await open("review", () => page.getByRole("button", { name: /^To review/ }).first().click());
  await open("review-decision", () => page.getByRole("button", { name: "Show decision" }).first().click(), 1200);
  await open("review-edit", () => page.getByRole("button", { name: /^Edit / }).first().click(), 1500);
  await page.keyboard.press("Escape"); await settle(page, 600);
  await page.getByRole("button", { name: /^Close/ }).first().click().catch(() => {}); await settle(page, 600);
  await open("review-category", () => page.getByRole("button", { name: /^Category/ }).first().click(), 1200);
  await page.keyboard.press("Escape"); await settle(page, 600);
  await page.getByRole("button", { name: /^Close/ }).first().click().catch(() => {}); await settle(page, 600);
  await open("review-select", async () => {
    await page.getByRole("button", { name: "Select", exact: true }).filter({ visible: true }).first().click();
    await settle(page, 500);
    await page.getByRole("checkbox").filter({ visible: true }).first().click();
  }, 1200);
  await page.getByRole("button", { name: "Done", exact: true }).filter({ visible: true }).first().click().catch(() => {}); await settle(page, 600);
  await open("staged-import", () => page.getByRole("button", { name: "Review all" }).first().click(), 3500);
  await back(); await settle(page); await back(); await settle(page);
  await tab(/Dashboard/); await settle(page);
  await open("reimbursements", () => page.getByText("Reimbursements", { exact: true }).first().click());
  await back(); await settle(page);
  await open("analytics", () => page.getByRole("button", { name: "Analytics", exact: true }).first().click());
  await back(); await settle(page);
  await open("transactions", () => tab(/Transactions/));
  await open("transactions-select", async () => {
    await page.getByRole("button", { name: "Select", exact: true }).filter({ visible: true }).first().click();
    await settle(page, 500);
    await page.getByRole("button", { name: /grab|daiso|shopee|fairprice/i }).filter({ visible: true }).first().click();
  }, 1200);
  await page.getByRole("button", { name: "Done selecting" }).filter({ visible: true }).first().click().catch(() => {}); await settle(page, 600);
  await open("transaction", () => page.getByRole("button", { name: /grab|daiso|shopee|fairprice/i }).filter({ visible: true }).first().click(), 2500);
  await back(); await settle(page);
  await open("trips", () => tab(/Trips/));
  await open("trip-tokyo", () => page.getByRole("button", { name: "Tokyo", exact: true }).first().click(), 3000);
  await back(); await settle(page);
  await tab(/Dashboard/); await settle(page);
  await open("settings", () => page.getByRole("button", { name: "Settings", exact: true }).first().click(), 1500);
  await open("settings-accounts", () => page.getByText("Accounts & cards", { exact: true }).first().click());
  await open("settings-account-uob", () => page.getByText("UOB One Card", { exact: true }).filter({ visible: true }).first().click());
  await back(); await settle(page); await back(); await settle(page);
  for (const [name, title] of [["settings-categories", "Categories"], ["settings-rules", "Rules & AI"], ["settings-connections", "Connections"], ["settings-account", "Account"]]) {
    await open(name, () => page.getByText(title, { exact: true }).filter({ visible: true }).first().click());
    await back(); await settle(page);
  }
  // The Tokyo trip's Wallets and People tabs.
  await back(); await settle(page);
  await tab(/Trips/); await settle(page);
  await page.getByRole("button", { name: "Tokyo", exact: true }).filter({ visible: true }).first().click(); await settle(page, 3000);
  await open("trip-tokyo-wallets", () => page.getByRole("button", { name: "Wallets", exact: true }).filter({ visible: true }).first().click(), 1500);
  await open("trip-tokyo-people", () => page.getByRole("button", { name: "People", exact: true }).filter({ visible: true }).first().click(), 1500);
  await context.close();
}

const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
);
try {
  if (ONLY.has("web")) await webRun(browser, `desktop-${THEME}`, { width: 1440, height: 1000 });
  if (ONLY.has("phone")) await webRun(browser, `phone-${THEME}`, { width: 390, height: 844 });
  if (ONLY.has("mobile")) await step("mobile", () => mobileRun(browser));
} finally {
  await browser.close();
}
console.log(`\n${results.length} screenshots in ${outDir}`);
for (const r of results) console.log(`  ${r}`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`  ${p}`);
  process.exitCode = 1;
}
