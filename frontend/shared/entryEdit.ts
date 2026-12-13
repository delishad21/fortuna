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
      if (id?.startsWith("__")) return { error: "Pick Internal or Reimbursement from the row's category list" };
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

/** What a saved entry is linked as: internal, or a reimbursement paying back expenses. */
export type EntryLinkage = {
  type?: string;
  leftoverCategoryId?: string | null;
  /** Cached from the links: the expenses a reimbursement pays back. */
  reimbursesAllocations?: Array<{ transactionId?: string; amount: number }>;
  /** Cached from the links: the money in that paid an expense back ("reimbursed"). */
  reimbursedByAllocations?: Array<{ transactionId?: string; amount: number }>;
} | null;

/** How many expenses a reimbursement is linked to, or reimbursements an expense. */
export function entryLinkCount(linkage: EntryLinkage | undefined): number {
  return (linkage?.reimbursesAllocations?.length ?? 0) + (linkage?.reimbursedByAllocations?.length ?? 0);
}

const DROPS_EXPENSE_LINKS = "Remove the reimbursement and its links to expenses?";
const DROPS_REIMBURSED_BY = "Remove the reimbursements linked to this expense?";

type ReservedKind = "internal" | "reimbursement";
const RESERVED_NAMES: Record<ReservedKind, string> = { internal: "Internal", reimbursement: "Reimbursement" };

/** Internal or Reimbursement: the placeholder ids the pickers use, or the user's own categories of those names. */
export function reservedCategoryKind(categoryId: unknown, categories: Array<{ id: string; name: string }>): ReservedKind | null {
  const id = categoryId ? String(categoryId) : "";
  if (!id) return null;
  if (id === "__internal__") return "internal";
  if (id === "__reimbursement__") return "reimbursement";
  const name = categories.find((category) => category.id === id)?.name.toLowerCase();
  return name === "internal" ? "internal" : name === "reimbursement" ? "reimbursement" : null;
}

/** The categories a saved entry's picker lists, with Internal and Reimbursement there even before the user has them. */
export function withReservedCategories<C extends { id: string; name: string; color?: string }>(categories: C[]): Array<C | { id: string; name: string; color: string }> {
  const missing = (["internal", "reimbursement"] as const).filter(
    (kind) => !categories.some((category) => category.name.toLowerCase() === kind),
  );
  return [...categories, ...missing.map((kind) => ({ id: `__${kind}__`, name: RESERVED_NAMES[kind], color: kind === "internal" ? "#9ca3af" : "#22c55e" }))];
}

/** The category a saved entry shows: Internal or Reimbursement when it is linked as one. */
export function entryShownCategoryId(
  entry: { categoryId?: string | null; linkage?: EntryLinkage },
  categories: Array<{ id: string; name: string }>,
): string | null {
  const type = entry.linkage?.type;
  if (type !== "internal" && type !== "reimbursement") return entry.categoryId ?? null;
  return categories.find((category) => category.name.toLowerCase() === type)?.id ?? `__${type}__`;
}

export type EntryCategoryChange =
  | { error: string }
  | {
      /** Nothing to save when the entry already is what was picked. */
      edit: EntryEdit | null;
      /** Ask this first: the change drops the entry's links to expenses. */
      confirm?: string;
      /** A reimbursement: choose the expense(s) it pays back next. */
      pickExpenses?: boolean;
    };

/**
 * A category picked in a saved entry's row, as the staged import review
 * handles it: Internal and Reimbursement set the entry's linkage (a
 * reimbursement must be money in, and then its expenses are chosen), and an
 * ordinary category on an internal or reimbursement entry clears that
 * linkage, and with it the reimbursement's links.
 */
export function entryCategoryChange(
  current: EntryAmounts & { categoryId?: string | null; linkage?: EntryLinkage },
  value: unknown,
  categories: Array<{ id: string; name: string }>,
): EntryCategoryChange {
  const linked = current.linkage?.type === "internal" || current.linkage?.type === "reimbursement" ? current.linkage.type : null;
  const kind = reservedCategoryKind(value, categories);
  // The server drops a reimbursement's expense links when it stops being one,
  // and an expense's reimbursed-by links when it becomes internal.
  const confirm =
    linked === "reimbursement" && kind !== "reimbursement"
      ? DROPS_EXPENSE_LINKS
      : kind === "internal" && current.linkage?.type === "reimbursed" && entryLinkCount(current.linkage) > 0
        ? DROPS_REIMBURSED_BY
        : undefined;
  if (kind) {
    if (kind === "reimbursement" && !(Number(current.amountIn ?? 0) > 0)) return { error: "Only money-in rows can be reimbursements." };
    if (linked === kind) return kind === "reimbursement" ? { edit: null, pickExpenses: true } : { edit: null };
    const linkage = kind === "internal" ? { type: "internal" } : { type: "reimbursement", leftoverCategoryId: null };
    const categoryId = categories.find((category) => category.name.toLowerCase() === kind)?.id ?? current.categoryId ?? null;
    return {
      edit: { local: { linkage, categoryId }, body: { linkage } },
      ...(confirm ? { confirm } : {}),
      ...(kind === "reimbursement" ? { pickExpenses: true } : {}),
    };
  }
  const edit = entryEdit(current, "categoryId", value);
  if ("error" in edit || !linked) return "error" in edit ? edit : { edit };
  return {
    edit: { local: { ...edit.local, linkage: null }, body: { ...edit.body, linkage: null } },
    ...(confirm ? { confirm } : {}),
  };
}

/**
 * The row's own linkage controls (Mark as Internal, Mark as Reimbursement,
 * Clear), as the staged import review has them: the same as picking the
 * category, and Clear leaves the entry uncategorized when its category was
 * the reserved one.
 */
export function entryLinkageChange(
  current: EntryAmounts & { categoryId?: string | null; linkage?: EntryLinkage },
  linkage: { type?: string } | null,
  categories: Array<{ id: string; name: string }>,
): EntryCategoryChange {
  if (linkage?.type === "internal" || linkage?.type === "reimbursement")
    return entryCategoryChange(current, `__${linkage.type}__`, categories);
  const linked = current.linkage?.type;
  if (linked !== "internal" && linked !== "reimbursement") return { edit: null };
  const categoryId = reservedCategoryKind(current.categoryId, categories) ? null : (current.categoryId ?? null);
  return {
    edit: { local: { linkage: null, categoryId }, body: { linkage: null } },
    ...(linked === "reimbursement" ? { confirm: DROPS_EXPENSE_LINKS } : {}),
  };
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
