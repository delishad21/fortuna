import type { CSSProperties } from "react";
import { deepFill, FILL_INK } from "../../shared/tint";

export * from "../../shared/tint";

/**
 * Style for a solid tile in a category's colour (CategoryIcon): the colour
 * deepened until white passes 4.5:1, with a white icon. No wash, gradient or border.
 * Labels don't use a tile: they are a dot + plain text (DotLabel).
 */
export const solidTile = (color: string): CSSProperties => ({ backgroundColor: deepFill(color), color: FILL_INK });
