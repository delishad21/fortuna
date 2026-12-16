"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Trip } from "@/app/actions/trips";
import { tripSharingOf } from "@/lib/tripSharingMutations";
import { formatTripRange } from "@/lib/tripDates";

interface TripHeaderProps {
  trip: Trip;
}

/** The name and dates of a trip, with one tab per trip page (as on the phone). */
export function TripHeader({ trip }: TripHeaderProps) {
  const pathname = usePathname() || "";
  const sharing = tripSharingOf(trip);
  const base = `/trips/${trip.id}`;

  const tabs = [
    { label: "Overview", href: base, match: (path: string) => path === base },
    {
      label: "Transactions",
      href: `${base}/manage`,
      match: (path: string) =>
        path === `${base}/manage` || path.startsWith(`${base}/import`),
    },
    {
      label: "Funding",
      href: `${base}/manage/funding`,
      match: (path: string) =>
        path.startsWith(`${base}/manage/funding`) || path.startsWith(`${base}/funding`),
    },
    {
      label: "Wallets",
      href: `${base}/manage/wallets`,
      match: (path: string) => path.startsWith(`${base}/manage/wallets`),
    },
    ...(sharing
      ? [
          {
            label: "Shared",
            href: `${base}/shared`,
            match: (path: string) => path.startsWith(`${base}/shared`),
          },
        ]
      : []),
    {
      label: "Details",
      href: `${base}/details`,
      match: (path: string) => path.startsWith(`${base}/details`),
    },
  ];

  const roleLabel = sharing
    ? `${sharing.role === "owner" ? "Shared" : sharing.role === "editor" ? "Editor" : "View only"} · ${sharing.memberCount}`
    : null;

  return (
    <header className="flex flex-col gap-3">
      {/* No cover here: it shows on the trips list only, so the trip's pages start with their content. */}
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="truncate text-2xl font-bold text-dark dark:text-white">{trip.name}</h1>
          {roleLabel && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
              <Users className="h-3 w-3" />
              {roleLabel}
            </span>
          )}
        </div>
        <p className="text-sm text-dark-5 dark:text-dark-6">
          {formatTripRange(trip)} · {trip.baseCurrency}
        </p>
      </div>

      <nav
        aria-label="Trip pages"
        className="-mx-1 flex gap-1 overflow-x-auto border-b border-stroke px-1 dark:border-dark-3"
      >
        {tabs.map((tab) => {
          const active = tab.match(pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white",
              )}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
