import prisma from "../../lib/prisma";

/** The user's categories whose spending doesn't count ("Count in spending" off in Settings › Categories). */
export async function categoriesLeftOutOfSpending(userId: string): Promise<string[]> {
  const rows = await prisma.category.findMany({
    where: { userId, countInSpending: false },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
