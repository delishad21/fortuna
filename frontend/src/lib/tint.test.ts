import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contrastRatio, deepen, INK_DARK, inkOn, needsDeepInk, onFill, tint, tintHex } from "./tint";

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

describe("solid account cards", () => {
  // Johan's account colours (Dec 2026) and the app's palette.
  const colors = ["#ef4444", "#ec4899", "#3b82f6", "#f97316", "#0B3D91", "#056dae", "#e30613", "#d946ef", "#6366f1", "#5750F1", "#16a34a", "#14B8A6", "#eab308", "#FFC107", "#22D3EE", "#1d4ed8", "#dc2626", "#0f172a", "#ffffff", "#000000"];

  it("picks text that meets WCAG AA on every account colour", () => {
    for (const color of colors) assert.ok(contrastRatio(onFill(color).ink, color) >= 4.5, color);
  });

  it("uses white on dark fills and near-black on bright ones", () => {
    assert.equal(onFill("#0B3D91").ink, "#FFFFFF"); // SimplyGo navy
    assert.equal(onFill("#f97316").ink, INK_DARK); // Maribank orange
    assert.equal(onFill("#6366f1").ink, "#000000"); // mid-tone: neither passes, black does
    assert.equal(onFill("#f97316").track, tintHex(INK_DARK, 0.25));
  });
});
