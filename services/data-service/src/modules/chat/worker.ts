import express from "express";
import { timingSafeEqual } from "node:crypto";
import prisma from "../../lib/prisma";
import { CodexRuntime } from "./providers/codex-runtime";
import { CodexProvider } from "./providers/codex";
import { OpenRouterProvider } from "./providers/openrouter";
import { modelChoice, modelChoiceSchema } from "./providers/models";
import { ConnectionService } from "./connections.service";
import { RunRepository } from "./run.repository";
import { executeRun } from "./runner";
import { validGuessRequest } from "../merchant-logos/domain-guess";
import {
  guessWithCodex,
  guessWithOpenRouter,
} from "../merchant-logos/domain-guess.worker";
import { validExtractRequest } from "../email-ingest/extract-ai";
import { extractWithCodex, extractWithOpenRouter } from "../email-ingest/extract-ai.worker";
import { validPassRequest } from "../simplygo/instruction-pass.core";
import { passWithCodex, passWithOpenRouter } from "../simplygo/instruction-pass.worker";
const runtime = new CodexRuntime(),
  codex = new CodexProvider(runtime),
  connections = new ConnectionService(prisma),
  repo = new RunRepository(prisma);
const stop = new AbortController();
const app = express();
const smallJson = express.json({ limit: "16kb" });
// An email to extract and a day's journeys to classify have their own, larger limits below.
const ownLimit = new Set(["/email-extract", "/journey-classify"]);
app.use((req, res, next) => (ownLimit.has(req.path) ? next() : smallJson(req, res, next)));
let lastHeartbeat = 0;
app.get("/health", (_req, res) =>
  res
    .status(Date.now() - lastHeartbeat < 120000 ? 200 : 503)
    .json({
      service: "chat-worker",
      status: Date.now() - lastHeartbeat < 120000 ? "ok" : "stalled",
    }),
);
app.post("/codex/:operation", async (req, res) => {
  const expected = Buffer.from(process.env.INTERNAL_SERVICE_TOKEN || ""),
    actual = Buffer.from(req.header("x-internal-service-token") || "");
  if (
    !expected.length ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  )
    return res.status(401).json({ error: "Authentication required" });
  const userId = req.header("x-authenticated-user-id");
  if (!userId)
    return res.status(401).json({ error: "Authentication required" });
  try {
    if (
      !(await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      }))
    )
      return res.status(401).json({ error: "Authentication required" });
    switch (req.params.operation) {
      case "start":
        return res.json(await runtime.startLogin(userId));
      case "status":
        if (typeof req.body.loginId !== "string")
          return res.status(400).json({ error: "Login ID required" });
        return res.json(await runtime.loginStatus(userId, req.body.loginId));
      case "test": {
        const choice = modelChoiceSchema.safeParse(req.body);
        if (!choice.success)
          return res.status(400).json({ error: "Model choice required" });
        return res.json(await codex.testConnection(userId, choice.data));
      }
      case "models":
        return res.json({ models: await codex.models(userId) });
      case "disconnect":
        await runtime.disconnect(userId);
        return res.json({ disconnected: true });
      default:
        return res.status(404).json({ error: "Unknown operation" });
    }
  } catch {
    return res.status(503).json({ error: "Codex connection is unavailable" });
  }
});
// Merchant logos: which website a merchant is, asked of the user's own chat
// connection in a separate, tool-less call (see merchant-logos/domain-guess.ts).
app.post("/merchant-domains", async (req, res) => {
  const expected = Buffer.from(process.env.INTERNAL_SERVICE_TOKEN || ""),
    actual = Buffer.from(req.header("x-internal-service-token") || "");
  const userId = req.header("x-authenticated-user-id");
  if (
    !expected.length ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual) ||
    !userId
  )
    return res.status(401).json({ error: "Authentication required" });
  const merchants = validGuessRequest(req.body);
  if (!merchants) return res.status(400).json({ error: "Invalid merchants" });
  try {
    const connection = await prisma.chatConnection.findFirst({
      where: { userId, selected: true },
      select: { provider: true },
    });
    if (!connection)
      return res.status(409).json({ error: "No chat connection" });
    const results =
      connection.provider === "codex"
        ? await guessWithCodex(runtime, userId, merchants)
        : await guessWithOpenRouter(
            await connections.keyForUser(userId),
            merchants,
          );
    return res.json({ results });
  } catch {
    return res.status(503).json({ error: "Domain guess is unavailable" });
  }
});
// Email reading: one email no template reads, extracted through the user's
// own chat connection in a tool-less call (see email-ingest/extract-ai.ts).
app.post("/email-extract", express.json({ limit: "64kb" }), async (req, res) => {
  const expected = Buffer.from(process.env.INTERNAL_SERVICE_TOKEN || ""),
    actual = Buffer.from(req.header("x-internal-service-token") || "");
  const userId = req.header("x-authenticated-user-id");
  if (
    !expected.length ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual) ||
    !userId
  )
    return res.status(401).json({ error: "Authentication required" });
  const input = validExtractRequest(req.body);
  if (!input) return res.status(400).json({ error: "Invalid email" });
  try {
    const connection = await prisma.chatConnection.findFirst({
      where: { userId, selected: true },
      select: { provider: true },
    });
    if (!connection)
      return res.status(409).json({ error: "No chat connection" });
    return res.json(
      connection.provider === "codex"
        ? await extractWithCodex(runtime, userId, input)
        : await extractWithOpenRouter(await connections.keyForUser(userId), input),
    );
  } catch {
    return res.status(503).json({ error: "Email extraction is unavailable" });
  }
});
// The instruction pass after a SimplyGo sync: new journeys decided by the
// user's classification instructions, through their own chat connection at
// its chosen model and effort (see simplygo/instruction-pass.ts).
app.post("/journey-classify", express.json({ limit: "128kb" }), async (req, res) => {
  const expected = Buffer.from(process.env.INTERNAL_SERVICE_TOKEN || ""),
    actual = Buffer.from(req.header("x-internal-service-token") || "");
  const userId = req.header("x-authenticated-user-id");
  if (
    !expected.length ||
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual) ||
    !userId
  )
    return res.status(401).json({ error: "Authentication required" });
  const input = validPassRequest(req.body);
  if (!input) return res.status(400).json({ error: "Invalid journeys" });
  try {
    const connection = await prisma.chatConnection.findFirst({
      where: { userId, selected: true },
      select: { provider: true, model: true, effort: true },
    });
    if (!connection)
      return res.status(409).json({ error: "No chat connection" });
    const provider = connection.provider === "codex" ? "codex" : "openrouter";
    const choice = modelChoice(provider, connection);
    return res.json(
      provider === "codex"
        ? await passWithCodex(runtime, userId, choice, input)
        : await passWithOpenRouter(await connections.keyForUser(userId), choice, input),
    );
  } catch (error) {
    // The model not on the account, the catalog or connection unavailable, a timeout: no journey data in it.
    const reason = (error instanceof Error ? error.message : "failed").slice(0, 200);
    console.error("Journey classification failed:", reason);
    return res.status(503).json({ error: "Journey classification is unavailable", reason });
  }
});
const server = app.listen(Number(process.env.CHAT_WORKER_PORT || 4003));
const checkQueue = () =>
  prisma.$queryRaw`SELECT 1`
    .then(() => {
      lastHeartbeat = Date.now();
    })
    .catch(() => {});
void checkQueue();
const beat = setInterval(() => void checkQueue(), 10000);
async function loop() {
  while (!stop.signal.aborted) {
    try {
      if (process.env.CHAT_ENABLED === "true") {
        const run = await repo.claimRun();
        if (run) {
          const provider =
            run.provider === "codex"
              ? codex
              : new OpenRouterProvider((id) =>
                  connections.keyForUser(id, run.connectionGeneration),
                );
          await executeRun(prisma, run, provider, stop.signal);
          continue;
        }
      }
    } catch {
      console.error("Chat worker iteration failed; retrying");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
for (const name of ["SIGTERM", "SIGINT"])
  process.once(name, () => {
    stop.abort();
    runtime.close();
    clearInterval(beat);
    server.close();
  });
const concurrency = Math.max(
  1,
  Math.min(8, Number(process.env.CHAT_WORKER_CONCURRENCY) || 2),
);
void Promise.all(Array.from({ length: concurrency }, () => loop())).finally(
  async () => {
    await prisma.$disconnect();
  },
);
