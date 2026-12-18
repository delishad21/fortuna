/** Every scope an API token can hold (mobile sessions hold "mobile:session" instead). */
export const API_TOKEN_SCOPES = [
  "statements:write",
  "drafts:read",
  "drafts:write",
  "classification:write",
  "trips:read",
  "trips:write",
  "rules:read",
  "rules:write",
  "imports:commit",
  "parser:develop",
  "parser:approve",
  "accounts:read",
  "accounts:write",
  "analytics:read",
  "transactions:write",
  "transactions:review",
  "instructions:read",
  "instructions:write",
] as const;

export type ApiTokenScope = (typeof API_TOKEN_SCOPES)[number];

export const DEFAULT_HERMES_SCOPES: ApiTokenScope[] = [
  "statements:write",
  "drafts:read",
  "drafts:write",
  "classification:write",
  "trips:read",
  // Stages trip spreadsheets and proposes trip changes; the user approves each in Fortuna.
  "trips:write",
  "rules:read",
  "accounts:read",
  "accounts:write",
  "instructions:read",
  // Answers "how much did I spend on …" (spending_summary) and searches the ledger (find_transactions).
  "analytics:read",
];

/** The scope a phone's sign-in holds; such tokens are listed as signed-in phones, not API tokens. */
export const MOBILE_SESSION_SCOPE = "mobile:session";

export const isPhoneSession = (token: { scopes: readonly string[] }) => token.scopes.includes(MOBILE_SESSION_SCOPE);

/** One scope in plain words, for the Advanced list. */
export const SCOPE_LABELS: Record<ApiTokenScope, string> = {
  "statements:write": "Upload statements",
  "drafts:read": "See staged imports",
  "drafts:write": "Stage and edit imports",
  "classification:write": "Suggest categories on staged imports",
  "imports:commit": "Commit staged imports",
  "transactions:write": "Add entries",
  "transactions:review": "Review and correct entries",
  "accounts:read": "See accounts and cards",
  "accounts:write": "Add and change accounts and cards",
  "rules:read": "See rules",
  "rules:write": "Add and change rules",
  "instructions:read": "See classification instructions",
  "instructions:write": "Change classification instructions",
  "trips:read": "See trips",
  "trips:write": "Propose trip changes",
  "analytics:read": "See spending totals",
  "parser:develop": "Build statement parsers",
  "parser:approve": "Approve statement parsers",
};

/** The scopes grouped the way the token form shows them. */
export const SCOPE_GROUPS: { key: string; label: string; hint: string; scopes: ApiTokenScope[] }[] = [
  { key: "entries", label: "Entries", hint: "Add entries and review them", scopes: ["transactions:write", "transactions:review"] },
  {
    key: "statements",
    label: "Statements",
    hint: "Upload statements, stage and commit imports",
    scopes: ["statements:write", "drafts:read", "drafts:write", "classification:write", "imports:commit"],
  },
  { key: "accounts", label: "Accounts & cards", hint: "See and add accounts and cards", scopes: ["accounts:read", "accounts:write"] },
  {
    key: "rules",
    label: "Rules & instructions",
    hint: "See and change rules and classification instructions",
    scopes: ["rules:read", "rules:write", "instructions:read", "instructions:write"],
  },
  { key: "trips", label: "Trips", hint: "See trips and propose changes", scopes: ["trips:read", "trips:write"] },
  { key: "analytics", label: "Spending totals", hint: "Read totals and analytics", scopes: ["analytics:read"] },
  { key: "parsers", label: "Statement parsers", hint: "Build and approve parsers for new banks", scopes: ["parser:develop", "parser:approve"] },
];

/** Whether a group is fully, partly or not at all in the selection. */
export function scopeGroupState(group: { scopes: readonly string[] }, selected: readonly string[]): "all" | "some" | "none" {
  const held = group.scopes.filter((scope) => selected.includes(scope)).length;
  return held === 0 ? "none" : held === group.scopes.length ? "all" : "some";
}

/** Turns a whole group on or off, keeping the rest of the selection in its usual order. */
export function toggleScopeGroup(group: { scopes: readonly string[] }, selected: readonly string[], on: boolean): ApiTokenScope[] {
  const next = new Set(selected);
  for (const scope of group.scopes) {
    if (on) next.add(scope);
    else next.delete(scope);
  }
  return API_TOKEN_SCOPES.filter((scope) => next.has(scope));
}

/** A token's scopes as the group names it covers, e.g. "Entries, Statements (some)". */
export function scopeSummary(scopes: readonly string[]): string {
  const parts = SCOPE_GROUPS.flatMap((group) => {
    const state = scopeGroupState(group, scopes);
    return state === "none" ? [] : [state === "all" ? group.label : `${group.label} (some)`];
  });
  return parts.length ? parts.join(", ") : "No access";
}
