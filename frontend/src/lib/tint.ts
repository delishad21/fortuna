import type { CSSProperties } from "react";
import { needsDeepInk } from "../../shared/tint";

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

/** Text in the colour (no tile), deeper in light mode for light colours. */
export const tintInk = (color: string) => ({
  className: needsDeepInk(color) ? "tint-ink tint-ink-deep" : "tint-ink",
  style: { "--tint": color } as CSSProperties,
});
