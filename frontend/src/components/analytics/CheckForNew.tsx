"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { checkForNewEntries } from "@/app/actions/newEntries";
import { newEntriesNotice, type NewEntriesNotice } from "@/lib/newEntries";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

/**
 * The dashboard's Check for new, as pulling down is on the phone: asks the
 * email reader and SimplyGo for new entries (gently; paused, stopped or
 * just-checked add-ons are skipped), then reloads. One short line says what
 * came in, or which check failed with a link to Connections.
 */
export function CheckForNew({ onChecked }: { onChecked: () => void | Promise<unknown> }) {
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
      await onChecked();
      setNotice(result ? newEntriesNotice(result) : { text: "Couldn't check for new entries", tone: "red" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {notice ? (
        <span role="status" className={cn("whitespace-nowrap text-sm", notice.tone === "red" ? "text-red" : "text-dark-5 dark:text-dark-6")}>
          {notice.text}
          {notice.page ? (
            <>
              {" · "}
              <Link href="/settings/connections" className="font-semibold underline">
                Open
              </Link>
            </>
          ) : null}
        </span>
      ) : null}
      <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="h-4 w-4" />} isLoading={busy} onClick={() => void check()}>
        Check for new
      </Button>
    </>
  );
}
