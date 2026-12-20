import { ReviewService } from "./reviews.service";
import { ReadTools } from "./tools/read";
import { classifyUpload, isImageType } from "./media";
import { createReadStream } from "node:fs";
import { safeChatError } from "./errors";
import multer from "multer";
import { withDatabase } from "../../lib/database-context";
import { HermesWorkflowService } from "../imports/hermes-workflow.service";
import { CHAT_LIMITS } from "./contracts";
import { StatementLibrary } from "../imports/statement-library";
import { createToolRegistry } from "./tools/registry";
import { cancelSchema, decisionSchema } from "./contracts";
import { undoChatRepayments } from "./repayments-undo";
import { ConnectionService } from "./connections.service";
import { MailConnectionService } from "./mail/gmail";
import { RunRepository } from "./run.repository";
import { providerSchema } from "./contracts";
import { Router, Request, Response, NextFunction } from "express";
import { PrismaClient } from "@prisma/client";
import { timingSafeEqual } from "node:crypto";
import { z, ZodError } from "zod";
import { ChatService } from "./chat.service";
import { ChatError, idSchema } from "./contracts";
import { transactionDisplayInclude } from "../transactions/transactions.repository";
export function createChatRouter(
  db: PrismaClient,
  options: { mail?: MailConnectionService } = {},
) {
  const router = Router();
  const service = new ChatService(db);
  const reviews = new ReviewService(db);
  const connections = new ConnectionService(db);
  const mail = options.mail || new MailConnectionService(db);
  const runs = new RunRepository(db);
  router.use(async (req, res, next) => {
    const expected = process.env.INTERNAL_SERVICE_TOKEN || "";
    const supplied = req.header("x-internal-service-token") || "";
    const a = Buffer.from(expected),
      b = Buffer.from(supplied);
    if (!a.length || a.length !== b.length || !timingSafeEqual(a, b))
      return res.status(401).json({ error: "Authentication required" });
    const userId = req.header("x-authenticated-user-id");
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    try {
      if (
        !(await db.user.findUnique({
          where: { id: userId },
          select: { id: true },
        }))
      )
        return res.status(401).json({ error: "Authentication required" });
      res.locals.userId = userId;
      next();
    } catch (e) {
      next(e);
    }
  });
  const route =
    (fn: (req: Request, res: Response) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res)).catch(next);
    };
  const read = new ReadTools(db);
  router.post(
    "/components/transactions",
    route(async (req, res) => {
      const { query, offset, limit } = z
        .object({
          query: z.record(z.unknown()),
          offset: z.number().int().min(0).max(100000),
          limit: z.number().int().min(1).max(100),
        })
        .strict()
        .parse(req.body);
      res.json(
        await read.transactionPage(res.locals.userId, {
          ...query,
          offset,
          limit,
        }),
      );
    }),
  );
  router.get(
    "/reviews/:id",
    route(async (req, res) =>
      res.json(
        await reviews.get(res.locals.userId, idSchema.parse(req.params.id)),
      ),
    ),
  );
  router.put(
    "/reviews/:id",
    route(async (req, res) =>
      res.json(
        await reviews.update(
          res.locals.userId,
          idSchema.parse(req.params.id),
          req.body,
        ),
      ),
    ),
  );
  router.post(
    "/reviews/:id/cancel",
    route(async (req, res) =>
      res.json(
        await reviews.cancel(
          res.locals.userId,
          idSchema.parse(req.params.id),
          req.body,
        ),
      ),
    ),
  );
  router.get(
    "/transactions/:id",
    route(async (req, res) => {
      const item = await db.transaction.findFirst({
        where: { id: idSchema.parse(req.params.id), userId: res.locals.userId },
        include: transactionDisplayInclude,
      });
      if (!item) throw new ChatError(404, "Transaction not found");
      return res.json(item);
    }),
  );
  router.get(
    "/conversations",
    route(async (_req, res) =>
      res.json(await service.listConversations(res.locals.userId)),
    ),
  );
  router.post(
    "/conversations",
    route(async (_req, res) =>
      res.status(201).json(await service.createConversation(res.locals.userId)),
    ),
  );
  router.get(
    "/conversations/:id",
    route(async (req, res) => {
      const found = await service.getConversation(
        res.locals.userId,
        idSchema.parse(req.params.id),
      );
      if (!found) throw new ChatError(404, "Conversation not found");
      return res.json(found);
    }),
  );
  router.delete(
    "/conversations/:id",
    route(async (req, res) =>
      res.json(
        await service.deleteConversation(
          res.locals.userId,
          idSchema.parse(req.params.id),
        ),
      ),
    ),
  );
  router.post(
    "/conversations/:id/messages",
    route(async (req, res) =>
      res
        .status(202)
        .json(
          await service.submitMessage(
            res.locals.userId,
            idSchema.parse(req.params.id),
            req.body,
          ),
        ),
    ),
  );
  router.put(
    "/conversations/:id/queue/:itemId",
    route(async (req, res) =>
      res.json(
        await service.editQueued(
          res.locals.userId,
          idSchema.parse(req.params.id),
          idSchema.parse(req.params.itemId),
          req.body,
        ),
      ),
    ),
  );
  router.delete(
    "/conversations/:id/queue/:itemId",
    route(async (req, res) =>
      res.json(
        await service.removeQueued(
          res.locals.userId,
          idSchema.parse(req.params.id),
          idSchema.parse(req.params.itemId),
        ),
      ),
    ),
  );
  router.delete(
    "/conversations/:id/queue",
    route(async (req, res) =>
      res.json(
        await service.removeQueued(
          res.locals.userId,
          idSchema.parse(req.params.id),
        ),
      ),
    ),
  );
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: CHAT_LIMITS.fileBytes, files: 1, fields: 1 },
    fileFilter: (_req, file, cb) => {
      if (
        ![
          "application/pdf",
          "text/csv",
          "text/plain",
          "application/csv",
          "application/vnd.ms-excel",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/octet-stream",
        ].includes(file.mimetype) &&
        !file.mimetype.startsWith("image/")
      )
        return cb(
          new ChatError(
            400,
            "Attach a PDF, CSV or text statement, or an image",
          ),
        );
      cb(null, true);
    },
  });
  router.post(
    "/files",
    upload.single("file"),
    route(async (req, res) => {
      const userId = res.locals.userId;
      const conversationId = idSchema.parse(req.body.conversationId);
      if (!req.file) throw new ChatError(400, "Choose a file");
      const upload = classifyUpload(req.file);
      if (
        !(await db.chatConversation.findFirst({
          where: { id: conversationId, userId, deletedAt: null },
        }))
      )
        throw new ChatError(404, "Conversation not found");
      if (
        (await db.chatAttachment.count({
          where: { conversationId, userId },
        })) >= 50
      )
        throw new ChatError(
          400,
          "Start another conversation to upload more statements",
        );
      const statement = await withDatabase(db, () =>
        HermesWorkflowService.registerStatement(
          userId,
          { ...req.file!, mimetype: upload.contentType },
          {
            actorType: "user",
            actorId: userId,
          },
        ),
      );
      const attachment = await db.chatAttachment.upsert({
        where: {
          conversationId_statementFileId: {
            conversationId,
            statementFileId: statement.id,
          },
        },
        create: { userId, conversationId, statementFileId: statement.id },
        update: {},
      });
      return res.status(201).json({
        attachmentId: attachment.id,
        statementFileId: statement.id,
        filename: statement.filename,
        kind: upload.kind,
      });
    }),
  );
  router.get(
    "/attachments/:id/content",
    route(async (req, res) => {
      const attachment = await db.chatAttachment.findFirst({
        where: { id: idSchema.parse(req.params.id), userId: res.locals.userId },
        include: { statementFile: true },
      });
      const file = attachment?.statementFile;
      if (
        !file ||
        !isImageType(file.contentType) ||
        file.deletedAt
      )
        throw new ChatError(404, "Image not found or deleted");
      res.setHeader("Content-Type", file.contentType);
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      createReadStream(file.storagePath)
        .on("error", () => res.status(404).end())
        .pipe(res);
    }),
  );
  router.get(
    "/settings",
    route(async (_req, res) =>
      res.json(await connections.settings(res.locals.userId)),
    ),
  );
  router.put(
    "/settings",
    route(async (req, res) =>
      res.json(await connections.update(res.locals.userId, req.body)),
    ),
  );
  // Every uploaded statement, kept until the user deletes it here.
  const statements = new StatementLibrary(db);
  router.get(
    "/statements",
    route(async (_req, res) =>
      res.json({ statements: await statements.list(res.locals.userId) }),
    ),
  );
  router.get(
    "/statements/:id/content",
    route(async (req, res) => {
      const file = await statements.file(
        res.locals.userId,
        idSchema.parse(req.params.id),
      );
      res.setHeader("Content-Type", file.contentType);
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${file.filename.replace(/[^\w.\- ]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      );
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Content-Security-Policy", "default-src 'none'");
      createReadStream(file.storagePath)
        .on("error", () => res.status(404).end())
        .pipe(res);
    }),
  );
  router.delete(
    "/statements/:id",
    route(async (req, res) =>
      res.json(
        await statements.remove(res.locals.userId, idSchema.parse(req.params.id)),
      ),
    ),
  );
  // Gmail for PayLah alerts. The app password goes in once and never comes back out.
  router.get(
    "/mail",
    route(async (_req, res) => res.json(await mail.settings(res.locals.userId))),
  );
  router.put(
    "/mail",
    route(async (req, res) =>
      res.json(await mail.connect(res.locals.userId, req.body)),
    ),
  );
  router.delete(
    "/mail",
    route(async (_req, res) =>
      res.json(await mail.disconnect(res.locals.userId)),
    ),
  );
  router.post(
    "/connections/:provider/start",
    route(async (req, res) => {
      const provider = providerSchema.parse(req.params.provider);
      return res.json(
        provider === "codex"
          ? await connections.startLogin(res.locals.userId)
          : await connections.update(res.locals.userId, {
              provider,
              key: req.body.key,
            }),
      );
    }),
  );
  router.post(
    "/connections/:provider/test",
    route(async (req, res) =>
      res.json(
        await connections.test(
          res.locals.userId,
          providerSchema.parse(req.params.provider),
        ),
      ),
    ),
  );
  router.get(
    "/connections/:provider/models",
    route(async (req, res) =>
      res.json(
        await connections.models(
          res.locals.userId,
          providerSchema.parse(req.params.provider),
        ),
      ),
    ),
  );
  router.put(
    "/connections/:provider/model",
    route(async (req, res) =>
      res.json(
        await connections.setModel(
          res.locals.userId,
          providerSchema.parse(req.params.provider),
          req.body,
        ),
      ),
    ),
  );
  router.post(
    "/connections/:provider/disconnect",
    route(async (req, res) =>
      res.json(
        await connections.disconnect(
          res.locals.userId,
          providerSchema.parse(req.params.provider),
        ),
      ),
    ),
  );
  router.get(
    "/connections/codex/login/:id",
    route(async (req, res) =>
      res.json(
        await connections.loginStatus(
          res.locals.userId,
          idSchema.parse(req.params.id),
        ),
      ),
    ),
  );
  router.get(
    "/runs/:id/events",
    route(async (req, res) =>
      res.json(
        await runs.listEvents(
          res.locals.userId,
          idSchema.parse(req.params.id),
          Number(req.query.after || 0),
        ),
      ),
    ),
  );
  router.post(
    "/runs/:id/cancel",
    route(async (req, res) =>
      res.json(
        await runs.cancelRun(
          res.locals.userId,
          idSchema.parse(req.params.id),
          cancelSchema.parse(req.body || {}).queue,
        ),
      ),
    ),
  );
  router.post(
    "/proposals/:id/refresh",
    route(async (req, res) => {
      z.object({}).strict().parse(req.body);
      return res.json(
        await createToolRegistry(db).approvals.refreshAction(
          res.locals.userId,
          idSchema.parse(req.params.id),
        ),
      );
    }),
  );
  router.post(
    "/proposals/:id/:decision",
    route(async (req, res) => {
      const decision = decisionSchema.parse({
        ...z
          .object({ duplicateOverride: z.boolean().optional(), edits: z.unknown().optional() })
          .strict()
          .parse(req.body),
        decision: req.params.decision,
      });
      return res.json(
        await createToolRegistry(db).approvals.decideAction(
          res.locals.userId,
          idSchema.parse(req.params.id),
          decision.decision,
          decision.duplicateOverride,
          decision.edits,
        ),
      );
    }),
  );
  router.post(
    "/repayments/:batchId/undo",
    route(async (req, res) => {
      z.object({}).strict().parse(req.body ?? {});
      return res.json(
        await undoChatRepayments(db, res.locals.userId, idSchema.parse(req.params.batchId)),
      );
    }),
  );
  router.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const status =
        error instanceof ChatError
          ? error.status
          : error instanceof ZodError
            ? 400
            : error instanceof multer.MulterError
              ? 413
              : safeChatError(error)
                ? (error as any).status
                : 500;
      res.status(status).json({
        error:
          status === 500
            ? "Unable to complete chat request"
            : error instanceof ZodError
              ? "Invalid chat request"
              : (error as Error).message,
      });
    },
  );
  return router;
}
