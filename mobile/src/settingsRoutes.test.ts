import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SETTINGS_SECTIONS } from "../../frontend/shared/settingsSections.ts";
import { SETTINGS_SECTION_SCREENS } from "./settingsRoutes.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("every Settings section opens its own registered screen", () => {
  const app = read("../App.tsx");
  const screens = SETTINGS_SECTIONS.map((section) => SETTINGS_SECTION_SCREENS[section.key]);
  assert.equal(new Set(screens).size, 5);
  for (const screen of screens) assert.match(app, new RegExp(`\\b${screen}: \\[`));
});

test("Reimbursements and the Gmail card are no longer under Settings rows that don't hold them", () => {
  assert.doesNotMatch(read("./settingsSections.tsx"), /navigate\("Reimbursements"\)/);
  assert.doesNotMatch(read("./chat/ConnectionScreen.tsx"), /MailCard/);
});

test("Connections has one Gmail screen (mailbox and email reader together) and one SimplyGo screen", () => {
  const app = read("../App.tsx");
  assert.match(app, /\bGmail: \[GmailScreen, /);
  assert.match(app, /\bSimplyGo: \[SimplyGoScreen, /);
  assert.doesNotMatch(app, /\bEmail: \[/);
  assert.match(read("./email.tsx"), /"\/mail"/);
});
