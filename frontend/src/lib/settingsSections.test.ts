import { test } from "node:test";
import assert from "node:assert/strict";
import { SETTINGS_SECTIONS, settingsRedirect, settingsSectionOf } from "./settingsSections";

test("old ?tab= links go to the section that now holds the tab", () => {
  assert.equal(settingsRedirect("profile"), "/settings/account");
  assert.equal(settingsRedirect("rules"), "/settings/rules");
  assert.equal(settingsRedirect("email"), "/settings/connections");
  assert.equal(settingsRedirect("simplygo"), "/settings/connections");
  assert.equal(settingsRedirect("api"), "/settings/account");
  assert.equal(settingsRedirect("ai"), "/settings/rules");
});

test("tab values are read loosely, and the first of repeated tabs wins", () => {
  assert.equal(settingsRedirect(" Rules "), "/settings/rules");
  assert.equal(settingsRedirect(["email", "api"]), "/settings/connections");
});

test("no tab or an unknown tab stays on /settings", () => {
  assert.equal(settingsRedirect(undefined), null);
  assert.equal(settingsRedirect(null), null);
  assert.equal(settingsRedirect(""), null);
  assert.equal(settingsRedirect("nope"), null);
  assert.equal(settingsRedirect([]), null);
});

test("five sections, and paths map back to their section", () => {
  assert.deepEqual(
    SETTINGS_SECTIONS.map((section) => section.key),
    ["accounts", "categories", "rules", "connections", "account"],
  );
  assert.equal(settingsSectionOf("/settings/accounts"), "accounts");
  assert.equal(settingsSectionOf("/settings/account"), "account");
  assert.equal(settingsSectionOf("/settings/rules/extra"), "rules");
  assert.equal(settingsSectionOf("/settings"), null);
  assert.equal(settingsSectionOf("/settings/unknown"), null);
});
