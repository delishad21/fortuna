"use server";

import { auth } from "@/lib/actionAuth";
import { prisma } from "@/lib/db/client";
import { compare, hash } from "bcryptjs";
import { effectiveWorkflowMode, isWorkflowMode, type WorkflowMode } from "@/lib/workflow";
import {
  cleanTimeZonePreference,
  DEFAULT_TIME_ZONE_PREFERENCE,
  requestTimeZone,
  timeZoneSettingsChange,
  type TimeZonePreference,
} from "@/lib/timezone";
import { deviceTimeZoneOfRequest } from "@/lib/requestTimeZone";

export interface UserProfile {
  id: string;
  name: string | null;
  username: string;
  email: string | null;
  baseCurrency: string;
  autoLabelEnabled: boolean;
  autoLabelThreshold: number;
  /** Categories whose "Count in spending" is off (kept for older phone builds). */
  analyticsExcludedCategoryIds: string[];
  /** Reimbursable spending counts as the user's own until repaid (default: shown apart). */
  analyticsCountReimbursable: boolean;
}

const parseCategoryIdList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
};

const categoriesLeftOutOfSpending = async (userId: string) =>
  (
    await prisma.category.findMany({ where: { userId, countInSpending: false }, select: { id: true }, orderBy: { name: "asc" } })
  ).map((category) => category.id);

export async function getCurrentUser(): Promise<UserProfile | null> {
  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      name: true,
      username: true,
      email: true,
      settings: {
        select: {
          currency: true,
          autoLabelEnabled: true,
          autoLabelThreshold: true,
          analyticsCountReimbursable: true,
        },
      },
    },
  });
  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    baseCurrency: user.settings?.currency || "SGD",
    autoLabelEnabled: user.settings?.autoLabelEnabled ?? false,
    autoLabelThreshold: Number(user.settings?.autoLabelThreshold ?? 0.5),
    analyticsExcludedCategoryIds: await categoriesLeftOutOfSpending(user.id),
    analyticsCountReimbursable: user.settings?.analyticsCountReimbursable ?? false,
  };
}

export async function updateUserProfile(
  data: Pick<UserProfile, "name" | "username" | "email">,
): Promise<UserProfile> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }

  const existingByUsername = await prisma.user.findFirst({
    where: {
      username: data.username,
      id: { not: session.user.id },
    },
    select: { id: true },
  });

  if (existingByUsername) {
    throw new Error("Username already in use");
  }

  if (data.email) {
    const existingByEmail = await prisma.user.findFirst({
      where: {
        email: data.email,
        id: { not: session.user.id },
      },
      select: { id: true },
    });

    if (existingByEmail) {
      throw new Error("Email already in use");
    }
  }

  const user = await prisma.user.update({
    where: { id: session.user.id },
    data: {
      name: data.name,
      username: data.username,
      email: data.email,
    },
    select: {
      id: true,
      name: true,
      username: true,
      email: true,
      settings: {
        select: {
          currency: true,
          autoLabelEnabled: true,
          autoLabelThreshold: true,
          analyticsCountReimbursable: true,
        },
      },
    },
  });
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    baseCurrency: user.settings?.currency || "SGD",
    autoLabelEnabled: user.settings?.autoLabelEnabled ?? false,
    autoLabelThreshold: Number(user.settings?.autoLabelThreshold ?? 0.5),
    analyticsExcludedCategoryIds: await categoriesLeftOutOfSpending(user.id),
    analyticsCountReimbursable: user.settings?.analyticsCountReimbursable ?? false,
  };
}

export async function updateAutoLabelSettings(
  autoLabelEnabled: boolean,
  autoLabelThreshold: number,
) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }

  const normalizedThreshold = Number(
    Math.min(1, Math.max(0, Number(autoLabelThreshold || 0.5))).toFixed(2),
  );

  const settings = await prisma.userSettings.upsert({
    where: { userId: session.user.id },
    create: {
      userId: session.user.id,
      autoLabelEnabled,
      autoLabelThreshold: normalizedThreshold,
    },
    update: {
      autoLabelEnabled,
      autoLabelThreshold: normalizedThreshold,
    },
    select: {
      autoLabelEnabled: true,
      autoLabelThreshold: true,
    },
  });

  return {
    autoLabelEnabled: settings.autoLabelEnabled,
    autoLabelThreshold: Number(settings.autoLabelThreshold),
  };
}

/**
 * Sets "Count in spending" off for exactly these categories and on for the
 * rest. Older phone builds still send the whole list; Settings › Categories
 * now sets each category on its own (setCategoryCountInSpending).
 */
export async function updateAnalyticsExcludedCategories(categoryIds: string[]) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }
  const userId = session.user.id;
  const ids = parseCategoryIdList(categoryIds);
  await prisma.$transaction([
    prisma.category.updateMany({ where: { userId, id: { in: ids } }, data: { countInSpending: false } }),
    prisma.category.updateMany({ where: { userId, id: { notIn: ids } }, data: { countInSpending: true } }),
  ]);
  return { analyticsExcludedCategoryIds: await categoriesLeftOutOfSpending(userId) };
}

/** Whether analytics count reimbursable spending as the user's own (Settings → Analytics). */
export async function updateAnalyticsCountReimbursable(countAsOwn: boolean) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }
  const settings = await prisma.userSettings.upsert({
    where: { userId: session.user.id },
    create: { userId: session.user.id, analyticsCountReimbursable: countAsOwn === true },
    update: { analyticsCountReimbursable: countAsOwn === true },
    select: { analyticsCountReimbursable: true },
  });
  return { analyticsCountReimbursable: settings.analyticsCountReimbursable };
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { password: true },
  });

  if (!user?.password) {
    throw new Error("Password not set");
  }

  const valid = await compare(currentPassword, user.password);
  if (!valid) {
    throw new Error("Current password is incorrect");
  }

  const hashed = await hash(newPassword, 12);
  await prisma.user.update({
    where: { id: session.user.id },
    data: { password: hashed },
  });

  return { success: true };
}

/**
 * How the user mainly works (Settings → Workflow): the mode chosen, or until
 * then daily for someone with assistant entries and statements otherwise.
 * It only changes emphasis; nothing is hidden.
 */
export async function getWorkflowPreference(): Promise<{ mode: WorkflowMode; chosen: boolean }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const userId = session.user.id;
  const settings = await prisma.userSettings.findUnique({ where: { userId }, select: { workflowMode: true } });
  if (isWorkflowMode(settings?.workflowMode)) return { mode: settings.workflowMode, chosen: true };
  const assistant = await prisma.transaction.findFirst({ where: { userId, entrySource: "assistant" }, select: { id: true } });
  return { mode: effectiveWorkflowMode(null, Boolean(assistant)), chosen: false };
}

export async function setWorkflowMode(mode: WorkflowMode): Promise<{ mode: WorkflowMode; chosen: boolean }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  if (!isWorkflowMode(mode)) throw new Error("Choose daily or statements");
  await prisma.userSettings.upsert({
    where: { userId: session.user.id },
    create: { userId: session.user.id, workflowMode: mode },
    update: { workflowMode: mode },
  });
  return { mode, chosen: true };
}

/**
 * The time zone setting (Settings › Account): the zone picked by hand,
 * Singapore by default, and whether to follow the device instead. Signed
 * out, Singapore.
 */
export async function getTimeZonePreference(): Promise<TimeZonePreference> {
  const session = await auth();
  if (!session?.user?.id) return DEFAULT_TIME_ZONE_PREFERENCE;
  const settings = await prisma.userSettings.findUnique({
    where: { userId: session.user.id },
    select: { timezone: true, useDeviceTimezone: true },
  });
  return cleanTimeZonePreference({ timezone: settings?.timezone, useDevice: settings?.useDeviceTimezone });
}

/**
 * The zone this request shows dates and "today" in: the device's own (sent
 * by the browser's cookie or the phone's header) while following the device,
 * else the saved zone.
 */
export async function getRequestTimeZone(): Promise<string> {
  return requestTimeZone(await getTimeZonePreference(), await deviceTimeZoneOfRequest());
}

/**
 * Picks a zone by hand or turns "Use device time zone" on or off. The saved
 * zone changes only on a pick: following the device never saves its zone, so
 * devices in different zones don't overwrite each other. Older app builds
 * sent the device's zone along with useDevice: true; that zone is ignored.
 */
export async function setTimeZonePreference(input: { timezone?: string; useDevice?: boolean }): Promise<TimeZonePreference> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  const data = timeZoneSettingsChange(input);
  const settings = await prisma.userSettings.upsert({
    where: { userId: session.user.id },
    create: { userId: session.user.id, ...data },
    update: data,
    select: { timezone: true, useDeviceTimezone: true },
  });
  return cleanTimeZonePreference({ timezone: settings.timezone, useDevice: settings.useDeviceTimezone });
}
