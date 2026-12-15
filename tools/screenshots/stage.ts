// Stages a Citi statement (23 Nov – 14 Dec) for the demo user, as the assistant would.
//   (cd services/data-service && DATABASE_URL=... npx tsx ../../tools/screenshots/stage.ts)
import prisma from "../../services/data-service/src/lib/prisma";
import { HermesWorkflowService } from "../../services/data-service/src/modules/imports/hermes-workflow.service";

async function main() {
  const user = await prisma.user.findUniqueOrThrow({ where: { username: "demo" } });
  await prisma.importDraft.deleteMany({ where: { userId: user.id } });
  const cats = Object.fromEntries((await prisma.category.findMany({ where: { userId: user.id } })).map((c) => [c.name, c.id]));
  const raw: Array<[string, string, number, string?, string?]> = [
    ["2026-11-23", "GRAB *GRABFOOD SINGAPORE", 23.4, "Dining", "GrabFood"],
    ["2026-11-24", "NTUC FAIRPRICE TAMPINES", 61.85, "Groceries", "FairPrice"],
    ["2026-11-25", "NETFLIX.COM", 19.98, "Subscriptions", "Netflix"],
    ["2026-11-26", "SHOPEE SINGAPORE MP", 34.9, "Shopping"],
    ["2026-11-27", "SINGAPORE AIRLINES 618", 742.3, undefined],
    ["2026-12-02", "AMAZON.SG MARKETPLACE", 58.2, "Shopping", "Amazon"],
    ["2026-12-04", "TOAST BOX TAMPINES MALL", 8.6, "Dining", "Toast Box"],
    ["2026-12-06", "SPOTIFY P2D9F8", 11.98, "Subscriptions", "Spotify"],
    ["2026-12-08", "DIN TAI FUNG JEWEL", 76.3, "Dining", "Din Tai Fung"],
    ["2026-12-09", "GUARDIAN HEALTH BEDOK", 14.75, "Health"],
    ["2026-12-10", "UNIQLO 313 SOMERSET", 89.7, undefined],
    ["2026-12-11", "PAYMENT - THANK YOU", -612.4, undefined],
    ["2026-12-12", "GOLDEN VILLAGE PLAZA SING", 27, "Entertainment"],
    ["2026-12-14", "COLD STORAGE JEWEL", 44.15, "Groceries"],
  ];
  const rows = raw.map(([date, description, amount, cat, label]) => ({
    date: new Date(`${date}T00:00:00.000Z`).toISOString(),
    description,
    amountOut: amount > 0 ? amount : null,
    amountIn: amount < 0 ? -amount : null,
    currency: "SGD",
    accountIdentifier: "5425-XXXX-XXXX-4591",
    ...(cat ? { categoryId: cats[cat] } : {}),
    ...(label ? { label } : {}),
    metadata: {},
  }));
  const draft = await HermesWorkflowService.createDraftFromRows(
    user.id,
    { sourceFilename: "Citi_Rewards_2026-12.pdf", rows, rowsAreDistinct: true },
    { actorType: "system" } as any,
  );
  console.log("draft", draft.id, draft.rows.length);
}
main().finally(() => prisma.$disconnect());
