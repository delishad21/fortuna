"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { SettingSwitch } from "@/components/settings/SettingSwitch";
import { useTimeZoneSettings } from "@/components/providers/TimeZoneProvider";
import { formatDateTimeIn, matchesTimeZone, timeZoneLabel, timeZoneOptions } from "@/lib/timezone";
import { cn } from "@/lib/utils";

/** A zone list with a search box, opened from a button like the other selects. */
function TimeZonePicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (zone: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const options = useMemo(() => timeZoneOptions(), []);
  const shown = useMemo(() => options.filter((option) => matchesTimeZone(option, query)), [options, query]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const close = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const choose = (zone: string) => {
    setOpen(false);
    setQuery("");
    if (zone !== value) onChange(zone);
  };

  return (
    <div ref={boxRef} className="relative w-full sm:w-80">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex h-11 w-full items-center gap-2 rounded-lg border border-stroke bg-white px-4 text-left text-sm text-dark outline-none transition-colors dark:border-dark-3 dark:bg-dark-2 dark:text-white",
          disabled ? "cursor-not-allowed opacity-60" : "hover:border-primary focus:ring-2 focus:ring-primary",
        )}
      >
        <span className="flex-1 truncate">{timeZoneLabel(value)}</span>
        <ChevronDown className={cn("size-4 shrink-0 text-dark-5 transition-transform dark:text-dark-6", open && "rotate-180")} />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-[70] mt-1 overflow-hidden rounded-lg border border-stroke bg-white shadow-dropdown dark:border-dark-3 dark:bg-dark-2">
          <div className="flex items-center gap-2 border-b border-stroke px-3 dark:border-dark-3">
            <Search className="size-4 shrink-0 text-dark-5 dark:text-dark-6" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
                if (event.key === "Enter" && shown[0]) choose(shown[0].value);
              }}
              placeholder="Search city or GMT+8"
              aria-label="Search time zones"
              className="h-10 w-full bg-transparent text-sm text-dark outline-none placeholder:text-dark-5 dark:text-white dark:placeholder:text-dark-6"
            />
          </div>
          <ul role="listbox" aria-label="Time zones" className="max-h-64 overflow-auto py-1">
            {shown.map((option) => (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  onClick={() => choose(option.value)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-dark hover:bg-gray-2 dark:text-white dark:hover:bg-dark-3"
                >
                  <span className="flex-1 truncate">{option.label}</span>
                  {option.value === value && <Check className="size-4 shrink-0 text-primary" />}
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-3 py-2 text-sm text-dark-5 dark:text-dark-6">No time zone matches</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Settings › Account › Time zone: Singapore unless changed, or follow the browser. */
export function TimeZoneCard() {
  const { zone, preference, update } = useTimeZoneSettings();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The clock is the browser's, so it is filled in after the page loads.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), [zone]);

  const save = async (input: { timezone?: string; useDevice?: boolean }) => {
    setSaving(true);
    setError(null);
    try {
      await update(input);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div>
        <h3 className="text-sm font-semibold text-dark dark:text-white">Time zone</h3>
        <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
          When your day starts, and the dates and times shown for imports, syncs and sign-ins.
        </p>
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-stroke pt-4 dark:border-dark-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-dark dark:text-white">Use device time zone</p>
          <p className="text-xs text-dark-5 dark:text-dark-6">Follow this browser or phone&apos;s time zone instead. Each device keeps its own.</p>
        </div>
        <SettingSwitch
          checked={preference.useDevice}
          onChange={(next) => void save({ useDevice: next })}
          label="Use device time zone"
          disabled={saving}
        />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {preference.useDevice ? (
          <p className="text-sm text-dark dark:text-white">{timeZoneLabel(zone)}</p>
        ) : (
          <TimeZonePicker value={zone} onChange={(next) => void save({ timezone: next })} disabled={saving} />
        )}
        <p className="text-xs text-dark-5 dark:text-dark-6" suppressHydrationWarning>
          {now ? `Now ${formatDateTimeIn(now, zone)}` : " "}
        </p>
      </div>
      {error && <p className="text-sm text-red">{error}</p>}
    </Card>
  );
}
