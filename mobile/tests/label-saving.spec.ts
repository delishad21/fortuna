import { test, expect, type Locator, type Page } from "@playwright/test";
import { labelServer } from "./label-fixture";

/**
 * Labels typed on a card and not saved yet, when a button is tapped with the
 * keyboard still open. On the phone that tap doesn't blur the label's box; a
 * mouse click in a browser does, so `tap` presses the button without moving
 * the focus.
 */
const tap = (button: Locator) => button.dispatchEvent("click");

async function open(page: Page) {
  const server = "http://labels-fixture.local";
  const backend = labelServer();
  const alerts: string[] = [];
  page.on("dialog", (dialog) => {
    if (dialog.type() === "alert") alerts.push(dialog.message());
    void dialog.accept();
  });
  await page.addInitScript(
    ({ server }) => sessionStorage.setItem("fortuna.mobile.session", JSON.stringify({ server, token: "qa-token", expiresAt: "2099-01-01" })),
    { server },
  );
  await page.route(`${server}/api/**`, async (route) => {
    if (route.request().url().endsWith("/parse")) return route.fulfill({ json: { data: backend.parsed } });
    const { operation, args } = route.request().postDataJSON() ?? {};
    try {
      await route.fulfill({ json: { data: await backend.answer(operation, args) } });
    } catch (error: any) {
      await route.fulfill({ status: 503, json: { error: error.message } });
    }
  });
  await page.goto("/");
  return { ...backend, alerts };
}

async function openReview(page: Page) {
  const backend = await open(page);
  await page.getByRole("button", { name: /^To review/ }).first().click({ timeout: 60000 });
  await expect(page.getByLabel("Label for SIMPLYGO SIMEI")).toBeVisible();
  return backend;
}

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

test("Mark reviewed with the label still being typed: label first, then the status", async ({ page }) => {
  const { changes, entries } = await openReview(page);
  const label = page.getByLabel("Label for SIMPLYGO SIMEI");
  await label.fill("MRT/Bus (Johan)");
  await tap(button(page, "Mark reviewed").first());
  await expect(label).toHaveCount(0);
  expect(changes).toEqual(["label e1 MRT/Bus (Johan)", "reviewed e1"]);
  expect(entries[0]).toMatchObject({ label: "MRT/Bus (Johan)", reviewStatus: "reviewed" });
});

test("a label that isn't saved: the error shows, the entry stays with the text, and trying again works", async ({ page }) => {
  const { changes, state, alerts } = await openReview(page);
  state.refuseLabels = true;
  const label = page.getByLabel("Label for SIMPLYGO SIMEI");
  await label.fill("Airport");
  await tap(button(page, "Mark reviewed").first());
  await expect.poll(() => alerts.length).toBe(1);
  expect(alerts[0]).toContain("The label “Airport” wasn't saved: The server is busy");
  await expect(label).toHaveValue("Airport");
  expect(changes).toEqual(["refused e1"]);
  state.refuseLabels = false;
  await tap(button(page, "Mark reviewed").first());
  await expect(label).toHaveCount(0);
  expect(changes).toEqual(["refused e1", "label e1 Airport", "reviewed e1"]);
});

test("Mark all reviewed, and Mark reviewed for a selection, save the covered labels first", async ({ page }) => {
  const { changes } = await openReview(page);
  await button(page, "Select entries").click();
  await page.getByRole("checkbox", { name: /^Select/ }).first().click();
  await page.getByLabel("Label for SIMPLYGO SIMEI").fill("Selected");
  await tap(button(page, "Mark reviewed"));
  await expect(page.getByLabel("Label for SIMPLYGO SIMEI")).toHaveCount(0);
  expect(changes).toEqual(["label e1 Selected", "reviewed e1"]);
  await button(page, "Done").click();
  await page.getByLabel("Label for SIMPLYGO EXPO").fill("All of them");
  await tap(button(page, "Mark all reviewed"));
  await expect(page.getByLabel("Label for SIMPLYGO EXPO")).toHaveCount(0);
  expect(changes.slice(2)).toEqual(["label e2 All of them", "reviewed e2,e3"]);
});

test("Done saves once, and Edit and an answer keep the typed label", async ({ page }) => {
  const { changes } = await openReview(page);
  const first = page.getByLabel("Label for SIMPLYGO SIMEI");
  await first.fill("Once");
  await first.press("Enter");
  await first.blur();
  await expect.poll(() => changes).toEqual(["label e1 Once"]);
  await page.getByLabel("Label for SIMPLYGO BEDOK").fill("Client visit");
  await tap(button(page, "Work"));
  await expect.poll(() => changes.slice(1)).toEqual(["label e3 Client visit", "answer e3 work"]);
  await page.getByLabel("Label for SIMPLYGO EXPO").fill("Typed");
  await tap(button(page, /^Edit/).nth(1));
  await expect(page.getByText("Typed", { exact: true })).toBeVisible();
  await expect.poll(() => changes.slice(3)).toEqual(["label e2 Typed"]);
});

test("leaving the screen saves the typed label", async ({ page }) => {
  const { changes } = await openReview(page);
  await page.getByLabel("Label for SIMPLYGO SIMEI").fill("On the way out");
  await tap(page.getByRole("link", { name: /back$/ }));
  await expect(page.getByLabel("Label for SIMPLYGO SIMEI")).toHaveCount(0);
  await expect.poll(() => changes).toEqual(["label e1 On the way out"]);
});

test("a staged import commits with the label still being typed, and not without it", async ({ page }) => {
  const { changes, state, alerts } = await openReview(page);
  await button(page, "Review all").click();
  const label = page.getByLabel("Label for GRAB RIDE");
  await label.fill("Ride home");
  state.refuseLabels = true;
  await tap(button(page, /^Validate & commit/));
  await expect.poll(() => alerts.length).toBe(1);
  expect(changes).toEqual(["refused r1"]);
  await expect(label).toHaveValue("Ride home");
  state.refuseLabels = false;
  await tap(button(page, /^Validate & commit/));
  await expect.poll(() => changes.slice(1)).toEqual(["row r1 Ride home", "validate Ride home|", "commit"]);
});

test("a trip import sends the label still being typed", async ({ page }) => {
  const { changes } = await open(page);
  await page.getByRole("tab", { name: /Trips/ }).click({ timeout: 60000 });
  await page.getByText("Tokyo", { exact: true }).first().click();
  await button(page, "Import").last().click();
  await button(page, /^Statement type/).click();
  await page.getByText("Trip CSV", { exact: true }).last().click();
  const chooser = page.waitForEvent("filechooser");
  await button(page, "Add files").click();
  await (await chooser).setFiles({ name: "trip.csv", mimeType: "text/csv", buffer: Buffer.from("x") });
  await button(page, "Read & review").click();
  await page.getByLabel("Label for RAMEN YA").fill("Dinner");
  await tap(button(page, /^Import 2 rows/));
  await expect.poll(() => changes).toEqual(["trip import Dinner|-"]);
});
