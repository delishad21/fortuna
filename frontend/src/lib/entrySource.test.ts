import { test } from "node:test";
import assert from "node:assert/strict";
import { needsYouReasons, reviewGroup, reviewReasonCount, reviewReasonsText } from "./entrySource";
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
    "Found in an email (card ending 7710 in the alert)",
  );
  assert.equal(autoCreatedFromDisplay("assistant entry"), "Found in an entry from your assistant");
  assert.equal(autoCreatedFromDisplay("card:7710"), "Created automatically from card ending 7710");
});

test("an entry needs you when any reason asks for a decision; the routine ones are a quick check", () => {
  assert.equal(reviewGroup(["no_rule_matched", "question"]), "needs_you");
  assert.equal(reviewGroup(["unknown_account"]), "needs_you");
  assert.equal(reviewGroup(["low_confidence", "assistant_category"]), "quick_check");
  assert.equal(reviewGroup(["rule_undone"]), "quick_check");
  assert.equal(reviewGroup([]), "quick_check");
  assert.deepEqual(needsYouReasons(["low_confidence", "sgd_amount", "question", "question"]), ["question", "sgd_amount"]);
  assert.equal(reviewReasonCount("question", 7), "7 questions");
  assert.equal(reviewReasonCount("possible_duplicate", 1), "1 duplicate");
});
