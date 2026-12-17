import { cookies, headers } from "next/headers";
import { DEVICE_TIME_ZONE_COOKIE, DEVICE_TIME_ZONE_HEADER, isTimeZone } from "@/lib/timezone";

/**
 * The zone the device behind this request is in, when it says: the phone app
 * sends a header on every call, the browser keeps a cookie (TimeZoneProvider).
 * Null outside a request or when neither names a known zone. Only used while
 * "Use device time zone" is on; it is never saved.
 */
export async function deviceTimeZoneOfRequest(): Promise<string | null> {
  try {
    const fromHeader = (await headers()).get(DEVICE_TIME_ZONE_HEADER);
    if (isTimeZone(fromHeader)) return fromHeader;
    const raw = (await cookies()).get(DEVICE_TIME_ZONE_COOKIE)?.value;
    const fromCookie = raw ? decodeURIComponent(raw) : null;
    return isTimeZone(fromCookie) ? fromCookie : null;
  } catch {
    return null;
  }
}
