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
  { value: "reconciled", label: "Reconciled" },
  { value: "waiting", label: "Waiting for statement" },
  { value: "unreconciled", label: "Not reconciled" },
];

/** The data service's ?statement= filter. */
export const statementParam = (
  filter: ReconciledFilter | string | null | undefined,
): "reconciled" | "waiting" | "unreconciled" | undefined =>
  filter === "reconciled" || filter === "waiting" || filter === "unreconciled" ? filter : undefined;

export const reconciledParam = (filter: ReconciledFilter | undefined) =>
  filter === "reconciled" ? true : filter === "unreconciled" ? false : undefined;

export const reconciledLabel = (reconciled: boolean | null | undefined) =>
  reconciled ? "Reconciled" : "Not reconciled";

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
  if (reconciled || status?.state === "reconciled") return "Reconciled";
  if (status?.state === "waiting") return `Waiting for statement (closes ~${statementDay(status.expectedClosing)})`;
  return "Not reconciled";
};

/** The line under it in an entry's detail, when there's more to say. */
export const statementStatusDetail = (status: StatementStatus | null | undefined) =>
  status?.state === "missing"
    ? `Not on the statement closing ${statementDay(status.statementClosing)}, which covers its date`
    : null;

/** Assistant entries wait for review; everything else is saved as reviewed. */
export const REVIEW_STATUSES = ["to_review", "reviewed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** Filter values for the review state; "all" sends no filter. */
export type ReviewFilter = "all" | ReviewStatus;

export const reviewStatusParam = (filter: string | undefined): ReviewStatus | undefined =>
  filter === "to_review" || filter === "reviewed" ? filter : undefined;

export const REVIEW_REASON_LABELS: Record<string, string> = {
  no_rule_matched: "No rule matched",
  assistant_category: "Assistant's category",
  new_account: "New account",
  possible_duplicate: "Possible duplicate",
  question: "Question",
  low_confidence: "Unsure",
  unknown_account: "Unknown account",
  rule_undone: "Rule undone",
  sgd_amount: "SGD amount",
  message_changed: "Message changed",
  instruction_pending: "Instruction not applied",
};

export const reviewReasonLabel = (reason: string) => REVIEW_REASON_LABELS[reason] ?? reason;

export const reviewReasonsText = (reasons: string[] | null | undefined) =>
  (reasons ?? []).map(reviewReasonLabel).join(" · ");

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
