/**
 * One word for each thing, on web and mobile. A screen that names a page, a
 * tab, a review action, an export or an entry's type takes the words from
 * here, so the two apps can't drift apart again.
 */

/** Pages, as the web sidebar, the web top bar and the phone's tabs and headers name them. */
export const PAGES = {
  dashboard: "Dashboard",
  imports: "Imports",
  transactions: "Transactions",
  review: "To review",
  trips: "Trips",
  analytics: "Analytics",
  reimbursements: "Reimbursements",
  chat: "Chat",
  settings: "Settings",
} as const;

/** An entry's review state, and what you do about it. */
export const REVIEW = {
  toReview: "To review",
  reviewed: "Reviewed",
  all: "All",
  /** After a count: "12 waiting for review". */
  waiting: "waiting for review",
  markReviewed: "Mark reviewed",
  markedReviewed: "Marked reviewed",
  markAllReviewed: "Mark all reviewed",
  nothingWaiting: "Nothing waiting for review",
  allCaughtUp: "All caught up",
  /** To review's filter for the entries that need a decision. */
  needsYou: "Needs you",
} as const;

/** "+$12.40 waiting for review" next to a total that leaves those entries out ("+$12.40 waiting" where space is short). */
export const waitingForReview = (amount: string, short = false) => `+${amount} ${short ? "waiting" : REVIEW.waiting}`;

/** "12 entries waiting for review". */
export const entriesWaiting = (count: number) => `${entryCount(count)} ${REVIEW.waiting}`;

/** "+$42.00 in 3 entries waiting for review": what reviewing them would add to a total. */
export const amountInEntriesWaiting = (amount: string, count: number) => `+${amount} in ${entriesWaiting(count)}`;

/** "1 entry" / "12 entries". */
export const entryCount = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

/** Where an entry stands against its account's statements. */
export const STATEMENT = {
  waiting: "Waiting for statement",
  missing: "Not on its statement",
  reconciled: "Reconciled",
  notReconciled: "Not reconciled",
} as const;

/** An entry's type (its linkage, in the data): what it is besides its category. */
export const ENTRY_TYPE = {
  field: "Type",
  none: "None",
  internal: "Internal",
  reimbursement: "Reimbursement",
  reimbursed: "Reimbursed",
  markInternal: "Mark as Internal",
  markReimbursement: "Mark as Reimbursement",
  /** The type control's first choice: an ordinary entry, by its direction. */
  expense: "Expense",
  income: "Income",
  reimbursable: "Reimbursable…",
  reimbursedBy: "Reimbursed by…",
} as const;

/** An open entry's sections, in this order on every screen of both apps. */
export const ENTRY_DETAILS = {
  attention: "Needs attention",
  details: "Details",
  type: ENTRY_TYPE.field,
  classified: "How it was classified",
  statementData: "Statement data",
} as const;

export const entryTypeLabel = (type: string | null | undefined) =>
  type === "internal" || type === "reimbursement" || type === "reimbursed" ? ENTRY_TYPE[type] : ENTRY_TYPE.none;

/** Exports. The phone hands the file to the share sheet, but it's still an export. */
export const EXPORT = {
  csv: "Export CSV",
  filteredCsv: "Export filtered CSV",
} as const;

/** Tabs that exist on both apps. */
export const TABS = {
  analytics: { reports: "Reports", month: "Month insights" },
  imports: { import: "Import", staged: "Staged", history: "Imported history", statements: "Statements" },
  review: { entries: "Entries", staged: "Staged imports" },
  dashboard: { month: "This month", statements: "Statements", overview: "Overview" },
  trip: { overview: "Overview", transactions: "Transactions", funding: "Funding", wallets: "Wallets", people: "People", details: "Details" },
} as const;

/** "Staged (2)", or plain "Staged" while it's loading or when there are none. */
export const withCount = (label: string, count: number | null | undefined) => (count ? `${label} (${count})` : label);

/** Settings › Rules & AI: what Fortuna classifies with, in the order it tries them. */
export const RULES = {
  section: "Rules & AI",
  instructions: "Your instructions",
  rules: "Rules",
  rule: "Rule",
  newRules: "New rules from the assistant",
  learned: "Learned from your history",
  aiProvider: "AI provider",
} as const;

/** The Reimbursements page's parts, on both apps. */
export const REIMBURSEMENTS = {
  owed: "Owed to you",
  /** Reimbursements (money in) not yet linked to what they pay back. */
  unmatched: "Money in not yet matched",
  suggested: "Suggested matches",
  /** Owed items with no one in Owed by (listed last). */
  unassigned: "Not assigned",
  /** Who owes a reimbursable expense, by name (optional). */
  owedBy: "Owed by",
  /** Sets who owes the items picked, or an unassigned item. */
  assign: "Assign…",
  /** Renames a person in Owed by on every entry they owe (merging into a name in use). */
  rename: "Rename…",
  /** The muted hint beside an optional field. */
  optional: "Optional",
  resolved: "Resolved manually",
  /** Records that a person paid back their share (an incoming entry linked to it). */
  paidBack: "Paid back",
} as const;

/** A trip's spending highlights, by the key the trip analytics returns. */
export const TRIP_HIGHLIGHTS = {
  flights: "Flights",
  accommodations: "Accommodation",
  attractions: "Attractions",
} as const;

/** Empty states that both apps show. */
export const EMPTY = {
  staged: {
    title: "No staged imports",
    message: "Statements you upload, and imports prepared in chat, wait here until you commit them.",
    action: "Upload a statement",
  },
  trips: {
    title: "No trips yet",
    message: "A trip keeps a holiday's spending, wallets and shared costs together.",
    action: "New trip",
  },
  reimbursements: "Nothing outstanding",
  transactions: {
    title: "No transactions yet",
    message: "Import a statement to get started.",
    filtered: "No transactions match these filters.",
  },
} as const;
