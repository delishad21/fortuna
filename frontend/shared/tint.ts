/**
 * Colour tiles for categories and accounts: the colour at 16% behind an icon
 * or text in the full colour. Light colours (yellow, cyan, light green) are
 * hard to read on their own pale tile in light mode, so they get a deeper
 * text tone there. Shared by web and mobile.
 */

export const TINT_AMOUNT = 0.16;

const parseHex = (color: string) => {
  const hex = color.trim().replace(/^#/, "");
  const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
};

/** Relative luminance (WCAG), 0 for black to 1 for white; null when the colour isn't hex. */
export const luminance = (color: string) => {
  const rgb = parseHex(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Colours too light to read as text on their own tile on a white card. */
export const needsDeepInk = (color: string) => (luminance(color) ?? 0) > 0.4;

/** The colour mixed toward black (amount 0–1 of the colour kept), as hex. */
export const deepen = (color: string, keep = 0.62) => {
  const rgb = parseHex(color);
  if (!rgb) return color;
  return `#${rgb.map((v) => Math.round(v * keep).toString(16).padStart(2, "0")).join("")}`;
};

/** The colour at `amount` opacity, as #rrggbbaa (for React Native, which has no color-mix). */
export const tintHex = (color: string, amount = TINT_AMOUNT) => {
  const rgb = parseHex(color);
  if (!rgb) return color;
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}${Math.round(amount * 255)
    .toString(16)
    .padStart(2, "0")}`;
};

/** CSS color-mix tint, for the web. */
export const tint = (color: string, amount = TINT_AMOUNT) =>
  `color-mix(in srgb, ${color} ${Math.round(amount * 100)}%, transparent)`;

/** Text or icon colour on a tile of this colour. */
export const inkOn = (color: string, isDark: boolean) => (!isDark && needsDeepInk(color) ? deepen(color) : color);
