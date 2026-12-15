"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import type { ConnectionSummary, ConnectionTone } from "@/lib/connections";
import { cn } from "@/lib/utils";

export const muted = "text-dark-5 dark:text-dark-6";
export const field = "mt-1 w-full rounded-lg border border-stroke bg-transparent px-3 py-2 text-sm dark:border-stroke-dark";

const PILL_TONE: Record<ConnectionTone, string> = {
  ok: "bg-green/10 text-green",
  warn: "bg-yellow-light-4 text-yellow-dark dark:bg-yellow-dark/15",
  error: "bg-red/10 text-red",
  off: "bg-gray-2 text-dark-5 dark:bg-dark-3 dark:text-dark-6",
};

/**
 * One connection on Settings › Connections: the title and its status, one
 * line, the last and next check, what to do when something needs the user
 * (with its button), the actions, any form that's needed now, and the
 * diagnostics behind "Show details".
 */
export function ConnectionCard({
  icon,
  title,
  summary,
  rows,
  onProblem,
  problemBusy,
  actions,
  children,
  details,
  detailsOpen,
  onDetailsOpen,
  message,
}: {
  icon: ReactNode;
  title: string;
  summary: ConnectionSummary;
  /** Extra label/value rows after Last and Next check. */
  rows?: Array<[string, ReactNode]>;
  onProblem?: () => void;
  problemBusy?: boolean;
  actions?: ReactNode;
  /** A form shown only when it's needed (sign-in, code, app password). */
  children?: ReactNode;
  details?: ReactNode;
  detailsOpen?: boolean;
  onDetailsOpen?: (open: boolean) => void;
  message?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = detailsOpen ?? ownOpen;
  const setOpen = onDetailsOpen ?? setOwnOpen;
  const problem = summary.problem;
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 text-primary">{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold text-dark dark:text-white">{title}</h3>
            <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", PILL_TONE[summary.tone])}>{summary.label}</span>
          </div>
          <p className={cn("mt-1 break-words text-sm", muted)}>{summary.line}</p>
        </div>
      </div>

      {summary.lastCheck || summary.nextCheck || rows?.length ? (
        <dl className="grid grid-cols-[7.5rem_1fr] gap-x-4 gap-y-1.5 text-sm">
          {summary.lastCheck ? (
            <>
              <dt className={muted}>Last check</dt>
              <dd className="text-dark dark:text-white">{summary.lastCheck}</dd>
            </>
          ) : null}
          {summary.nextCheck ? (
            <>
              <dt className={muted}>Next check</dt>
              <dd className="text-dark dark:text-white">{summary.nextCheck}</dd>
            </>
          ) : null}
          {rows?.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className={muted}>{label}</dt>
              <dd className="text-dark dark:text-white">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {problem && summary.tone !== "off" ? (
        <div
          role={summary.tone === "error" ? "alert" : "status"}
          className={cn(
            "flex flex-col gap-2 rounded-lg border p-3 text-sm sm:flex-row sm:items-center sm:justify-between",
            summary.tone === "error" ? "border-red/40 bg-red/5" : "border-yellow-dark/40 bg-yellow-light-4 dark:bg-dark-3",
          )}
        >
          <span className="text-dark dark:text-white">{problem.text}</span>
          {problem.button && onProblem ? (
            <Button size="sm" className="shrink-0" isLoading={problemBusy} onClick={onProblem}>
              {problem.button}
            </Button>
          ) : null}
        </div>
      ) : null}

      {children}

      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}

      {message ? (
        <p role="status" className={cn("text-sm", muted)}>
          {message}
        </p>
      ) : null}

      {details ? (
        <div className="border-t border-stroke pt-3 dark:border-dark-3">
          <button
            type="button"
            aria-expanded={open}
            className="flex items-center gap-1 text-sm font-medium text-primary"
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide details" : "Show details"}
            <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
          </button>
          {open ? <div className="mt-4 flex flex-col gap-6">{details}</div> : null}
        </div>
      ) : null}
    </Card>
  );
}

/** A titled block inside "Show details". */
export function DetailBlock({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div>
        <h4 className="font-medium text-dark dark:text-white">{title}</h4>
        {hint ? <p className={cn("mt-0.5 text-sm", muted)}>{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}
