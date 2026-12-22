import { Prisma, type PrismaClient } from "@prisma/client";
import { globallyOff, liftForcedUpdatePauses, runSimplyGo, type Deps } from "./service";
import { syncJourneyRule } from "./journey-rule";

/**
 * Started by the data service: every 5 minutes, the users whose next SimplyGo
 * check is due (each user's slots are jittered and kept on their row, so a
 * restart doesn't move them). SIMPLYGO=off turns it off for everyone.
 */
export async function sweepSimplyGo(db: PrismaClient, now = new Date(), deps: Omit<Deps, "db" | "now"> = {}) {
  if (globallyOff()) return 0;
  const due = await db.simplyGoConnection.findMany({
    // No email yet, but a first sign-in whose card check is still to be made (otp): due too.
    where: { enabled: true, stopped: false, OR: [{ email: { not: null } }, { otp: { not: Prisma.DbNull } }], nextRunAt: { lte: now } },
    select: { userId: true },
  });
  for (const { userId } of due) await runSimplyGo(userId, { ...deps, db, now });
  return due.length;
}

/** Every connection's MRT/Bus rule made or removed to match its switch. */
export async function syncJourneyRules(db: PrismaClient) {
  const rows = await db.simplyGoConnection.findMany({ select: { userId: true } });
  for (const { userId } of rows) await syncJourneyRule(userId, db);
}

export function startSimplyGoJob(db: PrismaClient, intervalMs = Number(process.env.SIMPLYGO_SWEEP_MS) || 5 * 60 * 1000) {
  if (globallyOff()) return;
  let sweeping = false;
  const tick = () => {
    if (sweeping) return;
    sweeping = true;
    void sweepSimplyGo(db)
      .catch((error) => console.error("SimplyGo sweep failed:", (error as Error)?.name))
      .finally(() => (sweeping = false));
  };
  setInterval(tick, intervalMs).unref();
  // Pauses from a forced update Fortuna didn't tell apart before are lifted before the first sweep.
  void liftForcedUpdatePauses(db)
    .then((lifted) => lifted && console.log(`SimplyGo: lifted ${lifted} forced-update pause(s).`))
    .catch((error) => console.error("SimplyGo pause lift failed:", (error as Error)?.name));
  // The MRT/Bus rule follows the switch from the start, not only from the next check.
  void syncJourneyRules(db).catch((error) => console.error("SimplyGo journey rule sync failed:", (error as Error)?.name));
  setTimeout(tick, 60_000).unref();
}
