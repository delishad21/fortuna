"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { SETTINGS_SECTIONS, settingsHref, settingsSectionOf } from "@/lib/settingsSections";

/**
 * The Settings section list: a left column on desktop; on a phone it is the
 * /settings page itself and hides once a section is open.
 */
export function SettingsNav() {
  const active = settingsSectionOf(usePathname() ?? "");
  return (
    <nav
      aria-label="Settings sections"
      className={cn("w-full shrink-0 md:sticky md:top-0 md:block md:w-60", active ? "hidden" : "block")}
    >
      <ul className="overflow-hidden rounded-xl border border-stroke bg-white shadow-card dark:border-stroke-dark dark:bg-gray-dark md:rounded-none md:shadow-none md:border-0 md:bg-transparent md:dark:bg-transparent">
        {SETTINGS_SECTIONS.map((section) => {
          const isActive = section.key === active;
          return (
            <li
              key={section.key}
              className="border-b border-stroke last:border-b-0 dark:border-stroke-dark md:border-b-0"
            >
              <Link
                href={settingsHref(section.key)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 px-4 py-3 md:rounded-lg md:px-3 md:py-2.5",
                  isActive
                    ? "bg-primary/10 text-primary"
                    : "text-dark hover:bg-gray-2 dark:text-white dark:hover:bg-dark-2",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{section.title}</span>
                  <span className="block truncate text-xs text-dark-5 dark:text-dark-6">{section.hint}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-dark-5 md:hidden" />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
