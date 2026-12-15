"use client";

import { cn } from "@/lib/utils";

/** An on/off switch that saves as soon as it's flipped. */
export function SettingSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Read by screen readers; the visible text sits next to the switch. */
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition disabled:opacity-50",
        checked ? "bg-primary" : "bg-stroke dark:bg-dark-3",
      )}
    >
      <span
        className={cn("inline-block size-4 rounded-full bg-white transition", checked ? "translate-x-[18px]" : "translate-x-0.5")}
      />
    </button>
  );
}
