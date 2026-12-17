export const DEFAULT_COLUMN_WIDTHS = {
  checkbox: 50,
  expand: 40,
  date: 140,
  label: 200,
  description: 350,
  category: 180,
  amountIn: 120,
  amountOut: 120,
} as const;

/**
 * To review's columns ("review" layout): the description takes what these
 * leave.
 */
export const REVIEW_COLUMN_WIDTHS = {
  checkbox: 44,
  expand: 32,
  date: 96,
  label: 150,
  description: 0,
  category: 184,
  amountIn: 100,
  amountOut: 100,
} as const;

export const NEXT_COLUMN: Record<string, string | null> = {
  checkbox: "expand",
  expand: "date",
  date: "label",
  label: "description",
  description: "category",
  category: "amountIn",
  amountIn: "amountOut",
  amountOut: null,
};

export const MIN_COLUMN_WIDTH = 60;

export const MIN_COLUMN_WIDTHS: Record<keyof typeof DEFAULT_COLUMN_WIDTHS, number> = {
  checkbox: 40,
  expand: 32,
  date: 120,
  label: 160,
  description: 240,
  category: 140,
  amountIn: 110,
  amountOut: 110,
};

export type ColumnWidths = { [K in keyof typeof DEFAULT_COLUMN_WIDTHS]: number };

/** The columns that give up width first when the table is narrower than their total, most flexible first. */
const SHRINK_ORDER: Array<keyof ColumnWidths> = ["description", "label", "category", "date"];

/**
 * Widths that fit in `available` pixels: the description, then the label,
 * category and date give up width down to their minimums, so the amount
 * columns stay in view. Widths that already fit come back unchanged.
 */
export function fitColumnWidths(widths: ColumnWidths, available: number): ColumnWidths {
  const total = Object.values(widths).reduce((sum, width) => sum + width, 0);
  let excess = total - Math.floor(available);
  if (!(available > 0) || excess <= 0) return widths;
  const fitted: Record<keyof ColumnWidths, number> = { ...widths };
  for (const key of SHRINK_ORDER) {
    const give = Math.min(excess, Math.max(0, fitted[key] - MIN_COLUMN_WIDTHS[key]));
    fitted[key] -= give;
    excess -= give;
    if (excess <= 0) break;
  }
  return fitted as ColumnWidths;
}
