/**
 * The user's time zone (Settings › Account › Time zone), shared by web and
 * mobile. Moments in time (when something was staged, synced, used or
 * expires) are shown as the calendar day and clock time in this zone, the
 * same on the server and in the browser so a page doesn't change on load.
 * Transaction dates are calendar days already and never move with it (see
 * dates.ts).
 *
 * Every function takes the zone explicitly; nothing here reads the device's
 * zone except deviceTimeZone().
 */
import { formatDay } from "./dates";

export const DEFAULT_TIME_ZONE = "Asia/Singapore";

/**
 * What Settings stores: the chosen zone, and whether to follow the device
 * instead. Following the device never saves its zone: each browser or phone
 * shows its own, so two devices in different zones don't overwrite each
 * other. The saved zone changes only when the user picks one, and server work
 * with no device behind it (scheduled jobs, notifications) uses it.
 */
export interface TimeZonePreference {
  /** IANA name, e.g. "Asia/Singapore": the zone last picked by hand. */
  timezone: string;
  /** Follow the browser or phone's zone instead of the chosen one. */
  useDevice: boolean;
}

export const DEFAULT_TIME_ZONE_PREFERENCE: TimeZonePreference = { timezone: DEFAULT_TIME_ZONE, useDevice: false };

const formatters = new Map<string, Intl.DateTimeFormat>();

const formatterFor = (zone: string) => {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
};

/** Whether the text is an IANA zone this runtime knows ("Asia/Singapore", "UTC"). */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim() || value.length > 64) return false;
  try {
    formatterFor(value);
    return true;
  } catch {
    return false;
  }
}

/** The browser or phone's zone, or Singapore when it can't be read. */
export function deviceTimeZone(): string {
  try {
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/**
 * How a device tells the server its zone when following it: the browser in a
 * cookie (so the server's render matches the page), the phone in a header on
 * each request. Neither is saved.
 */
export const DEVICE_TIME_ZONE_COOKIE = "fortuna_device_tz";
export const DEVICE_TIME_ZONE_HEADER = "x-fortuna-time-zone";

/**
 * The zone a request is answered in: the zone the device sent when following
 * it, else the saved one. Unlike effectiveTimeZone it never reads the
 * runtime's own zone, which on the server is the host's.
 */
export function requestTimeZone(
  preference: Partial<TimeZonePreference> | null | undefined,
  device: string | null | undefined,
): string {
  return effectiveTimeZone(preference, preference?.useDevice && isTimeZone(device) ? device : "");
}

/**
 * What a change from Settings saves: a zone only when it is picked by hand,
 * and the switch as set. A zone sent with useDevice: true (older app builds
 * sent the device's) is ignored, so following the device never overwrites
 * the saved zone. Throws on a zone this runtime doesn't know.
 */
export function timeZoneSettingsChange(input: { timezone?: unknown; useDevice?: unknown }): {
  timezone?: string;
  useDeviceTimezone?: boolean;
} {
  const picked = input.useDevice === true ? undefined : input.timezone;
  if (picked !== undefined && !isTimeZone(picked)) throw new Error("Choose a time zone from the list");
  return {
    ...(picked !== undefined ? { timezone: picked } : {}),
    ...(typeof input.useDevice === "boolean" ? { useDeviceTimezone: input.useDevice } : {}),
  };
}

/** The zone to show dates in: the device's when following it, else the chosen one (Singapore by default). */
export function effectiveTimeZone(
  preference: Partial<TimeZonePreference> | null | undefined,
  device: string = deviceTimeZone(),
): string {
  if (preference?.useDevice && isTimeZone(device)) return device;
  return isTimeZone(preference?.timezone) ? preference.timezone : DEFAULT_TIME_ZONE;
}

/** A stored preference made safe: an unknown zone becomes Singapore. */
export const cleanTimeZonePreference = (value: { timezone?: unknown; useDevice?: unknown } | null | undefined): TimeZonePreference => ({
  timezone: isTimeZone(value?.timezone) ? value.timezone : DEFAULT_TIME_ZONE,
  useDevice: value?.useDevice === true,
});

export interface ZonedParts {
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const toDate = (value: Date | string | number | null | undefined) => {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** The wall-clock parts of a moment in the zone; null for something that isn't a date. */
export function zonedParts(value: Date | string | number | null | undefined, zone: string): ZonedParts | null {
  const date = toDate(value);
  if (!date) return null;
  const formatter = formatterFor(isTimeZone(zone) ? zone : DEFAULT_TIME_ZONE);
  let fields: Record<string, number> = {};
  if (typeof formatter.formatToParts === "function") {
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== "literal") fields[part.type] = Number(part.value);
    }
  } else {
    // "12/17/2026, 07:30:00" where formatToParts is missing.
    const m = /(\d+)\/(\d+)\/(\d+),?\s+(\d+):(\d+):(\d+)/.exec(formatter.format(date));
    if (!m) return null;
    fields = { month: +m[1], day: +m[2], year: +m[3], hour: +m[4], minute: +m[5], second: +m[6] };
  }
  return {
    year: fields.year,
    month: fields.month,
    day: fields.day,
    hour: fields.hour === 24 ? 0 : fields.hour,
    minute: fields.minute,
    second: fields.second,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** The calendar day of a moment in the zone, as YYYY-MM-DD ("" for nothing). */
export function dayKeyIn(value: Date | string | number | null | undefined, zone: string): string {
  const p = zonedParts(value, zone);
  return p ? `${p.year}-${pad(p.month)}-${pad(p.day)}` : "";
}

/** Today in the zone, as YYYY-MM-DD. */
export const todayIn = (zone: string, now: Date = new Date()) => dayKeyIn(now, zone);

/** The current year in the zone. */
export const yearIn = (zone: string, now: Date = new Date()) => Number(todayIn(zone, now).slice(0, 4));

/** Adds days to a YYYY-MM-DD key. */
export function shiftDay(day: string, offset: number) {
  const date = new Date(`${day.slice(0, 10)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/**
 * The day a moment falls on in the zone: "17 Dec 2026", or "17 Dec" with
 * withYear false (or "auto": the year only when it isn't this year there).
 * "" for nothing.
 */
export function formatDayIn(
  value: Date | string | number | null | undefined,
  zone: string,
  withYear: boolean | "auto" = true,
  now: Date = new Date(),
): string {
  const key = dayKeyIn(value, zone);
  if (!key) return value == null ? "" : String(value);
  const showYear = withYear === "auto" ? key.slice(0, 4) !== todayIn(zone, now).slice(0, 4) : withYear;
  return formatDay(key, showYear);
}

/** The clock time of a moment in the zone, 24-hour: "07:30". */
export function formatTimeIn(value: Date | string | number | null | undefined, zone: string): string {
  const p = zonedParts(value, zone);
  return p ? `${pad(p.hour)}:${pad(p.minute)}` : "";
}

/** Day and time of a moment in the zone: "17 Dec 2026, 07:30" (withYear as in formatDayIn). */
export function formatDateTimeIn(
  value: Date | string | number | null | undefined,
  zone: string,
  withYear: boolean | "auto" = true,
  now: Date = new Date(),
): string {
  const day = formatDayIn(value, zone, withYear, now);
  const time = formatTimeIn(value, zone);
  return day && time ? `${day}, ${time}` : day;
}

/** The zone's offset from UTC at that moment, in minutes (Singapore: 480). */
export function offsetMinutes(zone: string, at: Date = new Date()): number {
  const p = zonedParts(at, zone);
  if (!p) return 0;
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** "GMT+8", "GMT-5", "GMT+5:30", "GMT". */
export function offsetLabel(zone: string, at: Date = new Date()): string {
  const minutes = offsetMinutes(zone, at);
  if (!minutes) return "GMT";
  const sign = minutes > 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `GMT${sign}${Math.floor(abs / 60)}${abs % 60 ? `:${pad(abs % 60)}` : ""}`;
}

/** "Asia/Singapore" → "Singapore", "America/Argentina/Buenos_Aires" → "Buenos Aires". */
export const zoneCity = (zone: string) => (zone.split("/").pop() || zone).replace(/_/g, " ");

/** How a zone reads in the picker: "Singapore (Asia) · GMT+8". */
export function timeZoneLabel(zone: string, at: Date = new Date()): string {
  const region = zone.includes("/") ? zone.split("/")[0] : "";
  return `${zoneCity(zone)}${region ? ` (${region.replace(/_/g, " ")})` : ""} · ${offsetLabel(zone, at)}`;
}

/** Used where the runtime can't list its zones (some phone engines). */
const COMMON_ZONES = [
  "Pacific/Honolulu", "America/Anchorage", "America/Los_Angeles", "America/Vancouver", "America/Denver",
  "America/Phoenix", "America/Chicago", "America/Mexico_City", "America/New_York", "America/Toronto",
  "America/Bogota", "America/Lima", "America/Santiago", "America/Sao_Paulo", "America/Argentina/Buenos_Aires",
  "Atlantic/Reykjavik", "Europe/London", "Europe/Dublin", "Europe/Lisbon", "Europe/Paris", "Europe/Berlin",
  "Europe/Amsterdam", "Europe/Madrid", "Europe/Rome", "Europe/Zurich", "Europe/Stockholm", "Europe/Athens",
  "Europe/Istanbul", "Europe/Moscow", "Africa/Cairo", "Africa/Johannesburg", "Africa/Lagos", "Africa/Nairobi",
  "Asia/Dubai", "Asia/Karachi", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Dhaka", "Asia/Yangon", "Asia/Bangkok",
  "Asia/Jakarta", "Asia/Ho_Chi_Minh", "Asia/Kuala_Lumpur", "Asia/Singapore", "Asia/Manila", "Asia/Hong_Kong",
  "Asia/Shanghai", "Asia/Taipei", "Asia/Seoul", "Asia/Tokyo", "Australia/Perth", "Australia/Adelaide",
  "Australia/Brisbane", "Australia/Sydney", "Australia/Melbourne", "Pacific/Auckland", "Pacific/Fiji", "UTC",
];

/** Every zone the runtime knows (or a list of common ones), each with its picker label, by offset then name. */
export function timeZoneOptions(at: Date = new Date()): Array<{ value: string; label: string; offset: number }> {
  let zones: string[] = [];
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
    if (Array.isArray(list) && list.length) zones = [...list];
  } catch {
    // Fall back to the common list.
  }
  if (!zones.length) zones = COMMON_ZONES.filter(isTimeZone);
  if (!zones.includes("UTC")) zones.push("UTC");
  return zones
    .map((zone) => ({ value: zone, label: timeZoneLabel(zone, at), offset: offsetMinutes(zone, at) }))
    .sort((a, b) => a.offset - b.offset || a.value.localeCompare(b.value));
}

/** Picker search: matches the zone name, its city or the offset ("sing", "new york", "+8"). */
export function matchesTimeZone(option: { value: string; label: string }, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/_/g, " ");
  if (!q) return true;
  return `${option.value.replace(/_/g, " ")} ${option.label}`.toLowerCase().includes(q);
}
