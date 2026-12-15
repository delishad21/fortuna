import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { entryTypeLabel, waitingForReview, withCount } from "../../shared/glossary";

test("names an entry's type in plain words", () => {
  assert.equal(entryTypeLabel("internal"), "Internal");
  assert.equal(entryTypeLabel("reimbursed"), "Reimbursed");
  assert.equal(entryTypeLabel(null), "Normal");
  assert.equal(waitingForReview("$12.40"), "+$12.40 waiting for review");
  assert.equal(withCount("Staged", 2), "Staged (2)");
  assert.equal(withCount("Staged", 0), "Staged");
  assert.equal(withCount("Staged", undefined), "Staged");
});

// Words the glossary replaced. Neither app may show them again.
const RETIRED: Array<[RegExp, string]> = [
  [/["'>]Share CSV/, "Export CSV"],
  [/Mark the rest reviewed|"the rest"\} reviewed/, "Mark all reviewed"],
  [/Fixed Rules|Import Rules|Manage Rules/, "Rules"],
  [/["'>]Accommodations["'<]/, "Accommodation"],
  [/["'>]Logged entries/, "Entries"],
  [/(>|["'])\s*([A-Z][a-z]+ )*Linkage\b|^\s*([A-Z][a-z]+ )*Linkage( [A-Za-z]+)*\s*$/, "Type for an entry, link for a funding's bank entry"],
  [/toLocaleDateString\(\s*"en-US"/, "formatDay (d MMM yyyy)"],
];

const root = join(__dirname, "..", "..", "..");
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

test("neither app uses a word the glossary replaced", () => {
  const found: string[] = [];
  for (const file of [...sources(join(root, "frontend", "src")), ...sources(join(root, "frontend", "shared")), ...sources(join(root, "mobile", "src"))]) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        for (const [pattern, instead] of RETIRED) {
          if (pattern.test(line)) found.push(`${file.slice(root.length + 1)}:${index + 1} (use "${instead}")`);
        }
      });
  }
  assert.deepEqual(found, []);
});
