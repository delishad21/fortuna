import { test } from "node:test";
import assert from "node:assert/strict";
import { LabelDrafts, labelFailureMessage, reviewAfterLabels, type LabelFailure } from "./labelDrafts.ts";

/** A server that records its calls in order, saving each label a moment later; `failing` ids are refused. */
function setup(failing: string[] = []) {
  const refused = new Set(failing);
  const calls: string[] = [];
  const shown: LabelFailure[][] = [];
  const saved = new Map<string, string>();
  let refreshes = 0;
  const drafts = new LabelDrafts(() => ({
    save: async (id, text) => {
      calls.push(`label ${id}=${text}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (refused.has(id)) throw new Error("Network request failed");
      calls.push(`saved ${id}`);
    },
    onSaved: (id, text) => saved.set(id, text),
    refresh: () => refreshes++,
    onError: (failures) => shown.push(failures),
  }));
  const review = (ids: string[]) => reviewAfterLabels(drafts, ids, async (reviewed) => void calls.push(`reviewed ${reviewed.join(",")}`));
  return { drafts, calls, shown, saved, refused, review, refreshes: () => refreshes };
}

test("Mark reviewed saves the typed label, waits for it, then sets the status", async () => {
  const { drafts, calls, saved, review } = setup();
  drafts.set("a", "MRT/Bus (Johan) ", "MRT/Bus");
  assert.equal(await review(["a"]), true);
  assert.deepEqual(calls, ["label a=MRT/Bus (Johan)", "saved a", "reviewed a"]);
  assert.equal(saved.get("a"), "MRT/Bus (Johan)");
  assert.equal(drafts.get("a"), undefined);
});

test("a label that isn't saved stops Mark reviewed, is shown once and stays typed; the next try works", async () => {
  const { drafts, calls, shown, refused, review } = setup(["a"]);
  drafts.set("a", "Lunch", null);
  assert.equal(await review(["a"]), false);
  assert.deepEqual(calls, ["label a=Lunch"]);
  assert.equal(shown.length, 1);
  assert.equal(labelFailureMessage(shown[0]), "The label “Lunch” wasn't saved: Network request failed");
  assert.equal(drafts.get("a"), "Lunch");
  refused.clear();
  assert.equal(await review(["a"]), true);
  assert.deepEqual(calls.slice(1), ["label a=Lunch", "saved a", "reviewed a"]);
});

test("a bulk Mark reviewed saves every covered label first, and only those", async () => {
  const { drafts, calls, review } = setup();
  drafts.set("a", "One", null);
  drafts.set("b", "Two", null);
  drafts.set("z", "Not covered", null);
  assert.equal(await review(["a", "b", "c"]), true);
  assert.deepEqual(calls.slice(0, -1).sort(), ["label a=One", "label b=Two", "saved a", "saved b"]);
  assert.equal(calls.at(-1), "reviewed a,b,c");
  assert.equal(drafts.get("z"), "Not covered");
});

test("a bulk Mark reviewed marks none when one label fails, with one message for all that failed", async () => {
  const { drafts, calls, shown, review } = setup(["b", "c"]);
  for (const id of ["a", "b", "c"]) drafts.set(id, `Label ${id}`, null);
  assert.equal(await review(["a", "b", "c"]), false);
  assert.ok(!calls.some((call) => call.startsWith("reviewed")));
  assert.equal(shown.length, 1);
  assert.equal(labelFailureMessage(shown[0]), "2 labels weren't saved: Network request failed");
  assert.deepEqual(["a", "b", "c"].map((id) => drafts.get(id)), [undefined, "Label b", "Label c"]);
});

test("Done and the blur after it, then Mark reviewed, save the label once", async () => {
  const { drafts, calls, review, refreshes } = setup();
  drafts.set("a", "Kopi", null);
  void drafts.commit("a");
  void drafts.commit("a");
  await review(["a"]);
  assert.deepEqual(calls, ["label a=Kopi", "saved a", "reviewed a"]);
  assert.equal(refreshes(), 1);
  await drafts.commit("a");
  assert.equal(calls.length, 3);
});

test("a failed edit of another kind blocks only the Mark reviewed that waited for it", async () => {
  const { drafts, calls, review } = setup();
  void drafts.queue("a", async () => false);
  drafts.set("a", "Taxi", null);
  assert.equal(await review(["a"]), false);
  assert.equal(await review(["a"]), true);
  assert.deepEqual(calls, ["label a=Taxi", "saved a", "reviewed a"]);
});

test("an edit made after the label waits for it", async () => {
  const { drafts, calls } = setup();
  drafts.set("a", "Taxi", null);
  void drafts.commit("a");
  await drafts.queue("a", async () => Boolean(calls.push("category a")));
  assert.deepEqual(calls, ["label a=Taxi", "saved a", "category a"]);
});

test("what is typed while a label saves is saved too, even back to the first label", async () => {
  const { drafts, calls, review } = setup();
  drafts.set("a", "Grab", "Taxi");
  void drafts.commit("a");
  await new Promise((resolve) => setTimeout(resolve, 1));
  drafts.set("a", "Taxi", "Taxi");
  await review(["a"]);
  assert.deepEqual(calls, ["label a=Grab", "saved a", "label a=Taxi", "saved a", "reviewed a"]);
});

test("a label that didn't change isn't sent, and a cleared one is", async () => {
  const { drafts, calls, review } = setup();
  drafts.set("a", "Taxi ", "Taxi");
  drafts.set("b", " ", "Grab");
  await review(["a", "b"]);
  assert.deepEqual(calls, ["label b=", "saved b", "reviewed a,b"]);
});

test("a save that reports its own failure (false) stops the flush without another message", async () => {
  const errors: unknown[] = [];
  const drafts = new LabelDrafts(() => ({ save: async () => false, onError: (failures) => errors.push(failures) }));
  drafts.set("a", "Taxi", null);
  assert.equal(await drafts.flush(), false);
  assert.deepEqual(errors, []);
  assert.equal(drafts.get("a"), "Taxi");
});

test("the typed label shows before it is saved, and is forgotten when discarded", async () => {
  const { drafts, calls } = setup();
  assert.equal(drafts.label("a", "Taxi"), "Taxi");
  drafts.set("a", " Grab ", "Taxi");
  assert.equal(drafts.label("a", "Taxi"), "Grab");
  drafts.discard();
  assert.equal(await drafts.flush(), true);
  assert.deepEqual(calls, []);
});
