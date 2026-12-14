import { test } from "node:test";
import assert from "node:assert/strict";
import { extractMessage, parseReading, validExtractRequest, MAX_AI_TEXT } from "./extract-ai";
import { bodyVerdict, envelopeVerdict } from "./filter";

const tx = { bank: "NewBank", kind: "Card Purchase", date: "2026-12-09", time: "13:45", amount: 12.3, currency: "S$", direction: "out", merchant: "SAMPLE CAFE", last4: "1111" };

test("the AI's answer is checked: facts, a valid template or why it was dropped", () => {
  const reading = parseReading(`Sure! ${JSON.stringify({ isTransaction: true, reason: "card alert", transaction: tx, template: { bank: "NewBank", kind: "card_purchase", pattern: "(?<money>SGD [\\d.]+) on (?<date>\\S+)", direction: "out" } })}`)!;
  assert.equal(reading.transaction?.kind, "card_purchase");
  assert.equal(reading.transaction?.currency, "SGD");
  assert.equal(reading.template?.kind, "card_purchase");
  assert.equal(reading.templateError, null);

  const noMoney = parseReading(JSON.stringify({ isTransaction: true, reason: "x", transaction: tx, template: { bank: "B", kind: "x_y", pattern: "(?<merchant>.+)" } }))!;
  assert.equal(noMoney.template, null);
  assert.match(noMoney.templateError!, /money or amount/);
  const badRegex = parseReading(JSON.stringify({ isTransaction: true, reason: "x", transaction: tx, template: { bank: "B", kind: "x_y", pattern: "(?<money>[" } }))!;
  assert.equal(badRegex.template, null);

  assert.deepEqual(parseReading(JSON.stringify({ isTransaction: false, reason: "A newsletter" })), {
    isTransaction: false,
    reason: "A newsletter",
    transaction: null,
    template: null,
    templateError: null,
  });
  assert.equal(parseReading("not json"), null);
  assert.equal(parseReading(JSON.stringify({ isTransaction: true, transaction: { ...tx, amount: -1 } })), null);
  assert.equal(parseReading(JSON.stringify({ isTransaction: true, transaction: { ...tx, date: "9 Dec" } })), null);
});

test("the email goes to the AI as bounded JSON data", () => {
  const message = JSON.parse(extractMessage({ sender: "a@b.c", subject: "Alert", receivedAt: "2026-12-09 13:45", text: "x".repeat(MAX_AI_TEXT + 500), knownKinds: [] }));
  assert.equal(message.text.length, MAX_AI_TEXT);
  assert.equal(validExtractRequest({ sender: "a@b.c", subject: "s", receivedAt: "t", text: "x", knownKinds: [], extra: 1 }), null);
});

test("the filter: known senders pass, transaction-like mail passes, marketing doesn't", () => {
  assert.deepEqual(envelopeVerdict({ sender: "unialerts@uobgroup.com", subject: "<ADV> Sale", promotional: true }, true), { pass: true, why: "known_sender" });
  assert.equal(envelopeVerdict({ sender: "x@shop.example", subject: "Hi", promotional: true }, false)?.pass, false);
  assert.equal(envelopeVerdict({ sender: "newsletter@shop.example", subject: "Hi", promotional: false }, false)?.pass, false);
  assert.equal(envelopeVerdict({ sender: "alerts@newbank.example", subject: "Advice of payment", promotional: false }, false), null);
  assert.equal(bodyVerdict({ subject: "Card alert", text: "You spent SGD 12.30 at SAMPLE CAFE with card ending 1111." }).pass, true);
  assert.equal(bodyVerdict({ subject: "Hello", text: "Happy birthday to you, from all of us!" }).pass, false);
  assert.equal(bodyVerdict({ subject: "Deals", text: "Get SGD 20.00 cashback when you spend. Unsubscribe here." }).pass, false);
});
