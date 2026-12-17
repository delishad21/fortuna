import type { PrismaClient } from "@prisma/client";
import { logoDevKey } from "./logo-sources";
import { runMerchantLogos, type LogoJobStats } from "./merchant-logos.service";
import { ANY_REVIEW } from "../../lib/ledger-scope";

/**
 * Runs the merchant-logo job in the data service (the only process with the
 * image store): shortly after new entries arrive, and every 15 minutes for
 * anything missed or due for another try. Nothing here blocks a write.
 */

let db: PrismaClient | null = null;
const running = new Map<string, Promise<LogoJobStats | null>>();
const queued = new Map<string, NodeJS.Timeout>();

/** Runs one user's pass unless one is already running; errors are logged, never thrown. */
export function runForUser(userId: string): Promise<LogoJobStats | null> {
  if (!db) return Promise.resolve(null);
  const current = running.get(userId);
  if (current) return current;
  const pass = runMerchantLogos(db, userId)
    .catch((error) => {
      console.error("Merchant logo job failed:", (error as Error).message);
      return null;
    })
    .finally(() => running.delete(userId));
  running.set(userId, pass);
  return pass;
}

/**
 * New entries for a user (an import, an assistant write): look for their
 * logos in a little while. A no-op outside the data service.
 */
export function scheduleMerchantLogos(userId: string, delayMs = 15000) {
  if (!db || queued.has(userId)) return;
  const timer = setTimeout(() => {
    queued.delete(userId);
    void runForUser(userId);
  }, delayMs);
  timer.unref();
  queued.set(userId, timer);
}

/** Users with entries not looked at yet, or merchants due for another try. */
async function usersWithWork(client: PrismaClient) {
  const now = new Date();
  const [unfiled, due] = await Promise.all([
    client.transaction.findMany({
      where: { ...ANY_REVIEW, logoCheckedAt: null, imageId: null, imageSource: null },
      select: { userId: true },
      distinct: ["userId"],
    }),
    client.merchantLogo.findMany({
      where: {
        OR: [
          { status: "pending", OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
          ...(logoDevKey() ? [{ status: "no_logo", domain: { not: null }, logoDevCheckedAt: null, logoSource: null }] : []),
        ],
      },
      select: { userId: true },
      distinct: ["userId"],
    }),
  ]);
  return [...new Set([...unfiled, ...due].map((row) => row.userId))];
}

export async function sweep() {
  if (!db) return;
  for (const userId of await usersWithWork(db)) await runForUser(userId);
}

/** Started by the data service. MERCHANT_LOGOS=off turns the job off. */
export function startMerchantLogoJob(client: PrismaClient, intervalMs = 15 * 60 * 1000) {
  if (process.env.MERCHANT_LOGOS === "off") return;
  db = client;
  const timer = setInterval(() => void sweep().catch(() => undefined), intervalMs);
  timer.unref();
  setTimeout(() => void sweep().catch(() => undefined), 30000).unref();
}
