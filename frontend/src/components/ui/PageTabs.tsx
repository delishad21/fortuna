"use client";

import { cn } from "@/lib/utils";

export interface PageTab<T extends string> {
  key: T;
  label: string;
}

/** The one segmented tab style: an inset track, the active tab filled in primary. */
export const segmentedTrack =
  "no-scrollbar inline-flex max-w-full items-stretch gap-1 overflow-x-auto rounded-lg bg-gray-2 p-1 dark:bg-dark-3";
export const segmentedItem = (active: boolean) =>
  cn(
    "flex items-center whitespace-nowrap rounded-md px-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed",
    active
      ? "bg-primary text-white shadow-sm"
      : "text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white",
  );

interface PageTabsProps<T extends string> {
  tabs: PageTab<T>[];
  activeTab: T;
  onChange: (tab: T) => void;
  className?: string;
}

export function PageTabs<T extends string>({
  tabs,
  activeTab,
  onChange,
  className,
}: PageTabsProps<T>) {
  return (
    <div
      className={cn(
        "sticky top-0 z-20 -mx-4 -mt-4 border-b border-stroke bg-white px-4 shadow-sm dark:border-stroke-dark dark:bg-gray-dark md:-mx-5 md:-mt-5 md:px-5 2xl:-mx-6 2xl:-mt-6 2xl:px-6",
        className,
      )}
    >
      <div className="flex min-h-12 items-center py-2">
        <div className={segmentedTrack}>
          {tabs.map((tab) => {
            const isActive = tab.key === activeTab;
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => onChange(tab.key)}
                className={cn(segmentedItem(isActive), "h-8")}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
