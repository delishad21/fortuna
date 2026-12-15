import { createRulesRouter } from "./modules/rules/rules.controller";
import { createChatRouter } from "./modules/chat/chat.controller";
import prisma from "./lib/prisma";
import express from "express";
import cors from "cors";
import { transactionRouter } from "./modules/transactions/transactions.controller";
import { reimbursementRouter } from "./modules/reimbursements/links.controller";
import { analyticsRouter } from "./modules/analytics/analytics.controller";
import { agentAnalyticsRouter } from "./modules/analytics/agent-analytics.controller";
import { tripInvitationsRouter, tripsRouter, walletAccountsRouter } from "./modules/trips/trips.controller";
import { apiAuthRouter } from "./modules/auth/auth.controller";
import { hermesWorkflowRouter } from "./modules/imports/hermes-workflow.controller";
import { hermesContextRouter } from "./modules/imports/hermes-context.controller";
import { parserFactoryRouter } from "./modules/imports/parser-factory.controller";
import { parserRuntimeRouter } from "./modules/imports/parser-runtime.controller";
import { HermesWorkflowService } from "./modules/imports/hermes-workflow.service";
import { accountsRouter } from "./modules/accounts/accounts.controller";
import { sourcesRouter } from "./modules/sources/sources.controller";
import { createInstructionsRouter } from "./modules/instructions/instructions.controller";
import { createAgentTransactionsRouter } from "./modules/transactions/agent-transactions.controller";
import { createReimbursablesRouter } from "./modules/reimbursements/reimbursables.controller";
import { imagesRouter, transactionImagesRouter } from "./modules/images/images.controller";
import { cleanupUnusedImages } from "./modules/images/image-store";
import { merchantLogosRouter, transactionMerchantLogoRouter } from "./modules/merchant-logos/merchant-logos.controller";
import { startMerchantLogoJob } from "./modules/merchant-logos/scheduler";
import { createAgentTripsRouter } from "./modules/trips/agent-trips.controller";
import { createAgentLedgerRouter } from "./modules/transactions/agent-ledger.controller";
import { emailIngestRouter } from "./modules/email-ingest/email-ingest.controller";
import { startEmailIngestJob } from "./modules/email-ingest/poller";
import { simplygoRouter } from "./modules/simplygo/simplygo.controller";
import { startSimplyGoJob } from "./modules/simplygo/job";

const app = express();
const PORT = process.env.PORT || 4001;

// Middleware
app.use(cors());
app.use(express.json({ limit: "10mb" }));

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "data-service" });
});

// Routes
app.use("/api/chat", createChatRouter(prisma));
app.use("/api/transactions", transactionRouter);
app.use("/api/reimbursements", reimbursementRouter);
app.use("/api/analytics", analyticsRouter);
app.use("/api/trips", tripsRouter);
app.use("/api/wallet-accounts", walletAccountsRouter);
app.use("/api/trip-invitations", tripInvitationsRouter);
app.use("/api/auth", apiAuthRouter);
app.use("/api/agent", createInstructionsRouter(prisma));
app.use("/api/agent", hermesWorkflowRouter);
app.use("/api/agent/context", hermesContextRouter);
app.use("/api/agent/parser-factory", parserFactoryRouter);
app.use("/api/parser-runtime", parserRuntimeRouter);
app.use("/api/agent/accounts", accountsRouter);
app.use("/api/agent/sources", sourcesRouter);
app.use("/api/agent/transactions", transactionImagesRouter);
app.use("/api/agent/transactions", transactionMerchantLogoRouter);
app.use("/api/agent/merchant-logos", merchantLogosRouter);
app.use("/api/images", imagesRouter);
app.use("/api/agent/analytics", agentAnalyticsRouter);
app.use("/api/agent/transactions", createAgentTransactionsRouter(prisma));
app.use("/api/agent/reimbursables", createReimbursablesRouter(prisma));
app.use("/api/agent/rules", createRulesRouter());
app.use("/api/agent/trips", createAgentTripsRouter(prisma));
app.use("/api/agent/ledger", createAgentLedgerRouter(prisma));
app.use("/api/agent/email", emailIngestRouter);
app.use("/api/agent/simplygo", simplygoRouter);

// Error handling
app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    console.error("Error:", err);
    res.status(err.status || 500).json({
      error: err.message || "Internal server error",
    });
  },
);

app.listen(PORT, () => {
  console.log(`Data service listening on port ${PORT}`);
});

const cleanupTimer = setInterval(() => {
  void HermesWorkflowService.cleanupExpiredData().catch((error) =>
    console.error("Failed to clean expired Hermes workflow data:", error),
  );
  void cleanupUnusedImages(prisma).catch((error) =>
    console.error("Failed to clean unused images:", error),
  );
}, 60 * 60 * 1000);
cleanupTimer.unref();
// Merchant logos for new and old entries (modules/merchant-logos).
startMerchantLogoJob(prisma);
// Bank emails read every 5 minutes (modules/email-ingest).
startEmailIngestJob(prisma);
// The SimplyGo add-on's journey history, per user (modules/simplygo).
startSimplyGoJob(prisma);
void HermesWorkflowService.cleanupExpiredData().catch((error) =>
  console.error("Failed initial Hermes workflow cleanup:", error),
);
