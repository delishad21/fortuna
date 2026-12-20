import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { withDatabase } from "../../../lib/database-context";
import type { RowPlan } from "../../reimbursements/repayments.core";
import {
  ChoiceSchema,
  PaymentSchema,
  applyRepayments,
  planRepayments,
  recordRepayments,
  type RepaymentBatch,
  type RepaymentPlan,
} from "../../reimbursements/repayments.service";
import { ChatContext, ResultBlock } from "../contracts";
import { ToolDefinition } from "../providers/provider";
import { ActionHandler, PreparedAction, StaleAction, json, stateHash } from "./transactions";

/**
 * record_repayments: a screenshot of money people sent the user (PayLah
 * transfers in) becomes repayment entries linked to their shares, in one
 * tool call. Certain batches are recorded at once and shown with Undo; any
 * doubt opens one confirmation card for the whole batch (the proposal kind
 * record_repayments, whose matches the user can change before confirming).
 * finance-mcp offers the same through /api/agent/reimbursables/repayments.
 */

export const REPAYMENTS_KIND = "record_repayments";

const str = { type: "string" };
export const recordRepaymentsDefinition: ToolDefinition = {
  name: "record_repayments",
  description:
    "Record money people sent the user (a screenshot of PayLah's transaction history, or of single incoming transfers) as repayments of the reimbursable shares they owe, in ONE call for the whole screenshot. Pass every incoming payment you can see, in order: date (YYYY-MM-DD; MM-DD or '20 Dec' when the screenshot shows no year), sender as shown, amount; leave out money the user paid. A row you can't read goes in with unreadable saying why, with what you could read. Fortuna matches each payment to an open share (the person the sender names, at most what they have left, dated on or after the expense) and checks the account (PayLah unless account names another) for entries already logged. When every row is certain it records them at once, without an approval, and the user gets an Undo; otherwise it opens one confirmation card for the whole batch where the user adjusts the matches. Don't call other tools first, and don't list the entries again: reply in one short sentence.",
  inputSchema: {
    type: "object",
    properties: {
      payments: {
        type: "array",
        minItems: 1,
        maxItems: 30,
        items: {
          type: "object",
          properties: {
            date: { type: ["string", "null"] },
            time: { type: ["string", "null"], description: "HH:MM when shown" },
            sender: { type: ["string", "null"], description: "The name as shown" },
            amount: { type: ["number", "null"] },
            reference: { type: ["string", "null"], description: "A transfer reference when shown" },
            unreadable: { type: ["string", "null"], description: "Why the row can't be read; leave out when it can" },
          },
          required: ["date", "sender", "amount"],
          additionalProperties: false,
        },
      },
      account: { ...str, description: "The account the money came into, by name; leave out for PayLah" },
    },
    required: ["payments"],
    additionalProperties: false,
  },
};

const toolInput = z.object({ payments: z.array(PaymentSchema).min(1).max(30), account: z.string().trim().min(1).max(120).optional() }).strict();
const actionInput = toolInput.extend({ kind: z.literal(REPAYMENTS_KIND), choices: z.array(ChoiceSchema.nullable()).max(30).optional() }).strict();

/** What the user sees once a batch is recorded: the entries, their links and Undo. */
export function repaymentsBlock(batch: RepaymentBatch): ResultBlock {
  return { type: "repayments", batchId: batch.batchId, account: batch.account.name, entries: batch.entries, skipped: batch.skipped };
}

/** The model's view of a recorded batch: enough to say it in a sentence. */
const recordedForModel = (batch: RepaymentBatch) => ({
  status: "recorded at once (every match was certain); the user sees the entries with an Undo",
  account: batch.account.name,
  entries: batch.entries.map((entry) => ({
    date: entry.date,
    sender: entry.sender,
    amount: entry.amount,
    paysBack: entry.links.map((link) => `${link.name ?? "share"}: ${link.label || link.description} (${link.date}) ${link.amount.toFixed(2)}`),
  })),
  ...(batch.skipped ? { skipped: batch.skipped } : {}),
  reply: "One short sentence; don't list the entries again.",
});

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The plan as the confirmation card shows it. */
function planPreview(plan: RepaymentPlan) {
  const doubts = plan.rows.filter((row) => row.status !== "certain").length;
  return {
    title: `Record ${plural(plan.rows.length, `${plan.account.name} repayment`)}`,
    detail: doubts ? `${plural(doubts, "row")} to check` : "Every match is certain",
    account: plan.account,
    rows: plan.rows,
  };
}

/** What a confirmed plan depends on: the shares, their amounts left and what is already logged. */
const planHash = (rows: RowPlan[]) =>
  stateHash(rows.map((row) => ({ payment: row.payment, status: row.status, candidates: row.candidates.map((c) => [c.shareId, c.left]), duplicates: row.duplicates.map((d) => d.id ?? d.row) })));

/** The confirmation card: one approval for the whole batch, the user's choices per row coming with it. */
export class RepaymentActions implements ActionHandler {
  constructor(private db: PrismaClient) {}
  async prepare(userId: string, raw: unknown): Promise<PreparedAction> {
    const { choices: _choices, ...input } = actionInput.parse(raw);
    const plan = await withDatabase(this.db, () => planRepayments(userId, input));
    return { kind: REPAYMENTS_KIND, arguments: json(input), preview: json(planPreview(plan)), stateHash: planHash(plan.rows) };
  }
  async execute(_tx: Prisma.TransactionClient, userId: string, raw: unknown, expectedHash: string): Promise<Prisma.InputJsonValue> {
    const input = actionInput.parse(raw);
    const plan = await planRepayments(userId, input);
    if (planHash(plan.rows) !== expectedHash) throw new StaleAction();
    const batch = await applyRepayments(
      userId,
      {
        account: plan.account,
        rows: plan.rows.map((row, index) => ({ payment: row.payment, choice: input.choices?.[index] ?? row.choice })),
        source: "screenshot",
      },
      { actorType: "user", actorId: userId },
    );
    return json({ repaymentsBlock: repaymentsBlock(batch), batchId: batch.batchId, entries: batch.entries.length, skipped: batch.skipped });
  }
}

/** Runs record_repayments for Fortuna's chat: recorded with Undo, or one card to confirm. */
export async function executeRecordRepayments(
  db: PrismaClient,
  context: ChatContext,
  raw: unknown,
  propose: (action: Record<string, unknown>) => Promise<{ id: string; kind: string; preview: unknown; replaced?: string[] }>,
) {
  const input = toolInput.parse(raw);
  const result = await withDatabase(db, () =>
    recordRepayments(context.userId, input, { actorType: "chat", actorId: context.runId }, { conversationId: context.conversationId }),
  );
  if (result.status === "applied") return { recorded: result.batch, blocks: [repaymentsBlock(result.batch)], model: recordedForModel(result.batch) };
  return { proposal: await propose({ kind: REPAYMENTS_KIND, ...input }) };
}
