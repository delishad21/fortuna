import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { UNCATEGORIZED_COLOR } from "@/lib/tint";

/**
 * A category's or account's name as a label: a small solid dot in its colour,
 * then the name in plain text. No background, border or coloured text; the
 * text tone comes from the row (pass a text class). No colour gives the grey
 * dot of an uncategorised entry.
 */
export function DotLabel({
  color,
  children,
  className,
  title,
}: {
  color?: string | null;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)} title={title}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color || UNCATEGORIZED_COLOR }} />
      <span className="truncate">{children}</span>
    </span>
  );
}
