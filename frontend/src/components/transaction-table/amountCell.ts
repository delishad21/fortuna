const twoDecimals = new Intl.NumberFormat("en-SG", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * The text of an In/Out cell that isn't being edited: two decimals and thousands
 * separators, as the Transactions page shows amounts ("8.90", "1,234.50"). Empty
 * stays empty (the placeholder shows), and text that isn't a number shows as typed.
 */
export function formatAmountCell(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  const value = Number(trimmed.replace(/,/g, ""));
  return Number.isFinite(value) ? twoDecimals.format(value) : text;
}

/** The amount typed in a cell: commas are ignored, empty is no amount, anything else unreadable is 0. */
export function parseAmountCell(text: string): number | undefined {
  const trimmed = text.trim().replace(/,/g, "");
  return trimmed ? parseFloat(trimmed) || 0 : undefined;
}
