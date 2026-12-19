import type { PrismaClient } from "@prisma/client";
import { globallyOff, liftForcedUpdatePauses, runSimplyGo, type Deps } from "./service";

/**
 * Started by the data service: every 5 minutes, the users whose next SimplyGo
 * check is due (each user's slots are jittered and kept on their row, so a
 * restart doesn't move them). SIMPLYGO=off turns it off for everyone.
 */
export async function sweepSimplyGo(db: PrismaClient, now = new Date(), deps: Omit<Deps, "db" | "now"> = {}) {
  if (globallyOff()) return 0;
  const due = await db.simplyGoConnection.findMany({
    where: { enabled: true, stopped: false, email: { not: null }, nextRunAt: { lte: now } },
    select: { userId: true },
  });
  for (const { userId } of due) await runSimplyGo(userId, { ...deps, db, now });
  return due.length;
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
  setTimeout(tick, 60_000).unref();
}
