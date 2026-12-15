"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

export interface RowMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  /** Shown in red, at the bottom, under a divider (Delete). */
  danger?: boolean;
  hidden?: boolean;
}

const MENU_WIDTH = 176;

/**
 * A row's "…" button and its actions, so a list row shows one control
 * instead of a button per action. The menu is fixed-positioned, so lists
 * that clip their overflow don't cut it off.
 */
export function RowMenu({ items, label = "Actions" }: { items: RowMenuItem[]; label?: string }) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const shown = items.filter((item) => !item.hidden);
  const plain = shown.filter((item) => !item.danger);
  const danger = shown.filter((item) => item.danger);

  useEffect(() => {
    if (!position) return;
    const close = (event: Event) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setPosition(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPosition(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [position]);

  if (!shown.length) return null;

  const open = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const height = shown.length * 40 + (danger.length && plain.length ? 9 : 0) + 8;
    const below = rect.bottom + 4 + height <= window.innerHeight;
    setPosition({
      top: below ? rect.bottom + 4 : Math.max(8, rect.top - 4 - height),
      left: Math.max(8, Math.min(rect.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
    });
  };

  const row = (item: RowMenuItem) => (
    <button
      key={item.label}
      type="button"
      role="menuitem"
      onClick={(event) => {
        event.stopPropagation();
        setPosition(null);
        item.onSelect();
      }}
      className={`flex h-10 w-full items-center gap-2 rounded px-3 text-left text-sm hover:bg-gray-2 dark:hover:bg-dark-3 ${
        item.danger ? "text-red" : "text-dark dark:text-white"
      }`}
    >
      {item.icon}
      {item.label}
    </button>
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(position)}
        onClick={(event) => {
          event.stopPropagation();
          if (position) setPosition(null);
          else open();
        }}
        className="rounded p-1.5 text-dark-5 transition-colors hover:bg-gray-2 hover:text-dark dark:text-dark-6 dark:hover:bg-dark-3 dark:hover:text-white"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {position ? (
        <div
          ref={menuRef}
          role="menu"
          onClick={(event) => event.stopPropagation()}
          style={{ top: position.top, left: position.left, width: MENU_WIDTH }}
          className="fixed z-[80] rounded-lg border border-stroke bg-white p-1 shadow-dropdown dark:border-dark-3 dark:bg-dark-2"
        >
          {plain.map(row)}
          {danger.length && plain.length ? <div className="my-1 h-px bg-stroke dark:bg-dark-3" /> : null}
          {danger.map(row)}
        </div>
      ) : null}
    </>
  );
}
