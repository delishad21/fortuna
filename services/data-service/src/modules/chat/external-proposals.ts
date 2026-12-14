import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { ApprovalService, EXTERNAL_PROPOSAL_PROVIDER } from "./approvals.service";
import { ChatError } from "./contracts";
import { ChatActions } from "./tools/actions";
import { json } from "./tools/transactions";

/**
 * Proposals another assistant (twee through finance-mcp) makes through the agent API.
 * They land in a Fortuna chat conversation, "Assistant proposals", where the user
 * approves or rejects them with the same approval cards as Fortuna's own; nothing is
 * written until then. The same idempotency key returns the same proposal.
 */

export const EXTERNAL_CONVERSATION_TITLE = "Assistant proposals";

export async function proposeFromAgent(
  db: PrismaClient,
  userId: string,
  input: { action: Record<string, unknown> & { kind: string }; idempotencyKey?: string; summary?: string; assistant?: string },
) {
  const key = `agent:${input.idempotencyKey || randomUUID()}`;
  const conversation =
    (await db.chatConversation.findFirst({ where: { userId, title: EXTERNAL_CONVERSATION_TITLE, deletedAt: null }, orderBy: { createdAt: "asc" } })) ??
    (await db.chatConversation.create({ data: { userId, title: EXTERNAL_CONVERSATION_TITLE } }));
  const existing = await db.chatRun.findFirst({
    where: { userId, conversationId: conversation.id, idempotencyKey: key },
    include: { proposals: { orderBy: { createdAt: "asc" } } },
  });
  if (existing?.proposals[0]) return { duplicate: true, conversationId: conversation.id, ...view(existing.proposals[0]) };
  let run = existing;
  if (!run) {
    try {
      run = await db.chatRun.create({
        data: { userId, conversationId: conversation.id, idempotencyKey: key, provider: EXTERNAL_PROPOSAL_PROVIDER, model: input.assistant || "agent", status: "completed" },
        include: { proposals: true },
      });
    } catch (error) {
      // The same request sent twice at once: the other one is making the proposal.
      if ((error as { code?: string }).code !== "P2002") throw error;
      throw new ChatError(409, "This proposal is being made by another request with the same idempotencyKey; check again shortly");
    }
  }
  const approvals = new ApprovalService(db, new ChatActions(db));
  const proposal = await approvals.proposeAction({ userId, runId: run.id, conversationId: conversation.id }, input.action);
  const title = (proposal.preview as { title?: string } | null)?.title || proposal.kind;
  await db.chatMessage.create({
    data: {
      userId,
      conversationId: conversation.id,
      role: "assistant",
      blocks: json([
        { type: "text", text: `${input.assistant || "Your assistant"} proposes: ${title}.${input.summary ? ` ${input.summary.slice(0, 500)}` : ""}` },
        { type: "link", kind: "proposal", id: proposal.id, label: `Review: ${title}` },
      ]),
    },
  });
  await db.chatConversation.update({ where: { id: conversation.id }, data: { updatedAt: new Date() } });
  return { duplicate: false, conversationId: conversation.id, ...view(proposal) };
}

function view(proposal: { id: string; kind: string; status: string; preview: unknown; result: unknown; expiresAt: Date; decidedAt: Date | null }) {
  return {
    proposalId: proposal.id,
    kind: proposal.kind,
    status: proposal.status,
    preview: proposal.preview,
    ...(proposal.result ? { result: proposal.result } : {}),
    expiresAt: proposal.expiresAt.toISOString(),
    ...(proposal.decidedAt ? { decidedAt: proposal.decidedAt.toISOString() } : {}),
    approveIn: `Fortuna → Chat → ${EXTERNAL_CONVERSATION_TITLE}`,
  };
}

/** A proposal made through the agent API, to check whether the user approved it. */
export async function agentProposal(db: PrismaClient, userId: string, proposalId: string) {
  const proposal = await db.chatActionProposal.findFirst({
    where: { id: proposalId, userId, run: { provider: EXTERNAL_PROPOSAL_PROVIDER } },
  });
  if (!proposal) throw new ChatError(404, "Proposal not found");
  if (proposal.status === "pending" && proposal.expiresAt <= new Date()) return { ...view(proposal), status: "expired" };
  return view(proposal);
}
