"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { settingsHref } from "@/lib/settingsSections";

/** /settings on its own: a phone shows the section list; a wider screen opens the first section. */
export function SettingsIndex() {
  const router = useRouter();
  useEffect(() => {
    if (window.matchMedia("(min-width: 768px)").matches) router.replace(settingsHref("accounts"));
  }, [router]);
  return null;
}
