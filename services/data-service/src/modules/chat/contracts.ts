import { z } from "zod";
export type ChatContext = {
  userId: string;
  runId: string;
  conversationId: string;
};
export type ProviderChoice = "codex" | "openrouter";
export type RunStatus =
  | "queued"
  | "running"
  | "awaiting_confirmation"
  | "completed"
  | "failed"
  | "cancelled";
export const CHAT_LIMITS = {
  /** Runs one user may have queued or running at once, across conversations; one per conversation. */
  activeRunsPerUser: 3,
  /** Messages that may wait in one conversation's queue for its current reply to finish. */
  queuedPerConversation: 10,
  modelTurns: 12,
  toolCalls: 40,
  /** The last calls of the budget only go to write tools, so a run can still save what it found. */
  toolCallsReservedForWrites: 4,
  /** Refused calls a run may make before it is stopped. */
  refusedToolCalls: 10,
  /** Hard cap on one run; long multi-step tasks at high reasoning effort need room. */
  runMilliseconds: 45 * 60 * 1000,
  /** A run that makes no progress (no model output or tool activity) for this long is stopped. */
  idleMilliseconds: 10 * 60 * 1000,
  eventsPerPage: 100,
  messageCharacters: 16000,
  attachmentCount: 5,
  fileBytes: 25 * 1024 * 1024,
  imageBytes: 10 * 1024 * 1024,
  modelImages: 8,
  bulkTargets: 100,
} as const;
/** Refusal when a conversation already has a reply queued or running. */
export const CONVERSATION_BUSY =
  "This conversation is still replying: wait or press Stop";
export const idSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
export const submitMessageSchema = z
  .object({
    text: z.string().trim().max(CHAT_LIMITS.messageCharacters),
    idempotencyKey: idSchema,
    reviewId: idSchema.optional(),
    reviewVersion: z.number().int().positive().optional(),
    attachmentIds: z
      .array(idSchema)
      .max(CHAT_LIMITS.attachmentCount)
      .default([]),
  })
  .strict()
  .refine(
    (v) => v.text.length > 0 || v.attachmentIds.length > 0,
    "Write a message or attach a statement",
  )
  .refine(
    (v) => new Set(v.attachmentIds).size === v.attachmentIds.length,
    "Attachments must be unique",
  );
/** Changes to a message waiting in a conversation's queue. */
export const queuedEditSchema = z
  .object({
    text: z.string().trim().max(CHAT_LIMITS.messageCharacters),
    attachmentIds: z
      .array(idSchema)
      .max(CHAT_LIMITS.attachmentCount)
      .default([]),
  })
  .strict()
  .refine(
    (v) => new Set(v.attachmentIds).size === v.attachmentIds.length,
    "Attachments must be unique",
  );
/** Stopping a reply keeps or clears the messages queued behind it. */
export const cancelSchema = z
  .object({ queue: z.enum(["keep", "clear"]).default("keep") })
  .strict();
export const decisionSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    duplicateOverride: z.boolean().default(false),
    /** The user's changes to a proposal that takes them (record_repayments: a choice per row). */
    edits: z.object({ choices: z.array(z.unknown()).max(30) }).strict().optional(),
  })
  .strict();
export const providerSchema = z.enum(["codex", "openrouter"]);
export const connectionSchema = z
  .object({
    provider: providerSchema,
    key: z.string().min(1).max(4096).optional(),
  })
  .strict();
export type MessageInput = z.infer<typeof submitMessageSchema>;
/** Title of the user-message block that carries a submitted review's rows. */
export const SUBMITTED_REVIEW_TITLE = "Submitted transaction review";
export type ResultBlock =
  | { type: "review"; id: string; title: string }
  | { type: "text"; text: string }
  | {
      type: "link";
      kind: "transaction" | "draft" | "proposal";
      id: string;
      label: string;
    }
  | { type: "data"; title: string; data: unknown }
  | {
      type: "activity";
      steps: Array<{ name: string; ok: boolean }>;
    }
  | {
      /** Repayments recorded from a screenshot (record_repayments), with Undo; undone once removed. */
      type: "repayments";
      batchId: string;
      account: string;
      entries: unknown[];
      skipped: number;
      undone?: boolean;
    }
  | {
      type: "memory";
      id: string;
      content: string;
      action: "saved" | "forgotten";
    }
  | ComponentBlock;
type ComponentQuery = Record<string, unknown>;
/** Rich display blocks. Amounts are decimal strings; currencies are never mixed or converted. */
export type ComponentBlock =
  | {
      type: "component";
      component: "transaction_list";
      title: string;
      query: ComponentQuery;
      total: number;
      rows: unknown[];
      /** Friendly account names by identifier, for display. */
      accountLabels?: Record<string, string>;
    }
  | {
      type: "component";
      component: "summary_tiles";
      title: string;
      query: ComponentQuery;
      previousRange?: { dateFrom: string; dateTo: string };
      currencies: Array<{
        currency: string;
        expense: string;
        income: string;
        net: string;
        count: number;
        previous?: {
          expense: string;
          income: string;
          net: string;
          count: number;
        };
      }>;
    }
  | {
      type: "component";
      component: "breakdown";
      title: string;
      query: ComponentQuery;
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
      series: Array<{ label: string; query: ComponentQuery }>;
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
      query: ComponentQuery;
      interval: "day" | "week" | "month";
      series: Array<{
        currency: string;
        points: Array<{ period: string; expense: string; income: string }>;
      }>;
    };
/**
 * `blocks` are shown to the user; `model`, when set, replaces them as the model's view of the result.
 * `budget` is a note on the run's remaining tool calls, given to the model after the result.
 */
export type ToolResult = {
  blocks: ResultBlock[];
  model?: unknown;
  budget?: string;
};
export const toolResultForModel = ({ budget, ...result }: ToolResult) => {
  const text = JSON.stringify(result.model ?? result);
  return budget ? `${text}\n${budget}` : text;
};
export class ChatError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
