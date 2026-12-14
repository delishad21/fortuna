import { test } from "node:test";
import assert from "node:assert/strict";
import { withChatDb } from "./test-harness";
import { ConnectionService } from "./connections.service";
import { ChatService } from "./chat.service";
test("keys never appear in settings, cannot decrypt for another owner and disconnect cancels runs", () =>
  withChatDb(async (db) => {
    process.env.CHAT_ENCRYPTION_KEY_V1 = Buffer.alloc(32, 5).toString("base64");
    const user = await db.user.create({
      data: { username: "connection-owner" },
    });
    const service = new ConnectionService(db);
    await service.update(user.id, {
      provider: "openrouter",
      key: "sk-test-secret",
    });
    assert.equal(
      JSON.stringify(await service.settings(user.id)).includes(
        "sk-test-secret",
      ),
      false,
    );
    assert.equal(await service.keyForUser(user.id), "sk-test-secret");
    await assert.rejects(service.keyForUser("another-user"));
    const conv = await db.chatConversation.create({
      data: { userId: user.id },
    });
    const run = await db.chatRun.create({
      data: {
        userId: user.id,
        conversationId: conv.id,
        idempotencyKey: "one",
        provider: "openrouter",
        model: "test",
      },
    });
    await assert.rejects(
      service.update(user.id, { provider: "codex" }),
      /Stop/,
    );
    await service.disconnect(user.id, "openrouter");
    await assert.rejects(service.keyForUser(user.id));
    assert.equal(
      (await db.chatRun.findUniqueOrThrow({ where: { id: run.id } }))
        .cancelRequested,
      true,
    );
  }));

test("the model setting saves only what the account's catalog offers, and new runs take it", () =>
  withChatDb(async (db) => {
    const user = await db.user.create({ data: { username: "model-owner" } });
    await db.chatConnection.create({
      data: { userId: user.id, provider: "codex", selected: true, status: "connected" },
    });
    const service = new ConnectionService(db);
    const controls: Array<{ operation: string; input: unknown }> = [];
    service.control = async (_user: string, operation: string, input = {}) => {
      controls.push({ operation, input });
      if (operation === "models")
        return {
          models: [
            { id: "gpt-6-luna", name: "GPT-6-Luna", efforts: ["medium", "max"], defaultEffort: "medium" },
            { id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "medium"], defaultEffort: "low" },
          ],
        };
      return { connected: true, modelAvailable: true, needsReconnect: false };
    };
    // Until a choice is saved, the default stays GPT-6 Luna with max reasoning.
    const [before] = await service.settings(user.id);
    assert.deepEqual([before.model, before.effort], ["gpt-6-luna", "max"]);
    await service.test(user.id, "codex");
    assert.deepEqual(controls.at(-1), {
      operation: "test",
      input: { model: "gpt-6-luna", effort: "max" },
    });
    await assert.rejects(
      service.setModel(user.id, "codex", { model: "gpt-6.2-sol", effort: "light" }),
      /light reasoning is unavailable/,
    );
    await assert.rejects(
      service.setModel(user.id, "codex", { model: "gpt-6-sol-guess", effort: "low" }),
      /unavailable/,
    );
    await assert.rejects(service.setModel(user.id, "openrouter", { model: "x", effort: null }), /Connect/);
    const conversation = await db.chatConversation.create({ data: { userId: user.id } });
    const chat = new ChatService(db);
    const first = await chat.submitMessage(user.id, conversation.id, {
      text: "before",
      attachmentIds: [],
      idempotencyKey: "before",
    });
    const [after] = await service.setModel(user.id, "codex", { model: "gpt-6.2-sol", effort: "low" });
    assert.deepEqual([after.model, after.effort], ["gpt-6.2-sol", "low"]);
    await service.test(user.id, "codex");
    assert.deepEqual(controls.at(-1)!.input, { model: "gpt-6.2-sol", effort: "low" });
    // The run that already started keeps its settings; the next one takes the new choice.
    const started = await db.chatRun.findUniqueOrThrow({ where: { id: (first as any).runId } });
    assert.deepEqual([started.model, started.effort], ["gpt-6-luna", "max"]);
    await db.chatRun.update({ where: { id: started.id }, data: { status: "completed" } });
    const second = await chat.submitMessage(user.id, conversation.id, {
      text: "after",
      attachmentIds: [],
      idempotencyKey: "after",
    });
    const next = await db.chatRun.findUniqueOrThrow({ where: { id: (second as any).runId } });
    assert.deepEqual([next.model, next.effort], ["gpt-6.2-sol", "low"]);
  }));
