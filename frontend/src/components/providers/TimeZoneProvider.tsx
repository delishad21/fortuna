"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { setTimeZonePreference } from "@/app/actions/user";
import {
  DEFAULT_TIME_ZONE_PREFERENCE,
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

/**
 * The user's time zone for every page, passed down from the server so the
 * server's render and the browser's agree. With "Use device time zone" on,
 * the page first renders in the zone last saved; when the browser is
 * somewhere else, that zone is saved and the page re-renders in it.
 */
export function TimeZoneProvider({ initial, children }: { initial: TimeZonePreference; children: React.ReactNode }) {
  const router = useRouter();
  const [preference, setPreference] = useState(initial);

  useEffect(() => setPreference(initial), [initial]);

  useEffect(() => {
    if (!preference.useDevice) return;
    const device = deviceTimeZone();
    if (device === preference.timezone) return;
    setPreference({ timezone: device, useDevice: true });
    void setTimeZonePreference({ timezone: device, useDevice: true })
      .then(() => router.refresh())
      .catch(() => {});
  }, [preference.useDevice, preference.timezone, router]);

  const update = useCallback(
    async (input: { timezone?: string; useDevice?: boolean }) => {
      const next = await setTimeZonePreference({
        ...input,
        // Following the device keeps its zone, so the server's "today" is the device's too.
        ...(input.useDevice ? { timezone: deviceTimeZone() } : {}),
      });
      setPreference(next);
      router.refresh();
    },
    [router],
  );

  const value = useMemo(() => ({ zone: preference.timezone, preference, update }), [preference, update]);
  return <TimeZoneContext.Provider value={value}>{children}</TimeZoneContext.Provider>;
}

/** The zone to show moments in (staged, synced, expires …). */
export const useTimeZone = () => useContext(TimeZoneContext).zone;

export const useTimeZoneSettings = () => useContext(TimeZoneContext);

/** Today in the user's zone, as YYYY-MM-DD. */
export const useToday = () => todayIn(useTimeZone());
