import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { withChatDb } from "./test-harness";
import { withDatabase } from "../../lib/database-context";
import { createToolRegistry } from "./tools/registry";
import { setReimbursable } from "../reimbursements/reimbursables.service";
import { undoChatRepayments } from "./repayments-undo";

async function seed(db: PrismaClient) {
  const user = await db.user.create({ data: { username: `repay-chat-${Math.random()}` } });
  const conversation = await db.chatConversation.create({ data: { userId: user.id } });
  const run = await db.chatRun.create({
    data: { userId: user.id, conversationId: conversation.id, idempotencyKey: "one", provider: "codex", model: "gpt-6-luna", effort: "low", status: "running" },
  });
  await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "DBS-1" } });
  const paylah = await db.accountIdentifier.create({ data: { userId: user.id, accountIdentifier: "8888880012044058" } });
  await db.financialAccount.update({ where: { id: paylah.accountId! }, data: { name: "Paylah" } });
  const expense = (data: Record<string, unknown>) =>
    db.transaction.create({
      data: { userId: user.id, date: new Date("2026-12-01"), description: "tx", accountIdentifier: "DBS-1", reviewStatus: "reviewed", ...data } as never,
    });
  return { user, conversation, run, expense, context: { userId: user.id, runId: run.id, conversationId: conversation.id } };
}

test("record_repayments: certain rows are recorded in the one call and shown with Undo, which marks the card undone", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, conversation, expense, context } = await seed(db);
      const dinner = await expense({ description: "MOOKATA", amountOut: 49.1 });
      await setReimbursable(user.id, { ids: [dinner.id], owedBy: "Ming Ann", amount: 24.5 }, { actorType: "test" });
      const tools = createToolRegistry(db);
      assert.equal(tools.isReadOnly("record_repayments"), false);
      const result = await tools.execute(context, "record_repayments", { payments: [{ date: "2026-12-20", sender: "Ming Ann", amount: 24.5 }] });
      const block = result.blocks[0] as any;
      assert.equal(block.type, "repayments");
      assert.equal(block.entries.length, 1);
      assert.match(JSON.stringify(result.model), /recorded at once/);
      // No approval was made.
      assert.equal(await db.chatActionProposal.count({ where: { userId: user.id } }), 0);
      const audit = await db.agentAuditEvent.findFirstOrThrow({ where: { userId: user.id, toolName: "record_repayments" } });
      assert.equal(audit.actorType, "chat");

      // The reply holding the card.
      await db.chatMessage.create({ data: { userId: user.id, conversationId: conversation.id, role: "assistant", blocks: [{ type: "text", text: "Done." }, block] } });
      const undone = await undoChatRepayments(db, user.id, block.batchId);
      assert.equal(undone.removed, 1);
      const messages = await db.chatMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" } });
      assert.equal((messages[0].blocks as any[])[1].undone, true);
      assert.match(JSON.stringify(messages[1].blocks), /Undone: removed 1 repayment entry/);
      assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 0);
    }),
  ));

test("record_repayments: doubts make one card for the batch; confirming it with changed matches records them, with no follow-up reply", () =>
  withChatDb((db) =>
    withDatabase(db, async () => {
      const { user, conversation, run, expense, context } = await seed(db);
      const a = await expense({ description: "GRAB", amountOut: 10 });
      const b = await expense({ description: "MCDONALDS", amountOut: 10, date: new Date("2026-12-02") });
      await setReimbursable(user.id, { ids: [a.id, b.id], owedBy: "Madeline" }, { actorType: "test" });
      const tools = createToolRegistry(db);
      const result = await tools.execute(context, "record_repayments", {
        payments: [
          { date: "2026-12-10", sender: "Madeline", amount: 10 },
          { date: null, sender: "Someone", amount: null, unreadable: "Cut off" },
        ],
      });
      const link = result.blocks[0] as any;
      assert.equal(link.kind, "proposal");
      const proposal = await db.chatActionProposal.findUniqueOrThrow({ where: { id: link.id } });
      assert.equal(proposal.kind, "record_repayments");
      const preview = proposal.preview as any;
      assert.equal(preview.title, "Record 2 Paylah repayments");
      assert.deepEqual(preview.rows.map((row: any) => row.status), ["choose", "unreadable"]);
      assert.equal(await db.transaction.count({ where: { userId: user.id, amountIn: { gt: 0 } } }), 0);

      await db.chatRun.update({ where: { id: run.id }, data: { status: "awaiting_confirmation" } });
      const second = preview.rows[0].candidates.find((candidate: any) => candidate.transactionId === b.id);
      const outcome = await tools.approvals.decideAction(user.id, proposal.id, "approve", false, {
        choices: [{ action: "link", links: [{ transactionId: b.id, shareId: second.shareId, amount: 10 }] }, null],
      });
      assert.equal(outcome.status, "applied");
      const links = await db.reimbursementLink.findMany({ where: { userId: user.id } });
      assert.deepEqual(links.map((row) => row.expenseTransactionId), [b.id]);
      const messages = await db.chatMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: "asc" } });
      const applied = messages[messages.length - 1].blocks as any[];
      assert.equal(applied[1].type, "repayments");
      assert.equal(applied[1].skipped, 1);
      // The card says it all: no continuation reply is queued.
      assert.equal(await db.chatQueuedMessage.count({ where: { conversationId: conversation.id } }), 0);
      assert.equal((await db.chatRun.findUniqueOrThrow({ where: { id: run.id } })).status, "completed");

      // Only this kind takes changes.
      const other = await tools.approvals.proposeAction(context, { kind: "edit_transactions", edits: [{ id: a.id, patch: { label: "Grab home" } }] });
      await assert.rejects(tools.approvals.decideAction(user.id, other.id, "approve", false, { choices: [] }), /can't be changed/);
    }),
  ));
