import { test, expect } from "@playwright/test";

test("phone: a reimbursable owed by several people, with linked sliders and amounts, Split evenly and names used before", async ({
  page,
}) => {
  const server = "http://shares-fixture.local";
  await page.addInitScript(
    ({ server }) =>
      sessionStorage.setItem("fortuna.mobile.session", JSON.stringify({ server, token: "qa-token", expiresAt: "2099-01-01" })),
    { server },
  );
  const dinner = {
    id: "dinner",
    date: "2026-11-14",
    description: "BURNT ENDS SINGAPORE",
    label: "Birthday dinner",
    category: null,
    imageId: null,
    amountOut: 90,
    owed: 55,
    covered: 25,
    outstanding: 30,
    note: "Birthday",
    owedBy: "Alice, Bob",
    links: [{ transactionId: "pay", date: "2026-11-16", description: "PAYNOW FROM BOB", label: null, amount: 25 }],
    shares: [
      { id: "s1", name: "Alice", owed: 30, note: null, repaid: 0, left: 30 },
      { id: "s2", name: "Bob", owed: 25, note: null, repaid: 25, left: 0 },
    ],
  };
  const saved: any[] = [];
  await page.route(`${server}/api/mobile/**`, async (route) => {
    const { operation, args } = route.request().postDataJSON() ?? {};
    let data: any = null;
    if (operation === "getCurrentUser") data = { name: "Shares QA", username: "qa", baseCurrency: "SGD" };
    else if (operation === "getOutstandingReimbursements")
      data = { owed: [dinner], unused: [], resolved: [], totals: { owed: 30, unused: 0 }, waiting: { count: 0, owed: 0 } };
    else if (operation === "getOwedByNames")
      data = ["Alice", "Bob", "Priya Nair"].map((name) => ({ name, items: 1, open: 1, lastUsed: "2026-11-14T00:00:00.000Z" }));
    else if (operation === "setTransactionsReimbursable") {
      saved.push(args[0]);
      data = { owed: 90, skipped: [], transactions: [] };
    }
    await route.fulfill({ json: { data } });
  });

  await page.goto("/");
  await page.getByText("Reimbursements", { exact: true }).first().click();
  // Bob has paid his part, so the dinner is only under Alice, with her share.
  await expect(page.getByText("Alice", { exact: true })).toBeVisible();
  await expect(page.getByText(/\$30\.00 share/)).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).last().click();
  await expect(page.getByText("Assign…")).toHaveCount(0);
  await page.getByText("Edit…").click();

  const amount = (who: string) => page.getByLabel(`Amount ${who} owes`);
  const slider = (who: string) => page.getByRole("slider", { name: `Share of the expense for ${who}` });
  await expect(amount("Alice")).toHaveValue("30.00");
  await expect(amount("Bob")).toHaveValue("25.00");
  await expect(slider("Alice")).toHaveAttribute("aria-valuenow", "33");
  await expect(page.getByText("Left unassigned $35.00 · 39%")).toBeVisible();

  // Typing an amount moves the slider.
  await amount("Alice").fill("45");
  await expect(slider("Alice")).toHaveAttribute("aria-valuenow", "50");
  // Split evenly: half each; with me, a third each and mine left unassigned.
  await page.getByText("Split evenly", { exact: true }).click();
  await expect(amount("Alice")).toHaveValue("45.00");
  await expect(amount("Bob")).toHaveValue("45.00");
  await expect(page.getByText("Left unassigned $0.00 · 0%")).toBeVisible();
  await page.getByText("Split evenly with me", { exact: true }).click();
  await expect(amount("Bob")).toHaveValue("30.00");
  await expect(page.getByText("Left unassigned $30.00 · 33%")).toBeVisible();

  // A third person gets what is left; the names used before (not already on it) are offered.
  await page.getByText("Add person", { exact: true }).click();
  await expect(amount("person 3")).toHaveValue("30.00");
  await expect(page.getByRole("button", { name: "Alice for person 3" })).toHaveCount(0);
  await page.getByLabel("Name of person 3").fill("pri");
  await page.getByRole("button", { name: "Priya Nair for person 3" }).click();
  await expect(page.getByLabel("Name of person 3")).toHaveValue("Priya Nair");

  // Moving a slider sets the amount, never past what the others leave.
  const box = await slider("Priya Nair").boundingBox();
  if (!box) throw new Error("no slider");
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
  await expect(amount("Priya Nair")).toHaveValue("9.00");
  await expect(slider("Priya Nair")).toHaveAttribute("aria-valuenow", "10");
  await page.mouse.click(box.x + box.width * 0.95, box.y + box.height / 2);
  await expect(amount("Priya Nair")).toHaveValue("30.00");
  // Too much in total can't be saved.
  await amount("Bob").fill("70");
  await expect(page.getByText("$40.00 more than the expense")).toBeVisible();
  await amount("Bob").fill("20");

  await page.getByRole("button", { name: "Remove Bob" }).click();
  await page.getByText("Save", { exact: true }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toEqual({
    ids: ["dinner"],
    shares: [
      { name: "Alice", amount: 30 },
      { name: "Priya Nair", amount: 30 },
    ],
    note: "Birthday",
  });
});
