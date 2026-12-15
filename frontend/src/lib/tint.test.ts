import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deepen, inkOn, needsDeepInk, tint, tintHex } from "./tint";

describe("colour tiles", () => {
  it("deepens only light colours, and only in light mode", () => {
    assert.equal(needsDeepInk("#FFC107"), true); // yellow
    assert.equal(needsDeepInk("#22D3EE"), true); // cyan
    assert.equal(needsDeepInk("#1d4ed8"), false); // UOB blue
    assert.equal(needsDeepInk("#dc2626"), false); // DBS red
    assert.equal(inkOn("#FFC107", true), "#FFC107");
    assert.equal(inkOn("#FFC107", false), deepen("#FFC107"));
    assert.equal(inkOn("#1d4ed8", false), "#1d4ed8");
  });

  it("tints with color-mix on the web and #rrggbbaa on the phone", () => {
    assert.equal(tint("#5750F1"), "color-mix(in srgb, #5750F1 16%, transparent)");
    assert.equal(tintHex("#5750F1"), "#5750f129");
    assert.equal(tintHex("#abc", 0.5), "#aabbcc80");
    assert.equal(tintHex("not a colour"), "not a colour");
  });
});
