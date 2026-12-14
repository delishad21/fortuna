import express from "express";
import { timingSafeEqual } from "node:crypto";
import prisma from "../../lib/prisma";
import { CodexRuntime } from "./providers/codex-runtime";
import { CodexProvider } from "./providers/codex";
import { OpenRouterProvider } from "./providers/openrouter";
import { modelChoiceSchema } from "./providers/models";
import { ConnectionService } from "./connections.service";
import { RunRepository } from "./run.repository";
import { executeRun } from "./runner";
import { validGuessRequest } from "../merchant-logos/domain-guess";
import {
  guessWithCodex,
  guessWithOpenRouter,
} from "../merchant-logos/domain-guess.worker";
const runtime = new CodexRuntime(),
  codex = new CodexProvider(runtime),
  connections = new ConnectionService(prisma),
  repo = new RunRepository(prisma);
const stop = new AbortController();
const app = express();
app.use(express.json({ limit: "16kb" }));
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
