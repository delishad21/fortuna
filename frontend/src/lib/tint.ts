import type { CSSProperties } from "react";
import { deepFill, FILL_INK, needsDeepInk } from "../../shared/tint";

export * from "../../shared/tint";

/**
 * Class and style for a colour tile (see .tint-tile in globals.css): the
 * colour at 16% behind, the icon or text in the colour, deeper in light mode
 * for light colours.
 */
export const tintTile = (color: string) => ({
  className: needsDeepInk(color) ? "tint-tile tint-ink-deep" : "tint-tile",
  style: { "--tint": color } as CSSProperties,
});

/**
 * Style for a solid tile in a category's colour (CategoryIcon): the colour
 * deepened until white passes 4.5:1, with a white icon. No wash, gradient or border.
 */
export const solidTile = (color: string): CSSProperties => ({ backgroundColor: deepFill(color), color: FILL_INK });

/** Text in the colour (no tile), deeper in light mode for light colours. */
export const tintInk = (color: string) => ({
  className: needsDeepInk(color) ? "tint-ink tint-ink-deep" : "tint-ink",
  style: { "--tint": color } as CSSProperties,
});
