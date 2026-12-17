/**
 * Splitting an entry into parts, the same on the web and the phone.
 *
 * The parts add up to the original's net amount (what moved). Each has its
 * own description, category and type: an expense or income (by its
 * direction), internal, or a reimbursement (money in) that pays back saved
 * expenses. An expense part can be owed back (reimbursable). The data service
 * keeps the original hidden (transactions/split.service.ts), so a resent
 * message or a statement still finds it; a staged row keeps its parts in its
 * payload (splitParts) until it is committed.
 */
import type { EntryKind } from "./entryDetails";

export const SPLIT = {
  action: "Split…",
  title: "Split",
  intro: "Parts add up to what moved. Each part has its own category and type.",
  part: (index: number) => `Part ${index + 1}`,
  addPart: "Add part",
  removePart: "Remove part",
  leftToAssign: "Left to assign",
  allAssigned: "All assigned",
  repays: "Repays…",
  repaysCount: (count: number) => `Repays ${count}`,
  owedBack: "Owed back",
  save: "Split",
  saving: "Splitting…",
  removeSplit: "Remove split",
  splitFrom: "Split from",
  undo: "Undo split",
  undoConfirm: "Undo this split? Its parts, and any links on them, are removed and the original comes back.",
  done: (parts: number) => `Split into ${parts} parts.`,
  undone: "Split undone.",
  stagedNote: (parts: number) => `Split into ${parts} parts on import`,
} as const;

export type SplitDirection = "in" | "out";

/** One part as the editor holds it (amounts as typed). */
export interface SplitPartDraft {
  key: string;
  description: string;
  label: string;
  categoryId: string;
  direction: SplitDirection;
  amount: string;
  kind: EntryKind;
  /** A reimbursement part: the saved expenses it pays back. */
  repays: Array<{ transactionId: string; amount: number; description?: string; label?: string | null; date?: string }>;
  /** An expense part someone owes back; owed empty means all of it. */
  reimbursable: boolean;
  owed: string;
}

/** One part as the data service takes it. */
export interface SplitPartPayload {
  description: string;
  label?: string | null;
  categoryId?: string | null;
  amountIn?: number | null;
  amountOut?: number | null;
  type?: "expense" | "income" | "internal" | "reimbursement";
  repays?: Array<{ transactionId: string; amount: number }>;
  reimbursable?: boolean;
  reimbursableAmount?: number | null;
}

/** What a split part says about its original (metadata.splitFrom, or splitFrom on review entries). */
export interface SplitOrigin {
  id: string;
  description?: string;
  amountIn?: number | null;
  amountOut?: number | null;
  parts?: number;
  index?: number;
}

type Original = {
  description: string;
  label?: string | null;
  amountIn?: number | string | null;
  amountOut?: number | string | null;
  categoryId?: string | null;
  category?: { id: string; name?: string } | null;
  linkage?: { type?: string | null; reimbursesAllocations?: Array<{ transactionId?: string; amount: number; targetDescription?: string; targetDate?: string }> } | null;
};

const cents = (value: unknown) => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
};
const money = (value: number) => Number((value / 100).toFixed(2));
let counter = 0;
const nextKey = () => `part-${Date.now().toString(36)}-${(counter += 1)}`;

/** The original's net amount in cents: in minus out. */
export const originalNetCents = (original: Pick<Original, "amountIn" | "amountOut">) =>
  cents(original.amountIn) - cents(original.amountOut);

/** A part's net in cents: + in, − out. */
export const partNetCents = (part: Pick<SplitPartDraft, "amount" | "direction">) =>
  part.direction === "in" ? cents(part.amount) : -cents(part.amount);

/** What is left to assign, in dollars: positive is money in still to place, negative money out. */
export const leftToAssign = (original: Pick<Original, "amountIn" | "amountOut">, parts: SplitPartDraft[]) =>
  money(originalNetCents(original) - parts.reduce((sum, part) => sum + partNetCents(part), 0));

const reserved = (original: Original) => ["Internal", "Reimbursement"].includes(original.category?.name ?? "");

/** An empty part in the original's direction. */
export function emptyPart(original: Original, direction?: SplitDirection): SplitPartDraft {
  return {
    key: nextKey(),
    description: original.label || original.description,
    label: "",
    categoryId: reserved(original) ? "" : original.categoryId || original.category?.id || "",
    direction: direction ?? (cents(original.amountIn) > 0 ? "in" : "out"),
    amount: "",
    kind: "none",
    repays: [],
    reimbursable: false,
    owed: "",
  };
}

/**
 * Two parts to start from: the first takes the whole amount, its category and
 * type (a repayment keeps what it pays back), the second is empty.
 */
export function initialSplitParts(original: Original): SplitPartDraft[] {
  const income = cents(original.amountIn) > 0;
  const kind: EntryKind =
    original.linkage?.type === "internal" ? "internal" : original.linkage?.type === "reimbursement" && income ? "reimbursement" : "none";
  const first = {
    ...emptyPart(original),
    amount: (Math.abs(originalNetCents(original)) / 100).toFixed(2),
    kind,
    repays:
      kind === "reimbursement"
        ? (original.linkage?.reimbursesAllocations ?? []).flatMap((item) =>
            item.transactionId
              ? [{ transactionId: item.transactionId, amount: item.amount, description: item.targetDescription, date: item.targetDate }]
              : [],
          )
        : [],
  };
  return [first, emptyPart(original)];
}

/** The parts a staged row or a saved split already has, for editing. */
export function partsFromPayload(parts: SplitPartPayload[]): SplitPartDraft[] {
  return parts.map((part) => {
    const direction: SplitDirection = cents(part.amountIn) > 0 ? "in" : "out";
    return {
      key: nextKey(),
      description: part.description,
      label: part.label ?? "",
      categoryId: part.categoryId ?? "",
      direction,
      amount: (cents(direction === "in" ? part.amountIn : part.amountOut) / 100).toFixed(2),
      kind: part.type === "internal" ? "internal" : part.type === "reimbursement" ? "reimbursement" : "none",
      repays: part.repays ?? [],
      reimbursable: Boolean(part.reimbursable),
      owed: part.reimbursableAmount != null ? Number(part.reimbursableAmount).toFixed(2) : "",
    };
  });
}

/** What stops the split, in a short sentence, or null. */
export function splitProblem(original: Pick<Original, "amountIn" | "amountOut">, parts: SplitPartDraft[]): string | null {
  if (parts.length < 2) return "Split it into at least two parts.";
  for (const [index, part] of parts.entries()) {
    const name = SPLIT.part(index);
    if (!part.description.trim()) return `${name} needs a description.`;
    if (!(cents(part.amount) > 0)) return `${name} needs an amount.`;
    if (part.kind === "reimbursement" && part.direction !== "in") return `${name} is a reimbursement, so it's money in.`;
    const repaid = part.repays.reduce((sum, item) => sum + cents(item.amount), 0);
    if (part.kind === "reimbursement" && repaid > cents(part.amount)) return `${name} repays more than its amount.`;
    if (part.reimbursable && part.owed.trim() && !(cents(part.owed) > 0 && cents(part.owed) <= cents(part.amount)))
      return `${name}: what's owed is more than 0 and at most its amount.`;
  }
  const left = leftToAssign(original, parts);
  if (Math.abs(left) >= 0.005) return `${SPLIT.leftToAssign}: ${left > 0 ? "+" : "−"}$${Math.abs(left).toFixed(2)}.`;
  return null;
}

/** The parts for the data service. */
export function splitPayload(parts: SplitPartDraft[]): SplitPartPayload[] {
  return parts.map((part) => {
    const amount = money(cents(part.amount));
    const owes = part.reimbursable && part.direction === "out" && part.kind === "none";
    return {
      description: part.description.trim(),
      label: part.label.trim() || null,
      categoryId: part.kind === "none" ? part.categoryId || null : null,
      amountIn: part.direction === "in" ? amount : null,
      amountOut: part.direction === "out" ? amount : null,
      type: part.kind === "internal" ? "internal" : part.kind === "reimbursement" ? "reimbursement" : part.direction === "in" ? "income" : "expense",
      ...(part.kind === "reimbursement" && part.repays.length
        ? { repays: part.repays.map((item) => ({ transactionId: item.transactionId, amount: Number(item.amount) })) }
        : {}),
      ...(owes ? { reimbursable: true, reimbursableAmount: part.owed.trim() ? money(cents(part.owed)) : null } : {}),
    };
  });
}

/** The original a part came from, from its metadata or a review entry's splitFrom. */
export function splitOriginOf(entry: { metadata?: unknown; splitFrom?: SplitOrigin | null; splitParentId?: string | null }): SplitOrigin | null {
  if (entry.splitFrom?.id) return entry.splitFrom;
  const metadata = entry.metadata && typeof entry.metadata === "object" ? (entry.metadata as Record<string, unknown>) : {};
  const from = metadata.splitFrom as SplitOrigin | undefined;
  if (from && typeof from === "object" && typeof from.id === "string") return from;
  return entry.splitParentId ? { id: entry.splitParentId } : null;
}

/** "Split from GRAB*TRIP (−$50.00), part 1 of 3". */
export function splitOriginText(origin: SplitOrigin) {
  const amount =
    origin.amountIn != null && Number(origin.amountIn) > 0
      ? ` (+$${Number(origin.amountIn).toFixed(2)})`
      : origin.amountOut != null && Number(origin.amountOut) > 0
        ? ` (−$${Number(origin.amountOut).toFixed(2)})`
        : "";
  const which = origin.index && origin.parts ? `, part ${origin.index} of ${origin.parts}` : "";
  return `${origin.description ?? "the original"}${amount}${which}`;
}

/** A staged row's parts, when it is split. */
export function stagedSplitParts(payload: unknown): SplitPartPayload[] | null {
  const parts = payload && typeof payload === "object" ? (payload as Record<string, unknown>).splitParts : null;
  return Array.isArray(parts) && parts.length ? (parts as SplitPartPayload[]) : null;
}
