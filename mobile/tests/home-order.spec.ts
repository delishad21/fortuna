import { test, expect } from "@playwright/test";
test("phone Home's month view: categories and Latest come before Statements, then Reimbursements", async ({
  page,
}) => {
  const server = "http://home-fixture.local";
  await page.addInitScript(
    ({ server }) =>
      sessionStorage.setItem(
        "fortuna.mobile.session",
        JSON.stringify({ server, token: "qa-token", expiresAt: "2099-01-01" }),
      ),
    { server },
  );
  const today = new Date();
  const day = (d: number) =>
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const month = day(1).slice(0, 7);
  const account = { id: "a1", name: "DBS Multiplier", color: "#E2483D" };
  const daily = {
    hasTransactions: true,
    monthToDate: {
      month,
      currency: "SGD",
      today: day(today.getDate()),
      weekStart: day(Math.max(1, today.getDate() - 3)),
      dayOfMonth: today.getDate(),
      daysInMonth: 31,
      spent: 842.3,
      todaySpent: 12.5,
      weekSpent: 96.4,
      income: 0,
      change: 62.3,
      previous: { hasData: true, month, sameDay: day(today.getDate()), spentSameDay: 780 },
      waiting: { count: 0, amountOut: 0 },
      categories: [
        { key: "food", name: "Food", color: "#F59E0B", spent: 412.1, previousTotal: 620, previousSameDay: 380, transactionCount: 31 },
        { key: "transport", name: "Transportation", color: "#3B82F6", spent: 88.2, previousTotal: 140, previousSameDay: 90, transactionCount: 40 },
        { key: "shopping", name: "Shopping", color: "#8B5CF6", spent: 342, previousTotal: 210, previousSameDay: 150, transactionCount: 4 },
      ],
      accounts: [
        { key: "a1", name: account.name, type: "bank", color: account.color, spent: 842.3, previousSameDay: 780, statementCloses: day(28) },
      ],
    },
    attention: {
      toReview: 0,
      stagedImports: 2,
      unreconciledPastMonths: { count: 1, months: [{ month: "2026-11", count: 1 }] },
      notOnStatement: { count: 0, groups: [] },
      overdueStatements: [],
    },
    recent: [
      { id: "t1", date: day(today.getDate()), description: "Swee Heng Bakery", amountOut: 4.2, account, category: { name: "Food", color: "#F59E0B" } },
      { id: "t2", date: day(today.getDate()), description: "MRT/Bus", amountOut: 1.79, account, category: { name: "Transportation", color: "#3B82F6" } },
    ],
  };
  const data: Record<string, any> = {
    getCurrentUser: { name: "Home QA", username: "qa", baseCurrency: "SGD" },
    getWorkflowPreference: { mode: "daily", chosen: true },
    getDailyOverview: daily,
    getOutstandingReimbursements: { totals: { owed: 24.6 } },
  };
  await page.route(`${server}/api/**`, (route) =>
    route.fulfill({
      json: { data: data[route.request().postDataJSON()?.operation] ?? null },
    }),
  );
  await page.goto("/");
  await expect(page.getByText("Imports waiting to commit")).toBeVisible({ timeout: 30000 });
  // The last match: "Statements" is also the second Home tab's label.
  const top = async (text: string) =>
    (await page.getByText(text, { exact: true }).last().boundingBox())!.y;
  const order = ["Categories so far", "Latest", "Statements", "Reimbursements"];
  const ys = await Promise.all(order.map(top));
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  // The screen scrolls inside the app, so a tall phone-width viewport shows all of it.
  await page.setViewportSize({ width: 390, height: 2000 });
  await page.screenshot({ path: "test-results/home-order-phone.png" });
});
