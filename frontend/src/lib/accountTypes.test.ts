import { test } from "node:test";
import assert from "node:assert/strict";
import { cardTile } from "./accountTypes";

test("cardTile: the nickname as its kind, the network in capitals, the last 4", () => {
  assert.deepEqual(cardTile({ last4: "1234", network: "visa", nickname: "Apple Pay" }), { kind: "Apple Pay", network: "VISA", last4: "1234" });
});

test("cardTile: Card without a nickname, no network for none or Other, dashes for missing digits", () => {
  assert.deepEqual(cardTile({ last4: "12", network: null, nickname: "  " }), { kind: "Card", network: "", last4: "12––" });
  assert.equal(cardTile({ last4: "", network: "other", nickname: null }).network, "");
});
