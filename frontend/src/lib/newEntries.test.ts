import { test } from "node:test";
import assert from "node:assert/strict";
import { emailCheck, newEntriesNotice, simplygoCheck } from "../../shared/newEntries";

test("pull-to-refresh says what came in, and nothing when nothing did", () => {
  const ok = (added: number) => ({ status: "ok" as const, added });
  assert.deepEqual(newEntriesNotice({ email: ok(2), simplygo: ok(1) }), { text: "2 new from email · 1 from SimplyGo", tone: "green" });
  assert.deepEqual(newEntriesNotice({ email: ok(0), simplygo: ok(3) }), { text: "3 new from SimplyGo", tone: "green" });
  assert.deepEqual(newEntriesNotice({ email: ok(1), simplygo: { status: "skipped" } }), { text: "1 new from email", tone: "green" });
  assert.equal(newEntriesNotice({ email: ok(0), simplygo: ok(0) }), null);
  // Skips and slow checks aren't errors.
  assert.equal(newEntriesNotice({ email: { status: "skipped" }, simplygo: { status: "slow" } }), null);
});

test("a failed check is one short line that opens the add-on's page", () => {
  const failed = { status: "failed" as const, error: "SimplyGo answered 503." };
  assert.deepEqual(newEntriesNotice({ email: { status: "ok", added: 2 }, simplygo: failed }), {
    text: "2 new from email · Couldn't check SimplyGo",
    tone: "red",
    page: "simplygo",
  });
  assert.deepEqual(newEntriesNotice({ email: failed, simplygo: failed }), { text: "Couldn't check email or SimplyGo", tone: "red", page: "email" });
});

test("data-service's answers: paused, not connected, stopped and busy are skips", () => {
  assert.deepEqual(emailCheck({ status: "ok", counts: { read: 4, written: 2 } }), { status: "ok", added: 2 });
  for (const status of ["paused", "not_connected", "busy"]) assert.deepEqual(emailCheck({ status }), { status: "skipped" });
  assert.deepEqual(emailCheck({ status: "error", error: "Gmail rejected the saved app password." }), {
    status: "failed",
    error: "Gmail rejected the saved app password.",
  });
  assert.deepEqual(simplygoCheck({ status: "ok", counts: { written: 1, topUps: 1 } }), { status: "ok", added: 2 });
  assert.deepEqual(simplygoCheck({ status: "skipped" }), { status: "skipped" });
  assert.deepEqual(simplygoCheck({ status: "busy" }), { status: "skipped" });
  assert.equal(simplygoCheck({ status: "otp" }).status, "failed");
  assert.equal(simplygoCheck({ status: "error", error: "SimplyGo answered 503." }).status, "failed");
});
