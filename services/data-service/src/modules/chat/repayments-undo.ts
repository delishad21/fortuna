import { Prisma, PrismaClient } from "@prisma/client";
import { withDatabase } from "../../lib/database-context";
import { undoRepayments } from "../reimbursements/repayments.service";
import { json } from "./tools/transactions";

/** Marks a recorded batch's card undone in the conversations showing it, and returns the first of those. */
export async function markRepaymentsUndone(db: PrismaClient | Prisma.TransactionClient, userId: string, batchId: string): Promise<string | null> {
  const messages = await db.$queryRaw<Array<{ id: string; conversation_id: string; blocks: unknown }>>`
    SELECT id, conversation_id, blocks FROM chat_messages
    WHERE user_id=${userId} AND blocks::text LIKE ${`%${batchId}%`}`;
  for (const message of messages) {
    const blocks = Array.isArray(message.blocks) ? (message.blocks as Array<Record<string, unknown>>) : [];
    const changed = blocks.map((block) => (block?.type === "repayments" && block.batchId === batchId ? { ...block, undone: true } : block));
    await db.chatMessage.update({ where: { id: message.id }, data: { blocks: changed as Prisma.InputJsonValue } });
  }
  return messages[0]?.conversation_id ?? null;
}

/**
 * Undo on a chat reply's recorded repayments: removes the entries and their
 * links, marks the reply's card undone (so it shows that after a reload) and
 * tells the conversation, so the assistant knows they are gone.
 */
export async function undoChatRepayments(db: PrismaClient, userId: string, batchId: string) {
  const result = await withDatabase(db, () => undoRepayments(userId, batchId, { actorType: "user", actorId: userId }));
  const shownIn = await markRepaymentsUndone(db, userId, batchId);
  const conversationId = result.conversationId ?? shownIn;
  if (!result.alreadyUndone && conversationId)
    await db.chatMessage.create({
      data: {
        userId,
        conversationId,
        role: "assistant",
        blocks: json([
          {
            type: "text",
            text: `Undone: removed ${result.removed} repayment ${result.removed === 1 ? "entry" : "entries"} and ${result.removed === 1 ? "its" : "their"} links; those shares are owed again.`,
          },
        ]),
      },
    });
  return result;
}
