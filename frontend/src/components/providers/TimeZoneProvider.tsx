"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { setTimeZonePreference } from "@/app/actions/user";
import {
  DEFAULT_TIME_ZONE_PREFERENCE,
  DEVICE_TIME_ZONE_COOKIE,
  deviceTimeZone,
  todayIn,
  type TimeZonePreference,
} from "@/lib/timezone";

type TimeZoneContextValue = {
  /** The zone dates are shown in now. */
  zone: string;
  preference: TimeZonePreference;
  /** Saves a change from Settings and re-renders the page in the new zone. */
  update: (input: { timezone?: string; useDevice?: boolean }) => Promise<void>;
};

const TimeZoneContext = createContext<TimeZoneContextValue>({
  zone: DEFAULT_TIME_ZONE_PREFERENCE.timezone,
  preference: DEFAULT_TIME_ZONE_PREFERENCE,
  update: async () => {},
});

/** Tells the server this browser's zone, for its render while following the device. Never saved. */
const rememberDeviceZone = (zone: string) => {
  document.cookie = `${DEVICE_TIME_ZONE_COOKIE}=${encodeURIComponent(zone)}; path=/; max-age=31536000; samesite=lax`;
};

/**
 * The user's time zone for every page, passed down from the server so the
 * server's render and the browser's agree. With "Use device time zone" on,
 * the server renders in the zone this browser last told it (a cookie); when
 * the browser is somewhere else now, the cookie is updated and the page
 * re-renders in the new zone. The browser's zone is never saved to the
 * account, so another device elsewhere keeps its own.
 */
export function TimeZoneProvider({
  initial,
  initialZone,
  children,
}: {
  initial: TimeZonePreference;
  /** The zone the server rendered in. */
  initialZone: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [preference, setPreference] = useState(initial);
  const [zone, setZone] = useState(initialZone);

  useEffect(() => {
    setPreference(initial);
    setZone(initialZone);
  }, [initial, initialZone]);

  // Re-render on the server once per zone, so a browser that refuses the cookie doesn't loop.
  const refreshedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!preference.useDevice) return;
    const device = deviceTimeZone();
    if (device === zone) return;
    rememberDeviceZone(device);
    setZone(device);
    if (refreshedFor.current === device) return;
    refreshedFor.current = device;
    router.refresh();
  }, [preference.useDevice, zone, router]);

  const update = useCallback(
    async (input: { timezone?: string; useDevice?: boolean }) => {
      if (input.useDevice) rememberDeviceZone(deviceTimeZone());
      const next = await setTimeZonePreference(input);
      setPreference(next);
      setZone(next.useDevice ? deviceTimeZone() : next.timezone);
      router.refresh();
    },
    [router],
  );

  const value = useMemo(() => ({ zone, preference, update }), [zone, preference, update]);
  return <TimeZoneContext.Provider value={value}>{children}</TimeZoneContext.Provider>;
}

/** The zone to show moments in (staged, synced, expires …). */
export const useTimeZone = () => useContext(TimeZoneContext).zone;

export const useTimeZoneSettings = () => useContext(TimeZoneContext);

/** Today in the user's zone, as YYYY-MM-DD. */
export const useToday = () => todayIn(useTimeZone());
