import { test } from "node:test";
import assert from "node:assert/strict";
import { PendingEdits } from "./pendingEdits";

function deferred() {
  let resolve!: (ok: boolean) => void;
  const promise = new Promise<boolean>((done) => (resolve = done));
  return { promise, resolve };
}

test("an action waits for the entry's edits and goes on once they are saved", async () => {
  const edits = new PendingEdits();
  const save = deferred();
  void edits.queue("a", () => save.promise);
  let done = false;
  const settled = edits.settle(["a", "b"]).then((ok) => ((done = true), ok));
  await Promise.resolve();
  assert.equal(done, false);
  save.resolve(true);
  assert.equal(await settled, true);
});

test("a failed save stops the click it happened in, and a later click works without another edit", async () => {
  const edits = new PendingEdits();
  // Pressing the button leaves the cell, which saves it; the click then waits.
  edits.newPress();
  const save = deferred();
  void edits.queue("a", () => save.promise);
  const first = edits.settle(["a"]);
  save.resolve(false);
  assert.equal(await first, false);
  edits.newPress();
  assert.equal(await edits.settle(["a"]), true);
});

test("a save that failed before the click arrived still stops that click", async () => {
  const edits = new PendingEdits();
  edits.newPress();
  await edits.queue("a", async () => false);
  assert.equal(await edits.settle(["a"]), false);
  assert.equal(await edits.settle(["b"]), true, "other entries aren't held back");
  edits.newPress();
  assert.equal(await edits.settle(["a"]), true);
});

test("saves run in order, a failure doesn't stop the next, and a thrown error counts as one", async () => {
  const edits = new PendingEdits();
  const order: string[] = [];
  const save = (name: string, result: () => boolean) => async () => {
    order.push(name);
    return result();
  };
  void edits.queue("a", save("one", () => { throw new Error("offline"); }));
  void edits.queue("a", save("two", () => true));
  assert.equal(await edits.settle(["a"]), false);
  assert.deepEqual(order, ["one", "two"]);
});
