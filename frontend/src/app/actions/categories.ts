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
  inUse?: boolean;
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
    },
    orderBy: {
      name: "asc",
    },
  });

  if (scope !== "management") return categories;
  const used = await prisma.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM categories c
    WHERE c.user_id = ${session.user.id} AND c.trip_only AND EXISTS (
      SELECT 1 FROM trip_entries e JOIN trips t ON t.id = e.trip_id
      WHERE t.user_id = c.user_id AND
        (e.category_id = c.id OR e.metadata #>> '{linkage,leftoverCategoryId}' = c.id)
    )`;
  const ids = new Set(used.map(({ id }) => id));
  return categories.map((category) => ({ ...category, inUse: ids.has(category.id) }));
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
    },
  });

  return category;
}

export async function deleteCategory(categoryId: string, moveTo?: string): Promise<void> {
  const userId = (await auth())?.user?.id;
  if (!userId) throw new Error("Not authenticated");

  await prisma.$transaction(async (tx) => {
    const [category] = await tx.$queryRaw<{ trip_only: boolean }[]>`
      SELECT trip_only FROM categories WHERE id = ${categoryId} AND user_id = ${userId} FOR UPDATE`;
    if (!category) throw new Error("Category not found or unauthorized");
    if (category.trip_only) {
      if (moveTo && (moveTo === categoryId || !await tx.category.findFirst({ where: { userId, id: moveTo } }))) {
        throw new Error("Choose a different category from your list.");
      }
      const entries = await tx.$executeRaw`
        UPDATE trip_entries e SET
          category_id = CASE WHEN e.category_id = ${categoryId} THEN ${moveTo || null} ELSE e.category_id END,
          metadata = CASE WHEN e.metadata #>> '{linkage,leftoverCategoryId}' = ${categoryId}
            THEN jsonb_set(e.metadata, '{linkage,leftoverCategoryId}', to_jsonb(${moveTo || ""}::text))
            ELSE e.metadata END
        FROM trips t WHERE t.id = e.trip_id AND t.user_id = ${userId}
          AND (e.category_id = ${categoryId} OR e.metadata #>> '{linkage,leftoverCategoryId}' = ${categoryId})`;
      if (entries && !moveTo) throw new Error("Category in use. Refresh and choose where to move its entries.");
    }
    await tx.category.delete({ where: { id: categoryId } });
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
    },
  });

  return category;
}
