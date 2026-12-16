/**
 * Colour for categories and accounts. Colour is a solid fill (deepFill, with
 * white on it) or a small dot beside plain text, never a translucent wash
 * behind a label. The 16% tint and inkOn remain for the few icon tiles and
 * press states that still use them; the Transactions page's Calendar rows also
 * wash the whole row in a 5–8% tint of the category (calendarDays). Shared by
 * web and mobile.
 */

/** The grey for an entry with no category: its dot and its icon tile. */
export const UNCATEGORIZED_COLOR = "#9ca3af";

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

/** WCAG contrast ratio between two hex colours (1–21); 1 when either isn't hex. */
export const contrastRatio = (a: string, b: string) => {
  const la = luminance(a);
  const lb = luminance(b);
  if (la == null || lb == null) return 1;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

const toHsl = ([r, g, b]: [number, number, number]) => {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255];
  const max = Math.max(rr, gg, bb);
  const min = Math.min(rr, gg, bb);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l] as const;
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rr ? (gg - bb) / d + (gg < bb ? 6 : 0) : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
  return [h / 6, s, l] as const;
};

const fromHsl = (h: number, s: number, l: number) => {
  const hue = (t: number) => {
    const p = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const q = 2 * l - p;
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return q + (p - q) * 6 * u;
    if (u < 1 / 2) return p;
    if (u < 2 / 3) return q + (p - q) * (2 / 3 - u) * 6;
    return q;
  };
  const rgb = s === 0 ? [l, l, l] : [hue(h + 1 / 3), hue(h), hue(h - 1 / 3)];
  return `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
};

/** White text on a solid fill, and the softer white for secondary text (the month label). */
export const FILL_INK = "#FFFFFF";
export const FILL_INK_SOFT = "rgba(255, 255, 255, 0.9)";

/** WCAG AA for normal-size text. */
const AA = 4.5;

/**
 * The fill for a surface in an account's colour with white text on it (the
 * dashboard's account cards, the payment-card tiles): the same hue and
 * saturation, its lightness lowered just enough that white reaches 4.5:1.
 * A colour that already passes is returned as given. Only filled surfaces use
 * this; stripes, dots, charts and the picker keep the colour itself.
 */
export const deepFill = (color: string) => {
  const rgb = parseHex(color);
  if (!rgb) return color;
  const passes = (hex: string) => contrastRatio(hex, FILL_INK) >= AA;
  const given = `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  if (passes(given)) return color;
  const [h, s, l] = toHsl(rgb);
  // The lightest lightness that still passes: contrast with white only rises as lightness falls.
  let lo = 0;
  let hi = l;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (passes(fromHsl(h, s, mid))) lo = mid;
    else hi = mid;
  }
  // Rounding to hex can land a hair under; step down until it passes.
  let fill = fromHsl(h, s, lo);
  for (let step = 1; !passes(fill) && step < 20; step++) fill = fromHsl(h, s, Math.max(0, lo - step / 512));
  return fill;
};

/** Fill and text colours for a solid surface in an account's colour: always white text. */
export const solidFill = (color: string) => ({ fill: deepFill(color), ink: FILL_INK, soft: FILL_INK_SOFT });

/**
 * The colour as text on `background`: the same hue and saturation, its
 * lightness moved away from the background's just enough to reach `ratio`
 * (deepened on a light background, lightened on a dark one). A colour that
 * already passes is returned as given.
 */
export const readableInk = (color: string, background: string, ratio = AA) => {
  const rgb = parseHex(color);
  if (!rgb) return color;
  const passes = (hex: string) => contrastRatio(hex, background) >= ratio;
  const given = `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  if (passes(given)) return given;
  const lighten = (luminance(background) ?? 1) < 0.18;
  const [h, s, l] = toHsl(rgb);
  // Search between the colour and the far end (white or black) for the nearest lightness that passes.
  let near = l;
  let far = lighten ? 1 : 0;
  for (let i = 0; i < 24; i++) {
    const mid = (near + far) / 2;
    if (passes(fromHsl(h, s, mid))) far = mid;
    else near = mid;
  }
  let ink = fromHsl(h, s, far);
  for (let step = 1; !passes(ink) && step < 20; step++) ink = fromHsl(h, s, Math.min(1, Math.max(0, far + (lighten ? step : -step) / 512)));
  return ink;
};
