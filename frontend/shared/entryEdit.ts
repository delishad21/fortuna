/**
 * Editing a saved entry cell by cell (Reimbursements and To review, web and
 * phone). The checks are the import review's: a date, a description and one
 * positive money-in or money-out amount.
 */

export type EntryField = "date" | "description" | "label" | "categoryId" | "amountIn" | "amountOut" | "accountIdentifier";

export interface EntryAmounts {
  amountIn?: number | null;
  amountOut?: number | null;
}

export interface EntryEdit {
  /** What changes on the entry as shown. */
  local: Record<string, unknown>;
  /** What data-service's PUT /api/transactions/:id gets. */
  body: Record<string, unknown>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The edit a changed cell makes, or the message to show when it isn't allowed. */
export function entryEdit(current: EntryAmounts, field: EntryField, value: unknown): EntryEdit | { error: string } {
  switch (field) {
    case "date": {
      const day = String(value ?? "").slice(0, 10);
      if (!DAY.test(day) || Number.isNaN(Date.parse(day))) return { error: "Enter a valid date" };
      return { local: { date: day }, body: { date: day } };
    }
    case "description": {
      const text = String(value ?? "").trim();
      if (!text) return { error: "A description can't be empty" };
      return { local: { description: text }, body: { description: text } };
    }
    case "label": {
      const text = String(value ?? "").trim();
      return { local: { label: text || null }, body: { label: text || null } };
    }
    case "categoryId": {
      const id = value ? String(value) : null;
      if (id?.startsWith("__")) return { error: "Use Link or Unmark to make this internal or a reimbursement" };
      return { local: { categoryId: id }, body: { categoryId: id } };
    }
    case "accountIdentifier": {
      const id = value ? String(value) : null;
      return { local: { accountIdentifier: id }, body: { accountIdentifier: id } };
    }
    case "amountIn":
    case "amountOut": {
      const amount = value === undefined || value === null || value === "" ? null : Number(value);
      if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return { error: "Enter a positive amount" };
      const other = field === "amountIn" ? "amountOut" : "amountIn";
      const otherNow = amount && amount > 0 ? null : (current[other] ?? null);
      const next = amount && amount > 0 ? amount : null;
      if (!next && !otherNow) return { error: "Enter one positive money-in or money-out amount" };
      const patch = { [field]: next, [other]: otherNow };
      return { local: patch, body: patch };
    }
  }
}

export interface EntryValues {
  date?: string;
  description?: string;
  label?: string | null;
  categoryId?: string | null;
  accountIdentifier?: string | null;
  amountIn?: number | string | null;
  amountOut?: number | string | null;
}

/**
 * Everything a form changed on an entry at once (the phone's details sheet):
 * the same checks as one cell at a time, and only what differs is sent.
 */
export function entryPatch(
  current: EntryValues & { amountIn?: number | null; amountOut?: number | null },
  values: EntryValues,
): EntryEdit | { error: string } {
  const body: Record<string, unknown> = {};
  const local: Record<string, unknown> = {};
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "");
  for (const field of ["date", "description", "label", "categoryId", "accountIdentifier"] as const) {
    if (!(field in values) || same(values[field], current[field])) continue;
    const edit = entryEdit(current, field, values[field]);
    if ("error" in edit) return edit;
    Object.assign(body, edit.body);
    Object.assign(local, edit.local);
  }
  if ("amountIn" in values || "amountOut" in values) {
    const number = (value: unknown) => (value === undefined || value === null || value === "" ? 0 : Number(value));
    const amountIn = "amountIn" in values ? number(values.amountIn) : number(current.amountIn);
    const amountOut = "amountOut" in values ? number(values.amountOut) : number(current.amountOut);
    if (!Number.isFinite(amountIn) || !Number.isFinite(amountOut) || amountIn < 0 || amountOut < 0 || (amountIn > 0 && amountOut > 0) || amountIn + amountOut <= 0)
      return { error: "Enter one positive money-in or money-out amount" };
    if (amountIn !== number(current.amountIn) || amountOut !== number(current.amountOut)) {
      const patch = { amountIn: amountIn || null, amountOut: amountOut || null };
      Object.assign(body, patch);
      Object.assign(local, patch);
    }
  }
  return { body, local };
}
