/** Fortuna's bank email reader (data-service /api/agent/email), as the apps get it. */

export type EmailTemplateStatus = "candidate" | "active" | "broken" | "retired" | "rejected";

export type EmailTemplateRow = {
  id: string;
  bank: string;
  kind: string;
  senders: string[];
  status: EmailTemplateStatus;
  origin: "seed" | "ai";
  /** Readings the AI and the template agreed on. */
  samples: number;
  disagreements: number;
  /** Emails it read in code. */
  matches: number;
  trusted: boolean;
  /** Reviewed entries without and with a correction. */
  clean: number;
  corrected: number;
  lastMatchedAt: string | null;
  promotedAt: string | null;
  brokenAt: string | null;
  retiredAt: string | null;
  replacesId: string | null;
  note: string | null;
  createdAt: string;
};

export type EmailAiExtraction = {
  id: string;
  receivedAt: string;
  sender: string;
  subject: string | null;
  status: string;
  reason: string | null;
  facts: { date?: string; amount?: number; currency?: string; merchant?: string; direction?: "in" | "out"; last4?: string | null } | null;
  transactionId: string | null;
  provider: string | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  ms: number | null;
};

export type MailboxCheck = { status: "ok" | "mismatch" | "unverified"; detail: string; address: string; checkedAt: string };

export type EmailReaderStatus = {
  connection: { connected: boolean; address: string | null; checkedAt: string | null };
  paused: boolean;
  running: boolean;
  lastCheckAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastRun: (Record<string, number> & { at?: string }) | null;
  mailboxCheck: MailboxCheck | null;
  waitingForAi: number;
  templates: EmailTemplateRow[];
  senders: {
    approved: Array<{ sender: string; enabled: boolean; channel: string; sourceId: string; account: string; accountId: string; card: string | null }>;
    ignored: string[];
  };
  recentAi: EmailAiExtraction[];
  aiLast30Days: { calls: number; inputTokens: number; outputTokens: number; costUsd: number };
};

export const TEMPLATE_STATUS_LABEL: Record<EmailTemplateStatus, string> = {
  active: "Active",
  candidate: "Learning",
  broken: "Broken",
  retired: "Retired",
  rejected: "Rejected",
};

/** "card_purchase" → "Card purchase". */
export const kindLabel = (kind: string) => {
  const text = kind.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** What the template's record says, in a few words. */
export function templateRecord(template: EmailTemplateRow, promoteAfter = 3) {
  if (template.status === "candidate") return `${template.samples} of ${promoteAfter} readings agree`;
  const parts = [`${template.matches} read`];
  if (template.clean || template.corrected)
    parts.push(`${template.clean} reviewed clean${template.corrected ? `, ${template.corrected} corrected` : ""}`);
  if (template.status === "active") parts.push(template.trusted ? "trusted" : "entries checked");
  return parts.join(" · ");
}

/** "US$0.0123", or the plan for a provider that doesn't charge per call. */
export const aiCostText = (cost: number | null, provider: string | null) =>
  cost == null ? (provider === "codex" ? "in your ChatGPT plan" : "—") : `US$${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
