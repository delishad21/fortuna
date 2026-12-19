"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { checkForNewEntries } from "@/app/actions/newEntries";
import { newEntriesNotice, type NewEntriesNotice } from "@/lib/newEntries";
import { HoverTooltip } from "@/components/ui/HoverTooltip";
import { cn } from "@/lib/utils";

/**
 * The dashboard header's Check for new, as pulling down Home is on the phone:
 * asks the email reader and SimplyGo for new entries (gently; paused, stopped
 * or just-checked add-ons are skipped, and no pause is cleared), then reloads.
 * One short line under the button says what came in, or which check failed
 * with a link to its card in Settings › Connections; nothing when everything was skipped.
 */
export function CheckForNew({ onChecked }: { onChecked: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NewEntriesNotice | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.page ? 8000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const check = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await checkForNewEntries().catch(() => null);
      await Promise.resolve(onChecked()).catch(() => undefined);
      setNotice(result ? newEntriesNotice(result) : { text: "Couldn't check for new entries", tone: "red" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex items-center">
      {/* The tooltip makes way for the result line, which sits in the same place. */}
      <HoverTooltip content={notice ? null : "Check for new"} side="bottom" widthClassName={notice ? "hidden!" : "whitespace-nowrap"}>
        <button
          type="button"
          onClick={() => void check()}
          disabled={busy}
          aria-label="Check for new"
          aria-busy={busy}
          className="flex items-center justify-center rounded-full p-2 text-dark-5 hover:bg-gray-2 disabled:cursor-wait dark:text-dark-6 dark:hover:bg-dark-2"
        >
          <RefreshCw className={cn("size-5", busy && "animate-spin")} />
        </button>
      </HoverTooltip>
      {notice ? (
        <div
          role="status"
          className={cn(
            "absolute right-0 top-full z-50 mt-2 whitespace-nowrap rounded-lg border border-stroke bg-white px-3 py-2 text-sm shadow-dropdown dark:border-stroke-dark dark:bg-gray-dark",
            notice.tone === "red" ? "text-red" : "text-dark dark:text-white",
          )}
        >
          {notice.text}
          {notice.page ? (
            <>
              {" · "}
              <Link href={`/settings/connections#${notice.page === "email" ? "gmail" : "simplygo"}`} className="font-semibold underline">
                Open
              </Link>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
