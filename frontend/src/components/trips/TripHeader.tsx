"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Users } from "lucide-react";
import type { Trip } from "@/app/actions/trips";
import { tripSharingOf } from "@/lib/tripSharingMutations";
import { formatTripRange } from "@/lib/tripDates";
import { DEFAULT_TRIP_COVER_URL } from "@/components/trips/TripsClient";

interface TripHeaderProps {
  trip: Trip;
}

/** The cover, name and dates of a trip, with one tab per trip page (as on the phone). */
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
      <div className="relative h-40 overflow-hidden rounded-lg bg-gray-2 dark:bg-dark-3 sm:h-48">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={trip.coverImageUrl || DEFAULT_TRIP_COVER_URL}
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
          onError={(event) => {
            event.currentTarget.onerror = null;
            event.currentTarget.src = DEFAULT_TRIP_COVER_URL;
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/0 to-black/75" />
        <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-4 sm:p-5">
          {roleLabel && (
            <span className="inline-flex w-fit items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-semibold text-primary">
              <Users className="h-3 w-3" />
              {roleLabel}
            </span>
          )}
          <h1 className="truncate text-2xl font-bold text-white sm:text-[1.75rem]">
            {trip.name}
          </h1>
          <p className="text-sm text-white/85">
            {formatTripRange(trip)} · {trip.baseCurrency}
          </p>
        </div>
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
              className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
