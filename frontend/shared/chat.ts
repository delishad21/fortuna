/** Public chat wire types shared by Next and Expo. Contains no server dependencies. */
import { formatDay, formatMonthShort } from "./dates";
import { proposalState } from "./proposals";
import type { RepaymentsBlock } from "./repayments";
export type Block =
  | { type: "review"; id: string; title: string }
  | { type: "text"; text: string }
  | {
      type: "attachment";
      id: string;
      filename: string;
      mediaType?: "image" | "statement";
    }
  | {
      type: "link";
      kind: "draft" | "transaction" | "proposal";
      id: string;
      label: string;
    }
  | { type: "data"; title: string; data: any }
  | { type: "activity"; steps: Array<{ name: string; ok: boolean }> }
  | {
      type: "memory";
      id: string;
      content: string;
      action: "saved" | "forgotten";
    }
  | RepaymentsBlock
  | ComponentBlock;
export type ComponentRow = {
  id: string;
  date: string;
  description: string;
  label: string | null;
  amountIn: string | null;
  amountOut: string | null;
  currency: string | null;
  accountIdentifier: string | null;
  category: { id: string; name: string; color?: string | null } | null;
  linkage: any;
  /** Marked as owed back, who owes it, and closed by hand; as on the transactions page. */
  reimbursable?: boolean;
  reimbursableOwedBy?: string | null;
  reimbursementResolvedAt?: string | null;
};
type Totals = { expense: string; income: string; net: string; count: number };
/** Rich components chosen by the assistant. Amounts are decimal strings; currencies are never mixed. */
export type ComponentBlock =
  | {
      type: "component";
      component: "transaction_list";
      title: string;
      query: Record<string, unknown>;
      total: number;
      rows: ComponentRow[];
      /** Friendly account names by identifier, for display. */
      accountLabels?: Record<string, string>;
    }
  | {
      type: "component";
      component: "summary_tiles";
      title: string;
      query: Record<string, unknown>;
      previousRange?: { dateFrom: string; dateTo: string };
      currencies: Array<{ currency: string; previous?: Totals } & Totals>;
    }
  | {
      type: "component";
      component: "breakdown";
      title: string;
      query: Record<string, unknown>;
      groupBy: "category" | "merchant" | "account";
      series: Array<{
        currency: string;
        total: string;
        items: Array<{
          name: string;
          amount: string;
          count: number;
          color?: string;
          other?: boolean;
        }>;
      }>;
    }
  | {
      type: "component";
      component: "comparison";
      title: string;
      metric: "expense" | "income" | "net";
      series: Array<{ label: string; query: Record<string, unknown> }>;
      currencies: Array<{
        currency: string;
        totals: string[];
        difference: string | null;
      }>;
      months?: Array<{
        period: string;
        currency: string;
        values: string[];
        difference: string | null;
        cumulative: string | null;
      }>;
    }
  | {
      type: "component";
      component: "trend";
      title: string;
      query: Record<string, unknown>;
      interval: "day" | "week" | "month";
      series: Array<{
        currency: string;
        points: Array<{ period: string; expense: string; income: string }>;
      }>;
    };
/** A file attached to the message being composed. */
export type PendingAttachment = {
  attachmentId: string;
  filename: string;
  kind: "image" | "statement";
  preview?: string;
};
export const IMAGE_UPLOAD_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];
export const IMAGE_UPLOAD_BYTES = 10 * 1024 * 1024;
export const attachmentContentPath = (id: string) =>
  `/api/chat/attachments/${encodeURIComponent(id)}/content`;
export const TRANSACTION_PAGE_SIZE = 50;
export const fetchTransactionPage = (
  request: ChatRequest,
  query: Record<string, unknown>,
  offset: number,
) =>
  request<{ rows: ComponentRow[]; total: number }>("/components/transactions", {
    method: "POST",
    body: { query, offset, limit: TRANSACTION_PAGE_SIZE },
  });
export const formatMoney = (amount: string | number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).format(Number(amount));
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`;
  }
};
/** "+12% vs previous period", or null when there is no meaningful baseline. */
export const changeLabel = (current: string, previous?: string) => {
  if (previous === undefined || Number(previous) === 0) return null;
  const change =
    (Number(current) - Number(previous)) / Math.abs(Number(previous));
  return `${change >= 0 ? "+" : "−"}${Math.abs(change * 100).toFixed(0)}% vs previous period`;
};
export const periodLabel = (
  period: string,
  interval: "day" | "week" | "month",
) =>
  interval === "month"
    ? formatMonthShort(period)
    : (interval === "week" ? "Wk " : "") + formatDay(period, false);
export const groupLabel = {
  category: "Category",
  merchant: "Merchant",
  account: "Account",
};
export type Proposal = {
  id: string;
  kind: string;
  status: string;
  preview: any;
  expiresAt: string;
};
export type RunReview = {
  id: string;
  title: string;
  status: string;
  version?: number;
  /** Set when the user cancelled it. */
  decidedAt?: string | null;
};
export type Run = {
  id: string;
  status: string;
  error?: string | null;
  proposals: Proposal[];
  reviews?: RunReview[];
};
/** A message waiting for the conversation's current reply to finish. */
export type QueuedMessage = {
  id: string;
  /** "message" from the user, or "continuation" after an approval. */
  kind: string;
  text: string;
  attachmentIds: string[];
  reviewId: string | null;
  reviewTitle: string | null;
  /** "queued", or "failed" when it couldn't start; `error` says why. */
  status: string;
  error: string | null;
};
export type Conversation = {
  id: string;
  title: string;
  messages: Array<{ id: string; role: string; blocks: Block[] }>;
  runs: Run[];
  queue?: QueuedMessage[];
  attachments: Array<{
    id: string;
    statementFile: {
      filename: string;
      expiresAt: string;
      deletedAt: string | null;
    };
  }>;
};
export type ConversationSummary = {
  id: string;
  title: string;
  updatedAt: string;
};
export type Connection = {
  provider: "codex" | "openrouter";
  selected: boolean;
  status: string;
  keyHint: string | null;
  /** What the provider's next messages use; the default until one is chosen. */
  model: string;
  effort: string | null;
};
/** A model the connected account offers, with the reasoning efforts it supports. */
export type CatalogModel = {
  id: string;
  name: string;
  efforts: string[];
  defaultEffort: string | null;
};
const EFFORT_NAMES: Record<string, string> = { xhigh: "Extra high" };
export const effortLabel = (effort: string) =>
  EFFORT_NAMES[effort] || effort.charAt(0).toUpperCase() + effort.slice(1);
/** "GPT-6-Luna · Max reasoning", using the catalog's name once it is loaded. */
export function modelLabel(
  choice: { model: string; effort: string | null },
  catalog: CatalogModel[] = [],
) {
  const name = catalog.find((m) => m.id === choice.model)?.name || choice.model;
  return choice.effort ? `${name} · ${effortLabel(choice.effort)} reasoning` : name;
}
/** The effort to keep when switching model: the current one if offered, else the model's default. */
export function effortFor(model: CatalogModel | undefined, current: string | null) {
  if (!model?.efforts.length) return null;
  if (current && model.efforts.includes(current)) return current;
  return model.defaultEffort && model.efforts.includes(model.defaultEffort)
    ? model.defaultEffort
    : model.efforts[0];
}
/** Gmail for PayLah alerts. The app password is never sent back. */
export type MailConnection = {
  connected: boolean;
  provider: "gmail";
  address: string | null;
  checkedAt: string | null;
};
export type DeviceLogin = {
  loginId: string;
  verificationUrl: string;
  userCode: string;
  expiresAt: string;
  status: string;
};
export type ChatEvent = {
  sequence: number;
  payload: {
    type: string;
    text?: string;
    name?: string;
    result?: { blocks: Block[] };
  };
};
export type Stream = {
  cursor: number;
  text: string;
  activity: string;
  /** Tool steps so far in this run, in order. */
  steps: Array<{ name: string; done: boolean }>;
  blocks: Block[];
  pending: ChatEvent[];
  /** The run is waiting for the assistant to finish replying in another conversation. */
  queued?: boolean;
};
/** Shown while a run waits behind replies in other conversations. */
export const QUEUED_TEXT = "Queued: waiting for another chat to finish";
/** Shown in the composer while a reply runs: sending now queues the message. */
export const QUEUE_HINT = "Will send after the current reply";
/** What sending a message returns: the run it started, or its place in the queue. */
export type SendResult = {
  runId?: string;
  queued?: boolean;
  queuedId?: string;
  position?: number;
};
/** Each waiting message with its marker: "Queued (n)" in order, or why it wasn't sent. */
export function queueItems(conversation: Conversation | null) {
  let position = 0;
  return (conversation?.queue || []).map((item) => ({
    item,
    position: item.status === "queued" ? ++position : null,
    marker:
      item.status === "failed"
        ? "Not sent"
        : item.kind === "continuation"
          ? `Queued (${position}) · Fortuna continues after your approval`
          : `Queued (${position})`,
    editable: item.kind === "message",
  }));
}
/** Messages still waiting their turn (not the ones that failed to start). */
export const queuedCount = (conversation: Conversation | null) =>
  (conversation?.queue || []).filter((q) => q.status === "queued").length;
/** The filenames of a queued message's attachments, from the conversation's uploads. */
export const queuedFiles = (
  conversation: Conversation | null,
  item: QueuedMessage,
) =>
  item.attachmentIds.map((id) => ({
    id,
    filename:
      conversation?.attachments.find((a) => a.id === id)?.statementFile
        .filename || "Attachment",
  }));
/** Rows of a review that changed while it waited in the queue, as stored on the sent message. */
export const changedWhileQueued = (data: any) =>
  (Array.isArray(data?.changedSinceQueued) ? data.changedSinceQueued : []) as Array<{
    rowId: string;
    description: string;
    reason: string;
  }>;
/** Applies one poll of a run's events, including whether it is still waiting its turn. */
export const applyRunEvents = (
  state: Stream,
  result: { events: ChatEvent[]; queued?: boolean },
): Stream => ({
  ...mergeEvents(state, result.events),
  queued: !!result.queued,
});
/** Plain-language names for the assistant's tool steps. */
export const STEP_LABELS: Record<string, string> = {
  get_context: "Loaded accounts and categories",
  spending_summary: "Calculated totals",
  find_transactions: "Searched transactions",
  show_component: "Prepared a view",
  propose_transaction_edits: "Prepared changes for approval",
  propose_action: "Prepared a change for approval",
  request_transaction_review: "Opened a review",
  read_attachment: "Read an attachment",
  stage_rows: "Staged transactions",
  inspect_statement: "Read a statement",
  stage_statement: "Staged a statement",
  list_parsers: "Checked available parsers",
  parser_step: "Worked on a parser",
  list_staged_imports: "Checked staged imports",
  inspect_staged_import: "Inspected a staged import",
  assign_draft_account: "Assigned an account",
  suggest_draft_labels: "Suggested labels",
  remember: "Saved a note",
  forget: "Removed a note",
  get_reimbursements: "Checked who owes what",
  propose_reimbursable: "Prepared what to mark as owed",
  propose_repayment_change: "Prepared repayment changes",
  get_reimbursement_candidates: "Looked for expenses to link",
  record_repayments: "Read the repayments",
  find_similar_transactions: "Looked at similar entries",
  get_classification_guide: "Read the classification guide",
};
export const stepLabel = (name: string) =>
  STEP_LABELS[name] ||
  name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
/** What a running reply is doing now: its open tool step, writing, or thinking. */
export function workingOn(stream: Stream) {
  const current = [...stream.steps].reverse().find((s) => !s.done);
  return current
    ? stepLabel(current.name)
    : stream.text
      ? "Writing a reply"
      : "Thinking";
}
export const emptyStream = (): Stream => ({
  cursor: 0,
  text: "",
  activity: "Waiting for the assistant",
  steps: [],
  blocks: [],
  pending: [],
});
export function mergeEvents(state: Stream, events: ChatEvent[]): Stream {
  const next = {
    ...state,
    pending: [...state.pending, ...events]
      .filter((e) => e.sequence > state.cursor)
      .sort((a, b) => a.sequence - b.sequence),
    blocks: [...state.blocks],
    steps: [...state.steps],
  };
  while (next.pending.length) {
    const event = next.pending[0];
    if (event.sequence <= next.cursor) {
      next.pending.shift();
      continue;
    }
    if (event.sequence !== next.cursor + 1) break;
    next.pending.shift();
    next.cursor = event.sequence;
    const p = event.payload;
    if (p.type === "reset") {
      next.text = "";
      next.blocks = [];
      next.steps = [];
    }
    if (p.type === "text_delta") next.text += p.text || "";
    if (p.type === "tool_call") {
      next.activity = (p.name || "Working").replace(/_/g, " ");
      next.steps.push({ name: p.name || "working", done: false });
    }
    if (p.type === "tool_result") {
      next.blocks.push(...(p.result?.blocks || []));
      const open =
        next.steps.find((s) => !s.done && s.name === p.name) ||
        next.steps.find((s) => !s.done);
      if (open) open.done = true;
    }
  }
  return next;
}
export const activeRun = (run?: Run) =>
  !!run && ["queued", "running", "awaiting_confirmation"].includes(run.status);
export const changedFields = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) =>
  Array.from(new Set([...Object.keys(before), ...Object.keys(after)])).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
export const fieldLabel = (key: string) =>
  key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
export const displayValue = (value: unknown): string =>
  value === null || value === undefined
    ? "None"
    : typeof value === "object"
      ? JSON.stringify(value, null, 2)
      : String(value);
export type ChatRequest = <T = any>(
  path: string,
  options?: { method?: string; body?: unknown; signal?: AbortSignal },
) => Promise<T>;
export function createChatRequest(
  base: string,
  token?: string,
  onUnauthorized?: () => void,
): ChatRequest {
  return async <T>(
    path: string,
    options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ) => {
    const form =
      typeof FormData !== "undefined" && options.body instanceof FormData;
    const response = await fetch(`${base}/api/chat${path}`, {
      method: options.method || "GET",
      credentials: token ? "omit" : "same-origin",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(!form && options.body !== undefined
          ? { "Content-Type": "application/json" }
          : {}),
      },
      body:
        options.body === undefined
          ? undefined
          : form
            ? (options.body as FormData)
            : JSON.stringify(options.body),
      signal: options.signal,
    });
    const value = await response
      .json()
      .catch(() => ({ error: "The server returned an unreadable response" }));
    if (response.status === 401) onUnauthorized?.();
    if (!response.ok)
      throw new Error(value.error || "Unable to connect to Fortuna");
    return value as T;
  };
}

export type ReviewRow = {
  id: string;
  version: number;
  source: { transactionId?: string; draftId?: string; rowId?: string };
  original: Record<string, any>;
  value: Record<string, any>;
  /** Why the assistant pre-filled this row and how sure it is (0–1). */
  suggestion?: { reason?: string; confidence?: number };
};
/** Rows the assistant is unsure about are shown to the user first. */
export const UNSURE_CONFIDENCE = 0.7;
export const isUnsure = (row: ReviewRow) =>
  row.suggestion?.confidence !== undefined &&
  row.suggestion.confidence < UNSURE_CONFIDENCE;
export type ReviewCategory = { id: string; name: string; color?: string | null };
export type TransactionReview = {
  id: string;
  conversationId: string;
  title: string;
  instructions: string;
  status: string;
  version: number;
  decidedAt?: string | null;
  rows: ReviewRow[];
  categories: ReviewCategory[];
  accounts: {
    id: string;
    accountIdentifier: string;
    label?: string | null;
    color?: string | null;
  }[];
};
/** What in this conversation still waits for the user, oldest first. */
export function waitingForUser(
  conversation: Conversation | null,
  now = new Date(),
) {
  const runs = [...(conversation?.runs || [])].reverse();
  return {
    proposals: runs
      .flatMap((r) => r.proposals)
      .filter((p) => proposalState(p, now).pending),
    reviews: runs
      .flatMap((r) => r.reviews || [])
      .filter((r) => r.status === "pending"),
  };
}
/** The ids of everything in `waitingForUser`, to tell when something new arrives. */
export const waitingIds = (waiting: ReturnType<typeof waitingForUser>) => [
  ...waiting.proposals.map((p) => p.id),
  ...waiting.reviews.map((r) => r.id),
];
/** Closes a review without applying its suggestions; `version` must be current. */
export const cancelReview = (
  request: ChatRequest,
  review: { id: string; version: number },
) =>
  request<TransactionReview>(
    `/reviews/${encodeURIComponent(review.id)}/cancel`,
    { method: "POST", body: { version: review.version } },
  );
export const generatingRun = (run?: Run) =>
  !!run && ["queued", "running"].includes(run.status);

export * from "./proposals";

export * from "./accounts";

export * from "./repayments";

export * from "./reimbursementProposals";
