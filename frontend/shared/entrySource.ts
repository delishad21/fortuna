import { STATEMENT } from "./glossary";
/** Where a transaction came from, and whether a statement has confirmed it. Shared by web and mobile. */
export const ENTRY_SOURCES = ["assistant", "manual", "statement", "mobile"] as const;
export type EntrySource = (typeof ENTRY_SOURCES)[number];

export const ENTRY_SOURCE_LABELS: Record<EntrySource, string> = {
  assistant: "Assistant",
  manual: "Manual",
  statement: "Statement",
  mobile: "Mobile",
};

export const entrySourceLabel = (source: string | null | undefined) =>
  ENTRY_SOURCE_LABELS[source as EntrySource] ?? ENTRY_SOURCE_LABELS.manual;

/**
 * Filter values for the statement state; "all" sends no filter. "waiting" is
 * for a statement not issued yet; "unreconciled" is the rest of what no
 * statement has confirmed.
 */
export type ReconciledFilter = "all" | "reconciled" | "waiting" | "unreconciled";

export const RECONCILED_FILTER_OPTIONS: Array<{ value: ReconciledFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "reconciled", label: STATEMENT.reconciled },
  { value: "waiting", label: STATEMENT.waiting },
  { value: "unreconciled", label: STATEMENT.notReconciled },
];

/** The data service's ?statement= filter. */
export const statementParam = (
  filter: ReconciledFilter | string | null | undefined,
): "reconciled" | "waiting" | "unreconciled" | undefined =>
  filter === "reconciled" || filter === "waiting" || filter === "unreconciled" ? filter : undefined;

export const reconciledParam = (filter: ReconciledFilter | undefined) =>
  filter === "reconciled" ? true : filter === "unreconciled" ? false : undefined;

export const reconciledLabel = (reconciled: boolean | null | undefined) =>
  reconciled ? STATEMENT.reconciled : STATEMENT.notReconciled;

/** Where an entry stands against its account's statements (the data service's statementStatus). */
export type StatementStatus =
  | { state: "reconciled" }
  | { state: "waiting"; expectedClosing: string }
  | { state: "missing"; statementStart: string; statementClosing: string }
  | { state: "unreconciled" };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "21 Dec" from "2026-12-21". */
export const statementDay = (value: string) => {
  const [, month, day] = value.slice(0, 10).split("-").map(Number);
  return month && day ? `${day} ${MONTHS[month - 1]}` : value;
};

/** "Reconciled", "Waiting for statement (closes ~21 Dec)" or "Not reconciled". */
export const statementStatusLabel = (status: StatementStatus | null | undefined, reconciled?: boolean | null) => {
  if (reconciled || status?.state === "reconciled") return STATEMENT.reconciled;
  if (status?.state === "waiting") return `${STATEMENT.waiting} (closes ~${statementDay(status.expectedClosing)})`;
  return STATEMENT.notReconciled;
};

/** The line under it in an entry's detail, when there's more to say. */
export const statementStatusDetail = (status: StatementStatus | null | undefined) =>
  status?.state === "missing"
    ? `Not on the statement closing ${statementDay(status.statementClosing)}, which covers its date`
    : null;

/** Assistant entries wait for review; everything else is saved as reviewed. */
export const REVIEW_STATUSES = ["to_review", "reviewed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Filter values for the review state. */
export type ReviewFilter = "all" | ReviewStatus;

/**
 * Lists show the ledger: reviewed entries. Entries waiting for review are
 * outside it until reviewed (To review has them); "all" shows both.
 */
export const DEFAULT_REVIEW_FILTER: ReviewFilter = "reviewed";

/** The list's reviewStatus parameter; left out, the data service shows reviewed entries only. */
export const reviewStatusParam = (filter: string | undefined): ReviewFilter | undefined =>
  filter === "to_review" || filter === "reviewed" || filter === "all" ? filter : undefined;

/** Why an entry waits for review, in plain words (filter chips and each row's Why line). */
export const REVIEW_REASON_LABELS: Record<string, string> = {
  no_rule_matched: "No rule for it",
  assistant_category: "AI chose the category",
  new_account: "New account",
  possible_duplicate: "Might be a duplicate",
  question: "Has a question",
  low_confidence: "AI wasn't sure",
  unknown_account: "Account not recognised",
  rule_undone: "Its rule was undone",
  sgd_amount: "Check the SGD amount",
  message_changed: "Bank email changed",
  instruction_pending: "Check against your instruction",
};

export const reviewReasonLabel = (reason: string) => REVIEW_REASON_LABELS[reason] ?? reason;

/**
 * The reasons that need a decision from the user; the rest (the AI chose the
 * category, no rule matched) are the routine case for an assistant entry.
 */
export const NEEDS_YOU_REASONS = [
  "question",
  "possible_duplicate",
  "unknown_account",
  "new_account",
  "sgd_amount",
  "message_changed",
  "instruction_pending",
  "low_confidence",
  "rule_undone",
] as const;

const REASON_ORDER = [...NEEDS_YOU_REASONS, "assistant_category", "no_rule_matched"] as string[];

/**
 * To review's Needs you filter. An entry with any of these reasons needs a
 * decision from the user; one with only the others (the AI chose the category,
 * no rule matched, the AI wasn't sure, its rule was undone) is a quick check of
 * what Fortuna decided. The same list as data-service's NEEDS_YOU_REASONS,
 * which its ?group= filter uses.
 */
export const NEEDS_YOU_GROUP_REASONS = [
  "question",
  "possible_duplicate",
  "unknown_account",
  "new_account",
  "sgd_amount",
  "message_changed",
  "instruction_pending",
] as const;

export type ReviewGroup = "needs_you" | "quick_check";

export const isNeedsYouReason = (reason: string) => (NEEDS_YOU_GROUP_REASONS as readonly string[]).includes(reason);

/** Whether an entry waiting for review needs you (the ?group= value it matches). */
export const reviewGroup = (reasons: string[] | null | undefined): ReviewGroup =>
  (reasons ?? []).some(isNeedsYouReason) ? "needs_you" : "quick_check";

/** An entry's needs-you reasons, most important first (a row's chips). */
export const needsYouReasons = (reasons: string[] | null | undefined) =>
  [...new Set(reasons ?? [])].filter(isNeedsYouReason).sort((a, b) => REASON_ORDER.indexOf(a) - REASON_ORDER.indexOf(b));

/** A count of one reason, as To review's summary line says it: "7 questions", "1 duplicate". */
const REASON_COUNT_WORDS: Record<string, [string, string]> = {
  question: ["question", "questions"],
  possible_duplicate: ["duplicate", "duplicates"],
  unknown_account: ["unknown account", "unknown accounts"],
  new_account: ["new account", "new accounts"],
  sgd_amount: ["SGD amount", "SGD amounts"],
  message_changed: ["changed email", "changed emails"],
  instruction_pending: ["instruction check", "instruction checks"],
};

export const reviewReasonCount = (reason: string, count: number) => {
  const words = REASON_COUNT_WORDS[reason];
  return words ? `${count} ${count === 1 ? words[0] : words[1]}` : `${reviewReasonLabel(reason)} ${count}`;
};

/**
 * An entry's reasons as one line, most important first. "No rule for it" is
 * left out when the AI chose the category, since that says the same.
 */
export const reviewReasonsText = (reasons: string[] | null | undefined) => {
  const list = [...new Set(reasons ?? [])];
  return list
    .filter((reason) => !(reason === "no_rule_matched" && list.includes("assistant_category")))
    .sort((a, b) => (REASON_ORDER.indexOf(a) + 1 || 99) - (REASON_ORDER.indexOf(b) + 1 || 99))
    .map(reviewReasonLabel)
    .join(" · ");
};

export const DECIDED_BY_LABELS: Record<string, string> = {
  structural: "Transfer between your accounts",
  rule: "Rule",
  assistant: "Assistant",
  instruction: "Your instruction",
  learned_pattern: "Learned pattern",
  history: "History",
  heuristic: "Fortuna's guess",
  correction: "You",
  none: "Nobody",
};

export const decidedByLabel = (decidedBy: string | null | undefined) =>
  decidedBy ? (DECIDED_BY_LABELS[decidedBy] ?? decidedBy) : null;

/** Who chose an assistant entry's category, from metadata.classification. */
export function classificationLabel(classification: unknown): string | null {
  const value = classification as { decidedBy?: string; ruleName?: string } | null | undefined;
  switch (value?.decidedBy) {
    case "structural":
      return DECIDED_BY_LABELS.structural;
    case "rule":
      return value.ruleName ? `Rule “${value.ruleName}”` : "A rule";
    case "learned_pattern":
      return "A learned pattern";
    case "history":
      return "Past transactions";
    case "heuristic":
      return "Fortuna's guess";
    case "assistant":
      return "The assistant's suggestion";
    case "instruction":
      return "Your instruction";
    case "correction":
      return "A review correction";
    case "none":
      return "Nothing matched";
    default:
      return null;
  }
}
