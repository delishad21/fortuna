import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { bodyText } from "./text";
import { senderAddress } from "../sources/sources";

// Test fixtures: twee's synthetic bank alerts (hermes/tests/fixtures/bank-alerts in the twee repo), real
// layouts with made-up merchants, amounts, references and card numbers. A file is its headers, then
// '----- text/plain -----' / '----- text/html (as sent) -----' sections.

export const FIXTURES = join(__dirname, "fixtures");

export type FixtureMail = {
  gmailId: string;
  messageId: string | null;
  sender: string;
  subject: string;
  receivedAt: Date;
  plain: string | null;
  html: string | null;
  text: string;
};

export function loadFixture(rel: string): FixtureMail {
  const raw = readFileSync(join(FIXTURES, rel), "utf8");
  const split = raw.indexOf("\n\n");
  const headers = new Map<string, string>();
  for (const line of raw.slice(0, split).split("\n")) {
    const at = line.indexOf(":");
    if (at > 0) headers.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  const rest = raw.slice(split + 2);
  let plain: string | null = null;
  let html: string | null = null;
  for (const match of rest.matchAll(/^----- (text\/plain|text\/html)([^\n]*?) -----\n([\s\S]*?)(?=^----- |(?![\s\S]))/gm)) {
    if (match[2].includes("rendered")) continue;
    if (match[1] === "text/plain") plain = match[3];
    else html = match[3];
  }
  return {
    gmailId: headers.get("x-gmail-id") ?? rel,
    messageId: headers.get("message-id")?.replace(/[<>]/g, "") ?? null,
    sender: senderAddress(headers.get("from") ?? ""),
    subject: headers.get("subject") ?? "",
    receivedAt: new Date(headers.get("x-gmail-received") ?? headers.get("date") ?? Date.now()),
    plain,
    html,
    text: bodyText({ plain, html }),
  };
}

export function allFixtures(dir = FIXTURES): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return allFixtures(path);
    return name.endsWith(".txt") ? [relative(FIXTURES, path)] : [];
  });
}
