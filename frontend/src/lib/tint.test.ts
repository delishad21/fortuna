import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contrastRatio, deepen, deepFill, inkOn, needsDeepInk, solidFill, solidTile, tint, tintHex } from "./tint";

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
  // Johan's account colours (Dec 2026), the colour picker's presets and the app's palette.
  const presets = ["#ef4444", "#ec4899", "#3b82f6", "#f97316", "#0B3D91", "#056dae", "#e30613", "#d946ef", "#6366f1", "#5750F1", "#16a34a", "#14B8A6", "#eab308", "#FFC107", "#22D3EE", "#1d4ed8", "#dc2626", "#0f172a"];
  const extremes = ["#ffffff", "#000000", "#ffff00", "#00ff00", "#808080", "#fff", "#7f7f7f"];
  const hsl = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: l > 0.5 ? d / (2 - max - min) : d / (max + min), l };
  };

  it("deepens every colour until white text meets WCAG AA", () => {
    for (const color of [...presets, ...extremes]) {
      const { fill, ink } = solidFill(color);
      assert.equal(ink, "#FFFFFF");
      assert.ok(contrastRatio(fill, "#FFFFFF") >= 4.5, `${color} → ${fill}`);
    }
  });

  it("keeps the hue and lowers lightness only as far as needed", () => {
    for (const color of [...presets, ...extremes]) {
      const fill = deepFill(color);
      if (fill === color) continue;
      const before = hsl(deepen(color, 1));
      const after = hsl(fill);
      assert.ok(after.l < before.l, color);
      if (before.s > 0.2) assert.ok(Math.abs(after.h - before.h) < 4, `${color} hue ${before.h} → ${after.h}`);
      // A shade lighter fails: the fill is as light as it can be.
      assert.ok(contrastRatio(lighten(fill), "#FFFFFF") < 4.5 || lighten(fill) === fill, `${color} → ${fill}`);
    }
  });

  it("leaves colours that already pass unchanged", () => {
    for (const color of ["#0B3D91", "#1d4ed8", "#dc2626", "#0f172a", "#000000", "#5750F1"]) assert.equal(deepFill(color), color);
  });

  it("deepens the bright cards Johan has", () => {
    for (const color of ["#f97316", "#ec4899", "#3b82f6", "#d946ef"]) assert.notEqual(deepFill(color), color);
    assert.equal(deepFill("#ffffff"), "#767676"); // white becomes the AA grey
    assert.equal(deepFill("not a colour"), "not a colour");
  });

  it("gives category icons a solid deepened tile with a white icon", () => {
    assert.deepEqual(solidTile("#1d4ed8"), { backgroundColor: "#1d4ed8", color: "#FFFFFF" }); // already passes
    const grey = solidTile("#9ca3af"); // uncategorised
    assert.ok(contrastRatio(String(grey.backgroundColor), "#FFFFFF") >= 4.5);
    assert.equal(grey.color, "#FFFFFF");
  });
});

/** The same hex nudged ~1% lighter in HSL, for the "just enough" check. */
function lighten(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const up = (v: number) => Math.min(255, v + Math.max(1, Math.round(v * 0.02)));
  return `#${[r, g, b].map((v) => up(v).toString(16).padStart(2, "0")).join("")}`;
}
