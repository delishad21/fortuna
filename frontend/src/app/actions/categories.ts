"use server";

import { auth } from "@/lib/actionAuth";
import { prisma } from "@/lib/db/client";
import { TRIP_CATEGORY_DEFINITIONS } from "@/lib/tripCategories";
import { CATEGORY_ICONS, CATEGORY_NAME_ICONS } from "@/lib/categoryIcons";

export interface Category {
  id: string;
  name: string;
  color: string;
  /** A key from shared/categoryIcons.ts (or an older name it resolves). */
  icon: string;
  tripOnly?: boolean;
  /** Its spending counts in totals and analytics (Settings › Categories). */
  countInSpending?: boolean;
  /** Management scope: whether trip entries use it, so deleting it asks where they go. */
  inUse?: boolean;
  /** Management scope: ledger transactions in it. */
  transactionCount?: number;
  /** Management scope: trip entries in it (spending, or leftover converted into it). */
  tripEntryCount?: number;
}

const knownIcon = (icon: string | undefined) =>
  icon !== undefined && CATEGORY_ICONS.some((option) => option.key === icon) ? icon : undefined;

async function ensureTripCategories(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { tripCategoriesSeeded: true },
  });
  if (user.tripCategoriesSeeded) return;
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.user.updateMany({
      where: { id: userId, tripCategoriesSeeded: false },
      data: { tripCategoriesSeeded: true },
    });
    if (!claimed.count) return;
    const existing = await tx.category.findMany({ where: { userId }, select: { name: true } });
    const names = new Set(existing.map(({ name }) => name.trim().toLowerCase()));
    await tx.category.createMany({
      data: TRIP_CATEGORY_DEFINITIONS.filter(({ name }) => !names.has(name.toLowerCase())).map((item) => ({
        userId,
        ...item,
        tripOnly: true,
        isDefault: true,
        icon: CATEGORY_NAME_ICONS[item.name.toLowerCase()] || "tag",
      })),
      skipDuplicates: true,
    });
  });
}

export async function getCategories(options?: {
  scope?: "main" | "trips" | "settings" | "management";
}): Promise<Category[]> {
  const session = await auth();

  if (!session?.user?.id) {
    return [];
  }

  const scope = options?.scope || "main";
  const includeTrips = scope === "trips" || scope === "management";
  if (includeTrips) {
    await ensureTripCategories(session.user.id);
  }

  const categories = await prisma.category.findMany({
    where: {
      userId: session.user.id,
      ...(includeTrips ? {} : { tripOnly: false }),
    },
    select: {
      id: true,
      name: true,
      color: true,
      icon: true,
      tripOnly: true,
      countInSpending: true,
    },
    orderBy: {
      name: "asc",
    },
  });

  if (scope !== "management") return categories;
  const counts = await prisma.$queryRaw<{ id: string; transactions: number; trip_entries: number }[]>`
    SELECT c.id,
      (SELECT count(*) FROM transactions t WHERE t.user_id = c.user_id AND t.category_id = c.id)::int AS transactions,
      (SELECT count(*) FROM trip_entries e JOIN trips tr ON tr.id = e.trip_id
        WHERE tr.user_id = c.user_id AND
          (e.category_id = c.id OR e.metadata #>> '{linkage,leftoverCategoryId}' = c.id))::int AS trip_entries
    FROM categories c WHERE c.user_id = ${session.user.id}`;
  const byId = new Map(counts.map((row) => [row.id, row]));
  return categories.map((category) => {
    const row = byId.get(category.id);
    return {
      ...category,
      inUse: (row?.trip_entries ?? 0) > 0,
      transactionCount: row?.transactions ?? 0,
      tripEntryCount: row?.trip_entries ?? 0,
    };
  });
}

export async function createCategory(
  name: string,
  color: string,
  icon?: string,
  tripOnly = false,
): Promise<Category> {
  const session = await auth();

  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }

  name = name.trim();
  if (!name) throw new Error("Category name is required");
  if (tripOnly) await ensureTripCategories(session.user.id);

  const category = await prisma.category.create({
    data: {
      userId: session.user.id,
      name,
      tripOnly,
      color,
      // Unset ("category") shows the icon for the name, if it's a known one.
      ...(knownIcon(icon) ? { icon } : {}),
    },
    select: {
      id: true,
      name: true,
      color: true,
      icon: true,
      tripOnly: true,
      countInSpending: true,
    },
  });

  return category;
}

/**
 * Deletes a category, first moving what uses it to `moveTo`: its ledger
 * transactions, trip entries (and leftovers converted into it), learned
 * patterns and the import rules that set it. Without `moveTo` its
 * transactions are left without a category; trip entries always need one.
 */
export async function deleteCategory(categoryId: string, moveTo?: string): Promise<void> {
  const userId = (await auth())?.user?.id;
  if (!userId) throw new Error("Not authenticated");

  await prisma.$transaction(async (tx) => {
    const [category] = await tx.$queryRaw<{ name: string }[]>`
      SELECT name FROM categories WHERE id = ${categoryId} AND user_id = ${userId} FOR UPDATE`;
    if (!category) throw new Error("Category not found or unauthorized");
    const target = moveTo
      ? await tx.category.findFirst({ where: { userId, id: moveTo }, select: { id: true, name: true, tripOnly: true } })
      : null;
    if (moveTo && (moveTo === categoryId || !target)) {
      throw new Error("Choose a different category from your list.");
    }
    const targetId = target?.id ?? null;
    const transactions = await tx.transaction.count({ where: { userId, categoryId } });
    if (target?.tripOnly && transactions) {
      throw new Error("Trip-only categories can't hold ledger entries. Choose one of your main categories.");
    }
    const entries = await tx.$executeRaw`
      UPDATE trip_entries e SET
        category_id = CASE WHEN e.category_id = ${categoryId} THEN ${targetId} ELSE e.category_id END,
        metadata = CASE WHEN e.metadata #>> '{linkage,leftoverCategoryId}' = ${categoryId}
          THEN jsonb_set(e.metadata, '{linkage,leftoverCategoryId}', to_jsonb(${targetId ?? ""}::text))
          ELSE e.metadata END
      FROM trips t WHERE t.id = e.trip_id AND t.user_id = ${userId}
        AND (e.category_id = ${categoryId} OR e.metadata #>> '{linkage,leftoverCategoryId}' = ${categoryId})`;
    if (entries && !target) throw new Error("Category in use. Refresh and choose where to move its entries.");
    if (target) {
      await tx.transaction.updateMany({ where: { userId, categoryId }, data: { categoryId: target.id } });
      await tx.$executeRaw`
        UPDATE transactions SET reimbursement_remainder_category_id = ${target.id}
        WHERE user_id = ${userId} AND reimbursement_remainder_category_id = ${categoryId}`;
      await tx.classificationPattern.updateMany({ where: { userId, categoryId }, data: { categoryId: target.id } });
    }
    await tx.$executeRaw`
      UPDATE import_rules SET set_category_name = ${target?.name ?? null}, updated_at = now()
      WHERE user_id = ${userId} AND set_category_name = ${category.name}`;
    await tx.category.delete({ where: { id: categoryId } });
  });
}

/** Whether a category's spending counts in totals and analytics. */
export async function setCategoryCountInSpending(categoryId: string, countInSpending: boolean): Promise<Category> {
  const userId = (await auth())?.user?.id;
  if (!userId) throw new Error("Not authenticated");
  const { count } = await prisma.category.updateMany({
    where: { id: categoryId, userId },
    data: { countInSpending: countInSpending === true },
  });
  if (!count) throw new Error("Category not found or unauthorized");
  return prisma.category.findUniqueOrThrow({
    where: { id: categoryId },
    select: { id: true, name: true, color: true, icon: true, tripOnly: true, countInSpending: true },
  });
}

export async function updateCategory(
  categoryId: string,
  name: string,
  color: string,
  icon?: string,
): Promise<Category> {
  const session = await auth();

  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }

  // Verify the category belongs to the user before updating
  const existingCategory = await prisma.category.findFirst({
    where: {
      id: categoryId,
      userId: session.user.id,
    },
  });

  if (!existingCategory) {
    throw new Error("Category not found or unauthorized");
  }

  const nextName = name.trim();

  if (!nextName) {
    throw new Error("Category name is required");
  }

  const category = await prisma.category.update({
    where: {
      id: categoryId,
    },
    data: {
      name: nextName,
      color,
      ...(knownIcon(icon) ? { icon } : {}),
    },
    select: {
      id: true,
      name: true,
      color: true,
      icon: true,
      tripOnly: true,
      countInSpending: true,
    },
  });

  return category;
}
