import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { useApi } from "./api";
import {
  cleanTimeZonePreference,
  DEFAULT_TIME_ZONE_PREFERENCE,
  deviceTimeZone,
  todayIn,
  type TimeZonePreference,
} from "../../frontend/shared/timezone";

/**
 * The user's time zone (Settings › Account › Time zone), the same setting as
 * on the web: Singapore unless changed, or the phone's own zone with "Use
 * device time zone" on. The last known one is kept on the phone so dates
 * don't jump on launch. Helpers outside React (ui.tsx's today and fmtWhen)
 * read currentTimeZone().
 */
const KEY = "fortuna.mobile.timezone";
const storage = {
  get: () => (Platform.OS === "web" ? Promise.resolve(localStorage.getItem(KEY)) : SecureStore.getItemAsync(KEY)),
  set: (value: string) =>
    Platform.OS === "web" ? Promise.resolve(localStorage.setItem(KEY, value)) : SecureStore.setItemAsync(KEY, value),
};

let current = DEFAULT_TIME_ZONE_PREFERENCE.timezone;

/** The zone dates are shown in now. */
export const currentTimeZone = () => current;

/** Today in the user's zone, as YYYY-MM-DD. */
export const userToday = () => todayIn(current);

type TimeZoneContextType = {
  zone: string;
  preference: TimeZonePreference;
  update: (input: { timezone?: string; useDevice?: boolean }) => Promise<void>;
};
const Context = createContext<TimeZoneContextType>({
  zone: current,
  preference: DEFAULT_TIME_ZONE_PREFERENCE,
  update: async () => {},
});

export function TimeZoneProvider({ children }: { children: React.ReactNode }) {
  const { call, session } = useApi();
  const [preference, setPreference] = useState<TimeZonePreference>(DEFAULT_TIME_ZONE_PREFERENCE);
  const apply = (next: TimeZonePreference) => {
    const clean = cleanTimeZonePreference(next);
    current = clean.timezone;
    setPreference(clean);
    void storage.set(JSON.stringify(clean)).catch(() => {});
  };
  useEffect(() => {
    void storage
      .get()
      .then((saved) => {
        if (saved) apply(JSON.parse(saved));
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!session) return;
    void call<TimeZonePreference>("getTimeZonePreference")
      .then(async (saved) => {
        // Following the phone: keep its zone on the server too, so "today" there is the phone's.
        const device = deviceTimeZone();
        if (saved?.useDevice && saved.timezone !== device) {
          apply({ timezone: device, useDevice: true });
          apply(await call<TimeZonePreference>("setTimeZonePreference", { timezone: device, useDevice: true }));
        } else if (saved) apply(saved);
      })
      .catch(() => {
        // Keep the saved zone; older servers don't have the setting.
      });
  }, [call, session]);
  const update = useCallback(
    async (input: { timezone?: string; useDevice?: boolean }) => {
      apply(
        await call<TimeZonePreference>("setTimeZonePreference", {
          ...input,
          ...(input.useDevice ? { timezone: deviceTimeZone() } : {}),
        }),
      );
    },
    [call],
  );
  return <Context.Provider value={{ zone: preference.timezone, preference, update }}>{children}</Context.Provider>;
}

export const useTimeZoneSettings = () => useContext(Context);
export const useTimeZone = () => useContext(Context).zone;
