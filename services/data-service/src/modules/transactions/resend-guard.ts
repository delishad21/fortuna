/**
 * A message sent again for an entry a person has already dealt with.
 *
 * create_transaction is idempotent by externalId, and assistants re-read the
 * last few days of messages on every run. An entry nobody has looked at yet is
 * updated and classified again as before; one the user reviewed, corrected or
 * edited by hand keeps everything the user owns (category, label, linkage,
 * reimbursable, account, card, review status). Only empty fields are filled,
 * and a message that now gives a different amount or date becomes a question
 * for the user instead of an overwrite. Pure helpers; the service writes.
 */

/** Fields a person can change by hand, recorded in metadata.userEdits. */
export const USER_EDIT_FIELDS = [
  "category",
  "label",
  "linkage",
  "reimbursable",
  "account",
  "card",
  "amount",
  "date",
  "description",
] as const;
export type UserEditField = (typeof USER_EDIT_FIELDS)[number];

/** Who counts as the user: the web and phone apps (trusted frontend) or a user action. */
export const isPerson = (actor: { actorType: string } | null | undefined) =>
  actor?.actorType === "trusted_service" || actor?.actorType === "user";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The fields recorded as edited by hand. */
export function userEditedFields(metadata: unknown): UserEditField[] {
  const fields = record(record(metadata).userEdits).fields;
  return Array.isArray(fields)
    ? fields.filter((item): item is UserEditField => (USER_EDIT_FIELDS as readonly string[]).includes(item as string))
    : [];
}

/** metadata with these fields added to metadata.userEdits. */
export function withUserEdits(metadata: unknown, fields: UserEditField[], now = new Date()) {
  const next = record(metadata);
  if (!fields.length) return next;
  return {
    ...next,
    userEdits: { fields: [...new Set([...userEditedFields(next), ...fields])].sort(), at: now.toISOString() },
  };
}

/** The edited fields a PUT or bulk update body names (transactions.controller). */
export function editedFieldsOf(body: Record<string, unknown> | null | undefined): UserEditField[] {
  if (!body) return [];
  const has = (key: string) => body[key] !== undefined;
  const fields: UserEditField[] = [];
  if (has("categoryId")) fields.push("category");
  if (has("label")) fields.push("label");
  if (has("linkage")) fields.push("linkage");
  if (has("accountIdentifier") || has("accountId")) fields.push("account");
  if (has("cardId")) fields.push("card");
  if (has("amountIn") || has("amountOut")) fields.push("amount");
  if (has("date")) fields.push("date");
  if (has("description")) fields.push("description");
  return fields;
}

export type Ownership = "split" | "reviewed" | "corrected" | "edited" | "reviewed_before";

/**
 * Why an entry belongs to the user now, or null when nobody has looked at it:
 * it is reviewed, a review corrected its category, the user edited it by
 * hand, or it was reviewed before and went back into the queue.
 */
export function ownership(entry: { reviewStatus: string; metadata: unknown }): Ownership | null {
  const metadata = record(entry.metadata);
  // Split into parts (transactions/split.service.ts): the parts are the user's, the original stays as it is.
  if (metadata.split && typeof metadata.split === "object") return "split";
  if (entry.reviewStatus === "reviewed") return "reviewed";
  if (record(metadata.classification).decidedBy === "correction") return "corrected";
  if (userEditedFields(metadata).length) return "edited";
  if (typeof metadata.reviewedBefore === "string") return "reviewed_before";
  return null;
}

export const OWNERSHIP_REASONS: Record<Ownership, string> = {
  split: "The user split the entry into parts",
  reviewed: "The entry is reviewed",
  corrected: "The user corrected the entry's category",
  edited: "The user edited the entry by hand",
  reviewed_before: "The user reviewed the entry before",
};

/** What a message says about an entry's money and day. */
export type MessageFacts = {
  date: string;
  amountIn: number | null;
  amountOut: number | null;
  originalCurrency?: string | null;
  originalAmount?: number | null;
};

const cents = (value: unknown) => (value == null || value === "" ? null : Math.round(Number(value) * 100));
const same = (left: unknown, right: unknown) => cents(left) === cents(right);

/**
 * The facts of a message that disagree with the entry: its day, its local
 * amount (only when the message gives one, and for a foreign purchase only
 * when the entry's local amount came from a message), or its foreign amount.
 */
export function factConflicts(
  entry: {
    date: Date;
    amountIn: unknown;
    amountOut: unknown;
    originalCurrency: string | null;
    originalAmount: unknown;
    sgdAmountSource: string | null;
  },
  facts: MessageFacts,
): Array<"date" | "amount" | "originalAmount"> {
  const conflicts: Array<"date" | "amount" | "originalAmount"> = [];
  if (entry.date.toISOString().slice(0, 10) !== facts.date) conflicts.push("date");
  const foreign = Boolean(facts.originalCurrency);
  const givesLocal = facts.amountIn != null || facts.amountOut != null;
  if (givesLocal && (!entry.originalCurrency || !foreign || entry.sgdAmountSource === "message")) {
    if (!same(entry.amountIn, facts.amountIn) || !same(entry.amountOut, facts.amountOut)) conflicts.push("amount");
  }
  if (foreign && entry.originalCurrency && facts.originalAmount != null) {
    if (entry.originalCurrency !== facts.originalCurrency || !same(entry.originalAmount, facts.originalAmount))
      conflicts.push("originalAmount");
  }
  return conflicts;
}

/** The same message facts as last time (its report): a conflict already raised isn't raised again. */
export function sameFacts(previous: unknown, facts: MessageFacts) {
  const old = record(previous);
  if (typeof old.date !== "string" || old.date.slice(0, 10) !== facts.date) return false;
  return (
    same(old.amountIn, facts.amountIn) &&
    same(old.amountOut, facts.amountOut) &&
    (old.originalCurrency ?? null) === (facts.originalCurrency ?? null) &&
    same(old.originalAmount, facts.originalAmount)
  );
}

const formatDay = (day: string) => {
  const date = new Date(`${day}T00:00:00.000Z`);
  return date.toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

function describeAmount(
  value: { amountIn: unknown; amountOut: unknown; originalCurrency?: string | null; originalAmount?: unknown },
  conflicts: string[],
) {
  const parts: string[] = [];
  const local = value.amountOut ?? value.amountIn;
  if (conflicts.includes("amount") && local != null)
    parts.push(`$${Number(local).toFixed(2)}${value.amountIn != null ? " in" : ""}`);
  if (conflicts.includes("originalAmount") && value.originalAmount != null)
    parts.push(`${value.originalCurrency} ${Number(value.originalAmount).toFixed(2)}`);
  return parts.join(" / ");
}

/**
 * The question for a reviewed entry whose message now says something else:
 * keep the entry as it is, or take the message's amount and date.
 */
export function conflictQuestion(
  externalId: string,
  entry: { date: Date; amountIn: unknown; amountOut: unknown; originalCurrency: string | null; originalAmount: unknown },
  facts: MessageFacts,
  conflicts: Array<"date" | "amount" | "originalAmount">,
) {
  const day = entry.date.toISOString().slice(0, 10);
  const nowSays = [describeAmount(facts, conflicts), conflicts.includes("date") ? `on ${formatDay(facts.date)}` : ""]
    .filter(Boolean)
    .join(" ");
  const wasSays = [describeAmount(entry, conflicts), conflicts.includes("date") ? `on ${formatDay(day)}` : ""]
    .filter(Boolean)
    .join(" ");
  return {
    key: `message_changed:${externalId}`,
    field: "other" as const,
    prompt: `The message for this entry now says ${nowSays}; you reviewed it as ${wasSays}. Which is right?`,
    options: [
      { id: "keep", label: `Keep ${wasSays}` },
      { id: "use_message", label: `Use ${nowSays}` },
    ],
    source: "message_changed" as const,
    context: { externalId, conflicts, message: facts, entry: { date: day, amountIn: entry.amountIn, amountOut: entry.amountOut, originalCurrency: entry.originalCurrency, originalAmount: entry.originalAmount } },
  };
}
