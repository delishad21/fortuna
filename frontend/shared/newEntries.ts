/**
 * Pull-to-refresh (phone) and Check for new (web dashboard): Fortuna's email
 * reader and the SimplyGo add-on are asked for new entries at once, gently
 * (data-service skips SimplyGo when it's paused, stopped, backing off or was
 * checked in the last 10 minutes, and never clears a pause). Skips are quiet;
 * one short line says what came in, or which check failed.
 */

export type SourceCheck =
  /** Read; `added` entries written. */
  | { status: "ok"; added: number }
  /** Not read now (off, paused, stopped, checked a moment ago, another check running): not an error. */
  | { status: "skipped" }
  /** Still running when the wait ran out; what it finds shows on the next refresh. */
  | { status: "slow" }
  | { status: "failed"; error: string };

export type NewEntriesCheck = { email: SourceCheck; simplygo: SourceCheck };

export type NewEntriesNotice = { text: string; tone: "green" | "red"; page?: "email" | "simplygo" };

/** data-service's email /check answer (PollResult) as a SourceCheck. */
export function emailCheck(result: { status: string; error?: string; counts?: Record<string, number> } | null | undefined): SourceCheck {
  if (result?.status === "ok") return { status: "ok", added: result.counts?.written ?? 0 };
  if (result?.status === "error") return { status: "failed", error: result.error || "The email check failed" };
  return { status: "skipped" };
}

/** data-service's SimplyGo /refresh answer (RunResult) as a SourceCheck. */
export function simplygoCheck(result: { status: string; error?: string; counts?: Record<string, number> } | null | undefined): SourceCheck {
  if (result?.status === "ok") return { status: "ok", added: (result.counts?.written ?? 0) + (result.counts?.topUps ?? 0) };
  if (result?.status === "error") return { status: "failed", error: result.error || "The SimplyGo check failed" };
  // SimplyGo asked for a new one-time code mid-run: the add-on's page takes it.
  if (result?.status === "otp") return { status: "failed", error: "SimplyGo sent a code to enter" };
  return { status: "skipped" };
}

/** The one line to show, or null when nothing came in and nothing failed. */
export function newEntriesNotice(check: NewEntriesCheck): NewEntriesNotice | null {
  const added = (source: SourceCheck) => (source.status === "ok" ? source.added : 0);
  const parts: string[] = [];
  if (added(check.email)) parts.push(`${added(check.email)} new from email`);
  if (added(check.simplygo)) parts.push(parts.length ? `${added(check.simplygo)} from SimplyGo` : `${added(check.simplygo)} new from SimplyGo`);
  const failed = check.email.status === "failed" ? "email" : check.simplygo.status === "failed" ? "simplygo" : null;
  if (failed) {
    const both = check.email.status === "failed" && check.simplygo.status === "failed";
    parts.push(both ? "Couldn't check email or SimplyGo" : failed === "email" ? "Couldn't check email" : "Couldn't check SimplyGo");
    return { text: parts.join(" · "), tone: "red", page: failed };
  }
  return parts.length ? { text: parts.join(" · "), tone: "green" } : null;
}
