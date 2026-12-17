"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { underlineTab } from "@/components/ui/PageTabs";
import { SETTINGS_SECTIONS, settingsHref, settingsSectionOf } from "@/lib/settingsSections";

/**
 * The Settings section list: a left column on desktop, and a row of tabs
 * above the open section on a phone.
 */
export function SettingsNav() {
  const active = settingsSectionOf(usePathname() ?? "");
  // The phone's tabs scroll sideways: keep the open one in view.
  const activeTab = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activeTab.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <nav aria-label="Settings sections" className="w-full shrink-0 md:sticky md:top-0 md:w-60">
      <ul className="no-scrollbar -mx-4 flex gap-6 overflow-x-auto border-b border-stroke px-4 dark:border-stroke-dark md:hidden">
        {SETTINGS_SECTIONS.map((section) => {
          const isActive = section.key === active;
          return (
            <li key={section.key} className="shrink-0">
              <Link
                href={settingsHref(section.key)}
                ref={isActive ? activeTab : undefined}
                aria-current={isActive ? "page" : undefined}
                className={cn(underlineTab(isActive), "block")}
              >
                {section.title}
                {isActive && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-primary" />}
              </Link>
            </li>
          );
        })}
      </ul>
      <ul className="hidden md:block">
        {SETTINGS_SECTIONS.map((section) => {
          const isActive = section.key === active;
          return (
            <li key={section.key}>
              <Link
                href={settingsHref(section.key)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5",
                  isActive
                    ? "bg-primary/10 text-primary"
                    : "text-dark hover:bg-gray-2 dark:text-white dark:hover:bg-dark-2",
                )}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{section.title}</span>
                  <span className="block truncate text-xs text-dark-5 dark:text-dark-6">{section.hint}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
