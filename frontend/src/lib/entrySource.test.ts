import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewReasonsText } from "./entrySource";
import { autoCreatedFromDisplay } from "./accountTypes";

test("the Why line puts what needs a decision first and says the AI's pick once", () => {
  assert.equal(reviewReasonsText(["no_rule_matched", "assistant_category", "question"]), "Has a question · AI chose the category");
  assert.equal(reviewReasonsText(["no_rule_matched"]), "No rule for it");
  assert.equal(reviewReasonsText([]), "");
  assert.equal(reviewReasonsText(null), "");
});

test("an account the assistant created is described without the entry's id", () => {
  assert.equal(
    autoCreatedFromDisplay("assistant entry email:18f2a9c0d1 (card ending 7710 in the alert)"),
    "Created automatically from a logged entry (card ending 7710 in the alert)",
  );
  assert.equal(autoCreatedFromDisplay("assistant entry"), "Created automatically from a logged entry");
  assert.equal(autoCreatedFromDisplay("card:7710"), "Created automatically from card ending 7710");
});
