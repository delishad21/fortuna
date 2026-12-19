import { useCallback, useRef, useState } from "react";
import { useNavigation } from "@react-navigation/native";
import { newEntriesNotice, type NewEntriesCheck } from "../../frontend/shared/newEntries";
import { useApi } from "./api";
import { toast } from "./ui";

/**
 * Pull-to-refresh on the lists new entries land in (Home, Transactions,
 * Review): asks the email reader and SimplyGo for new entries (gently; the
 * server skips what's paused, stopped or checked a moment ago, and waits for
 * neither past 15 s), then reloads the screen. Quiet unless something came in
 * or a check failed; a failure links to its page. The add-ons' own Check now
 * buttons are unchanged.
 */
export function usePullToCheck(reload: () => unknown) {
  const { call } = useApi();
  const navigation = useNavigation<any>();
  const [refreshing, setRefreshing] = useState(false);
  const busy = useRef(false);
  const latest = useRef(reload);
  latest.current = reload;
  const onRefresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(true);
    try {
      // A request that fails outright (offline, timed out) just reloads; the screen shows its own error.
      const check = await call<NewEntriesCheck>("checkForNewEntries").catch(() => null);
      await Promise.resolve(latest.current()).catch(() => undefined);
      const notice = check ? newEntriesNotice(check) : null;
      if (notice)
        toast(
          notice.text,
          notice.tone,
          notice.page ? { label: "Open", onPress: () => navigation.navigate(notice.page === "email" ? "Gmail" : "SimplyGo") } : undefined,
        );
    } finally {
      busy.current = false;
      setRefreshing(false);
    }
  }, [call, navigation]);
  return { refreshing, onRefresh };
}
