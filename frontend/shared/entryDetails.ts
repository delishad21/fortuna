/**
 * What an open entry shows, worked out once for web and phone: the type
 * control's choices, one sentence for how it was classified, what needs
 * attention, and the statement's own fields with readable labels. The
 * screens only lay it out.
 */
import { formatDay } from "./dates";
import { DECIDED_BY_LABELS, NEEDS_YOU_REASONS, reviewReasonLabel } from "./entrySource";
import { ENTRY_TYPE } from "./glossary";
import { transactionTypeLabel, type AssistantDecision, type EntryClassification, type EntryQuestion } from "./reviewTypes";

/* ── Type ─────────────────────────────────────────────────────────────── */

/** The type control's segments: an ordinary entry, Internal, or a Reimbursement (money in only). */
export type EntryKind = "none" | "internal" | "reimbursement";

/** The selected segment; an expense paid back ("reimbursed") is still an ordinary entry. */
export const entryKind = (linkage: { type?: string | null } | null | undefined): EntryKind =>
  linkage?.type === "internal" ? "internal" : linkage?.type === "reimbursement" ? "reimbursement" : "none";

/** "Expense / Internal" for money out, "Income / Internal / Reimbursement" for money in. */
export function entryKindOptions(income: boolean): Array<{ value: EntryKind; label: string }> {
  return [
    { value: "none", label: income ? ENTRY_TYPE.income : ENTRY_TYPE.expense },
    { value: "internal", label: ENTRY_TYPE.internal },
    ...(income ? [{ value: "reimbursement" as const, label: ENTRY_TYPE.reimbursement }] : []),
  ];
}

/** "Reimbursed by…" / "Reimbursed by 2", "Pays back…" / "Pays back 3": the link button beside the type. */
export const reimbursedByText = (count: number) => (count > 0 ? `Reimbursed by ${count}` : ENTRY_TYPE.reimbursedBy);
export const paysBackText = (count: number) => (count > 0 ? `Pays back ${count}` : "Pays back…");

/* ── How it was classified ────────────────────────────────────────────── */

export interface ClassificationInput {
  /** metadata.classification: which step decided (assistant entries). */
  classification?: EntryClassification | null;
  /** What the assistant sent; defaults to classification.assistant. */
  decision?: AssistantDecision | null;
  transactionType?: string | null;
  merchant?: string | null;
  /** A statement row's metadata: fixedRuleName, classificationPattern*, suggestionReason. */
  metadata?: Record<string, unknown> | null;
  /** A staged row's suggestion (suggestionSource, suggestionConfidence). */
  suggestion?: { source?: string | null; confidence?: number | null } | null;
  /**
   * The entry's category now, by name (null: none). When it isn't what was
   * chosen, the sentence tells it as history: "…; you changed it to Tech".
   */
  category?: string | null;
}

export interface ClassificationSummary {
  /**
   * "Assistant chose Groceries (95%)", "Rule “Grab rides” chose Transport", "Nothing matched";
   * when the category was changed since: "Assistant suggested Transfers (50%); changed to Tech".
   */
  sentence: string;
  /** The why: the assistant's reason or the matcher's. After a dash, or on its own line when changed. */
  reason: string | null;
  /** The category was changed after it was decided: the sentence is history and the reason is the decider's. */
  changed: boolean;
  /** Short facts after it: [["Merchant", "FairPrice"], ["Type", "Purchase"]]. */
  facts: Array<[string, string]>;
  /** A rule and the assistant disagreed; the rule won. */
  conflict: string | null;
}

const percent = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? ` (${Math.round(number * 100)}%)` : "";
};
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The user changed the category: a review correction, or an edit recorded in metadata.userEdits. */
function categoryChangedByUser(decidedBy: string | null, metadata: Record<string, unknown>) {
  if (decidedBy === "correction") return true;
  const edits = metadata.userEdits as { fields?: unknown } | null | undefined;
  return Array.isArray(edits?.fields) && edits.fields.includes("category");
}

/** Who decided: as the subject when what it chose is known, else on its own. */
function decider(decidedBy: string, input: ClassificationInput): { subject: string; alone: string } | null {
  const rule = input.classification?.ruleName;
  switch (decidedBy) {
    case "rule":
      return rule ? { subject: `Rule “${rule}”`, alone: `Set by rule “${rule}”` } : { subject: "A rule", alone: "Set by a rule" };
    case "assistant":
      return { subject: "Assistant", alone: "Set by the assistant" };
    case "instruction":
      return { subject: "Your instruction", alone: "Set by your instruction" };
    case "learned_pattern":
      return { subject: "A learned pattern", alone: "Set by a learned pattern" };
    case "history":
      return { subject: "Past transactions", alone: "Matched past transactions" };
    case "heuristic":
      return { subject: "Fortuna's guess", alone: "Fortuna's guess" };
    default:
      return DECIDED_BY_LABELS[decidedBy] ? { subject: DECIDED_BY_LABELS[decidedBy], alone: DECIDED_BY_LABELS[decidedBy] } : null;
  }
}

/**
 * How an entry got its category, as one sentence plus details, or null when
 * there is nothing worth saying (a staged row's default "heuristic · 0%").
 * "Nothing matched" is said once, not as both a source and a decider.
 */
export function classificationSummary(input: ClassificationInput): ClassificationSummary | null {
  const classification = input.classification ?? null;
  const decision = input.decision ?? classification?.assistant ?? null;
  const metadata = input.metadata ?? {};
  const typeLabel = transactionTypeLabel(input.transactionType ?? decision?.transactionType);
  const merchant = text(input.merchant ?? decision?.merchant);
  const decidedBy = classification?.decidedBy ?? null;
  // A correction keeps what decided before it: tell that, then the change.
  const step = decidedBy === "correction" ? text(classification?.correctedFrom) : decidedBy;
  const byUser = categoryChangedByUser(decidedBy, metadata);
  const current = text(input.category);

  let sentence: string | null = null;
  let reason: string | null = null;
  let chose: string | null = null;
  /** Whether the category now differs from what was chosen; null when that can't be told from what was chosen. */
  let differs: boolean | null = null;

  if (step === "none") {
    sentence = "Nothing matched";
    // Nothing chose it, so a category it has now was set afterwards.
    differs = current ? true : input.category === null ? false : null;
  } else if (decidedBy === "correction" && !step) sentence = "You corrected it";
  else if (step === "structural") {
    sentence = DECIDED_BY_LABELS.structural;
    reason = text(classification?.structural?.reason);
  } else if (step) {
    const who = decider(step, input);
    chose = step === "assistant" ? text(decision?.category) ?? typeLabel : text(classification?.suggestedCategory);
    const confidence = step === "assistant" ? percent(decision?.confidence) : "";
    // Only a category name compares with the category now (the assistant's type label doesn't).
    const choseCategory = step === "assistant" ? text(decision?.category) : chose;
    if (choseCategory && current) differs = !sameName(choseCategory, current);
    // The assistant's pick that didn't stay was a suggestion.
    const verb = step === "assistant" && (differs ?? byUser) ? "suggested" : "chose";
    sentence = who ? (chose ? `${who.subject} ${verb} ${chose}${confidence}` : `${who.alone}${confidence}`) : null;
    if (step === "assistant") reason = text(decision?.reason);
  } else if (text(metadata.fixedRuleName)) {
    sentence = `Set by rule “${text(metadata.fixedRuleName)}”`;
  } else if (text(metadata.classificationPatternType)) {
    const value = text(metadata.classificationPatternValue);
    sentence = value ? `Learned from past entries like “${value}”` : "Learned from past entries";
  } else {
    const source = input.suggestion?.source;
    const confidence = Number(input.suggestion?.confidence ?? 0);
    const why = text(metadata.suggestionReason);
    // A staged row defaults to "heuristic" with nothing behind it: say nothing.
    if (source && (confidence > 0 || why)) {
      sentence =
        source === "rule" ? "Set by a rule" : source === "history" ? "Matched past transactions" : "Fortuna's guess";
      sentence += percent(confidence);
    }
  }
  if (!reason && step !== "assistant") reason = text(metadata.suggestionReason);

  // Changed since it was decided: say so after what decided, and "you" only when the user did it.
  // Without what was chosen (a learned pattern, a statement rule) only the user's own edit tells.
  const changed = !!sentence && !(decidedBy === "correction" && !step) && (differs ?? byUser);
  if (changed && sentence) {
    const setOrChanged = step === "none" ? "set" : "changed";
    sentence += current
      ? byUser
        ? `; you ${setOrChanged} it to ${current}`
        : `; ${setOrChanged} to ${current}`
      : `; you ${setOrChanged} the category`;
  } else if (decidedBy === "correction" && !step && current) sentence = `You changed it to ${current}`;

  const facts: Array<[string, string]> = [];
  if (merchant) facts.push(["Merchant", merchant]);
  if (typeLabel && typeLabel !== chose) facts.push(["Type", typeLabel]);
  if (decidedBy && step !== "assistant" && text(decision?.category) && text(decision?.category) !== chose)
    facts.push(["AI suggested", text(decision?.category)!]);
  if (decidedBy && step !== "assistant" && typeof decision?.confidence === "number" && decision.confidence > 0 && text(decision?.category))
    facts.push(["AI confidence", `${Math.round(decision.confidence * 100)}%`]);
  if (decidedBy && step !== "assistant" && text(decision?.reason) && !reason) reason = text(decision?.reason);

  const conflict = classification?.conflict
    ? `The rule set ${classification.conflict.rule}; the assistant chose ${classification.conflict.assistant}.`
    : null;

  if (!sentence && !reason && !facts.length && !conflict) return null;
  return { sentence: sentence ?? "How it was decided", reason, changed, facts, conflict };
}

/* ── Needs attention ──────────────────────────────────────────────────── */

/** What each review reason asks of the user, said as the thing to do. */
const ATTENTION_TEXT: Record<string, string> = {
  possible_duplicate: "Might be a duplicate of another entry",
  unknown_account: "Account not recognised: pick it under Details",
  new_account: "New account: keep or merge it under New accounts",
  sgd_amount: "Check the SGD amount",
  message_changed: "The bank email changed after this was logged",
  instruction_pending: "Check it against your instruction",
  rule_undone: "Its rule was undone: check the category",
  question: "Has a question",
};

/** The reason a question answers, so the reason isn't listed beside it. */
const QUESTION_REASON: Record<EntryQuestion["source"], string> = {
  unknown_account: "unknown_account",
  sgd_amount: "sgd_amount",
  message_changed: "message_changed",
  rule_conflict: "question",
  amount_range: "question",
  assistant: "question",
};

/**
 * The review reasons that need doing, as plain lines, leaving out the routine
 * ones (no rule, the AI chose) and the ones an open question already asks.
 */
export function reviewAttention(
  reasons: string[] | null | undefined,
  questions: Array<Pick<EntryQuestion, "source">> | null | undefined = [],
): Array<{ reason: string; text: string }> {
  const answered = new Set((questions ?? []).map((question) => QUESTION_REASON[question.source] ?? "question"));
  if (questions?.length) answered.add("question");
  // "The AI wasn't sure" is the confidence How it was classified shows.
  answered.add("low_confidence");
  return [...new Set(reasons ?? [])]
    .filter((reason) => (NEEDS_YOU_REASONS as readonly string[]).includes(reason) && !answered.has(reason))
    .sort((a, b) => NEEDS_YOU_REASONS.indexOf(a as never) - NEEDS_YOU_REASONS.indexOf(b as never))
    .map((reason) => ({ reason, text: ATTENTION_TEXT[reason] ?? reviewReasonLabel(reason) }));
}

/**
 * A staged row's review reasons without the ones its pending suggestions
 * already show (each suggestion is its own item, with Accept and Reject).
 */
export function stagedAttention(reasons: string[] | null | undefined, proposals: Array<{ status?: string; reason?: string | null }> = []) {
  const shown = new Set(
    proposals.filter((proposal) => proposal.status === "proposed").flatMap((proposal) => [proposal.reason || "", "Agent suggestion needs a decision"]),
  );
  return (reasons ?? []).filter((reason) => reason && !shown.has(reason));
}

/* ── Statement data ───────────────────────────────────────────────────── */

const STATEMENT_LABELS: Record<string, string> = {
  postedDate: "Posted date",
  postDate: "Posted date",
  transactionDate: "Transaction date",
  valueDate: "Value date",
  statementDate: "Statement date",
  sourceFilename: "File",
  sourcePage: "Page",
  accountNumber: "Account number",
  accountIdentifier: "Account number",
  bank: "Bank",
  cardName: "Card",
  cardLast4: "Card ending",
  statement: "Statement",
  route: "Route",
  legs: "Journeys",
  traveler: "Traveller",
  entryType: "Entry type",
  paymentChannel: "Paid with",
  reconciliation: "Matched by",
  emailKind: "Email",
  emailDateTime: "Email time",
  emailTransactionRef: "Reference",
  reference: "Reference",
  paymentDueDate: "Payment due",
  creditLimit: "Credit limit",
  countryCode: "Country",
  statementDescription: "Statement text",
  splitFromDescription: "Split from",
  relatedPurchaseDescription: "Related purchase",
  relatedPurchaseDate: "Related purchase date",
  relatedPurchaseAmount: "Related purchase amount",
  parseWarning: "Parser note",
  time: "Time",
};

/**
 * Fields only Fortuna uses, or that an open entry shows elsewhere (how it was
 * classified, the assistant's note, the foreign amount).
 */
const HIDDEN_KEYS = new Set([
  "parserId",
  "distinctWithinDraft",
  "reviewStatus",
  "reviewTint",
  "suggestionReason",
  "classification",
  "classificationAppliedAt",
  "classificationPatternId",
  "classificationPatternType",
  "classificationPatternValue",
  "fixedRuleId",
  "fixedRuleName",
  "assistant",
  "assistantNote",
  "merchant",
  "transactionType",
  "addedRow",
  "answers",
  "userEdits",
  "sgdEstimate",
  "previousSgdAmount",
  "foreignAmountMigrated",
  "foreignAmount",
  "foreignCurrency",
  "labelNormalised",
  "reviewedBefore",
  "statementYear",
  "statementMonth",
  "source",
  "currency",
  "sources",
  "reconciledFrom",
  "splitChildIndex",
]);

/** Ids and links to other rows. */
const isId = (key: string) => /(^id$|Id$|Ids$|_id$|^externalId|MessageId$|^messageId|^threadId)/.test(key);

/** "postedDate" → "Posted date". */
export const humaniseKey = (key: string) => {
  const words = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const DAY = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;

/**
 * The statement's own fields, labelled for people, without Fortuna's
 * internal ones. `omit` leaves out keys the open entry shows above;
 * `omitValues` leaves out any field whose value repeats one shown above.
 */
export function statementDataRows(
  metadata: Record<string, unknown> | null | undefined,
  { omit = [], omitValues = [] }: { omit?: string[]; omitValues?: Array<string | null | undefined> } = {},
): Array<{ key: string; label: string; value: string }> {
  const skipKeys = new Set(omit);
  const skipValues = new Set(omitValues.filter(Boolean).map((value) => String(value).trim().toLowerCase()));
  const rows: Array<{ key: string; label: string; value: string }> = [];
  const seen = new Set<string>();
  for (const [key, raw] of Object.entries(metadata ?? {})) {
    if (HIDDEN_KEYS.has(key) || skipKeys.has(key) || isId(key)) continue;
    if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") continue;
    let value: string;
    if (Array.isArray(raw)) {
      if (!raw.length || raw.some((item) => item === null || typeof item === "object")) continue;
      value = raw.map(String).join("\n");
    } else if (typeof raw === "object") continue;
    else value = typeof raw === "string" && DAY.test(raw) ? formatDay(raw) : String(raw);
    const normal = value.trim().toLowerCase();
    if (skipValues.has(normal)) continue;
    const label = STATEMENT_LABELS[key] ?? humaniseKey(key);
    // The same label twice (postDate and postedDate) with the same value: once.
    const dedupe = `${label}:${normal}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    rows.push({ key, label, value });
  }
  return rows;
}
