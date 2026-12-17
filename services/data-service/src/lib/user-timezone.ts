import prisma from "./prisma";
import { DEFAULT_TIME_ZONE, resolveToday } from "../modules/analytics/month-to-date";

/**
 * The user's time zone (Settings › Account › Time zone): where their "today",
 * "this week" and "the month so far" start. An IANA name, Singapore by
 * default. With "Use device time zone" on, the apps keep it set to the
 * device's zone, so the server always has a concrete one.
 */

/** Whether the text is an IANA zone Node knows. */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The user's zone, or the default when they have none or it isn't a known zone. */
export async function userTimeZone(userId: string): Promise<string> {
  const settings = await prisma.userSettings.findUnique({ where: { userId }, select: { timezone: true } });
  return isTimeZone(settings?.timezone) ? settings.timezone : DEFAULT_TIME_ZONE;
}

/** A `today=YYYY-MM-DD` the client sent, else today in the user's zone. */
export async function userToday(userId: string, requested?: unknown, now: Date = new Date()): Promise<string> {
  if (resolveToday(requested, now, "UTC") === requested) return requested as string;
  return resolveToday(undefined, now, await userTimeZone(userId));
}
