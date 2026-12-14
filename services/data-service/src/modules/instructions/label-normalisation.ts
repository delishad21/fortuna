// Labels an instruction names, kept to its wording. Entries labelled before
// the instruction decided them drifted ("Bus/MRT (Johan)", "MRT/BUS (Johan) "
// for the instruction's "MRT/Bus (Johan)"). This plans putting them back to
// the instruction's wording, reversibly, and never touches a label the user
// set by hand (scripts/normalise-instruction-labels.ts runs it).

/** The labels an instruction quotes: “MRT/Bus (Johan)” or "MRT/Bus (Johan)". */
export function quotedLabels(text: string) {
  return [...new Set([...text.matchAll(/[“"]([^”"\n]{1,200})[”"]/g)].map((match) => match[1].trim()).filter(Boolean))];
}

/**
 * The same label written differently: case, spacing, and the order of the
 * words around a slash ("Bus/MRT" and "MRT/Bus") don't count.
 */
export function labelKey(label: string) {
  const flat = label.toLowerCase().replace(/\s+/g, " ").trim();
  const open = flat.indexOf("(");
  const head = open < 0 ? flat : flat.slice(0, open);
  const tail = open < 0 ? "" : flat.slice(open).replace(/\s+/g, "");
  const words = head
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
    .sort();
  return `${words.join("/")}${tail}`;
}

/** The instruction's wording for a label, when it is a variant of one; null when it's exact or unrelated. */
export function wordingFor(label: string | null, wanted: string[]) {
  if (!label) return null;
  const key = labelKey(label);
  const match = wanted.find((item) => labelKey(item) === key);
  return match && match !== label ? match : null;
}

/** Tools by which Fortuna (or an assistant), not a person, wrote an entry's label. */
const MACHINE_TOOLS = new Set(["create_transaction", "update_transaction", "reclassify_transaction"]);

export type LabelOrigin =
  /** Fortuna's classification or an assistant's write set it: safe to normalise. */
  | "fortuna"
  /** Recorded as the user's edit (metadata.userEdits, or a review correction). */
  | "edited_by_hand"
  /**
   * Set outside the audit trail (the web or phone app, which recorded hand
   * edits only from 14 Dec 2026) or through a review tool, which may be the
   * user tapping twee's card: probably by hand, so left unless asked.
   */
  | "unattributed";

export interface AuditStep {
  toolName: string;
  beforeLabel: string | null | undefined;
  afterLabel: string | null | undefined;
  /** The event's after value had a label field at all. */
  hasLabel: boolean;
}

/** Who set the entry's current label, from its metadata and its audit events (oldest first). */
export function labelOrigin(entry: { label: string | null; metadata: unknown }, audits: AuditStep[]): LabelOrigin {
  const metadata = (entry.metadata ?? {}) as Record<string, any>;
  const edits = Array.isArray(metadata.userEdits?.fields) ? (metadata.userEdits.fields as unknown[]) : [];
  if (edits.includes("label") || metadata.classification?.decidedBy === "correction") return "edited_by_hand";
  let last: AuditStep | null = null;
  for (const step of audits) {
    if (!step.hasLabel) continue;
    if (step.toolName === "create_transaction" || (step.beforeLabel ?? null) !== (step.afterLabel ?? null)) last = step;
  }
  if (!last || (last.afterLabel ?? null) !== entry.label) return "unattributed";
  return MACHINE_TOOLS.has(last.toolName) ? "fortuna" : "unattributed";
}

export interface LabelChange {
  id: string;
  date: string;
  description: string;
  entrySource: string;
  from: string;
  to: string;
  origin: LabelOrigin;
}

/** What a run would change: only Fortuna's own labels, unless unattributed ones are asked for too. */
export function changesToApply(changes: LabelChange[], includeUnattributed: boolean) {
  return changes.filter((change) => change.origin === "fortuna" || (includeUnattributed && change.origin === "unattributed"));
}
