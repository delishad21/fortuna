"use server";

import { auth } from "@/lib/actionAuth";
import { dataServiceRequest } from "@/lib/dataService";
import { emailCheck, simplygoCheck, type NewEntriesCheck, type SourceCheck } from "@/lib/newEntries";

/**
 * Pull-to-refresh on the phone and Check for new on the web dashboard: the
 * email reader and SimplyGo, in parallel. Gentle, unlike the add-ons' own
 * Check now: the email check skips while reading is paused or Gmail isn't
 * connected, and SimplyGo's /refresh skips while it's paused, stopped, backing
 * off or was checked in the last 10 minutes; neither clears a pause. Each is
 * waited for at most WAIT_MS (the phone's request gives up at 30 s); a check
 * still running finishes on the server and shows on the next refresh.
 */

const WAIT_MS = 15_000;

async function userId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

function waited(check: Promise<SourceCheck>, ms: number): Promise<SourceCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<SourceCheck>((resolve) => {
    timer = setTimeout(() => resolve({ status: "slow" }), ms);
  });
  return Promise.race([check, slow]).finally(() => clearTimeout(timer));
}

export async function checkForNewEntries(): Promise<NewEntriesCheck> {
  const id = await userId();
  const failed = (error: unknown, fallback: string): SourceCheck => ({
    status: "failed",
    error: error instanceof Error ? error.message : fallback,
  });
  const email = dataServiceRequest<{ status: string; error?: string; counts?: Record<string, number> }>(id, "/api/agent/email/check", {
    method: "POST",
    body: {},
  }).then(emailCheck, (error) => failed(error, "The email check failed"));
  const simplygo = dataServiceRequest<{ result: { status: string; error?: string; counts?: Record<string, number> } }>(
    id,
    "/api/agent/simplygo/refresh",
    { method: "POST", body: {} },
  ).then((answer) => simplygoCheck(answer?.result), (error) => failed(error, "The SimplyGo check failed"));
  const [emailResult, simplygoResult] = await Promise.all([waited(email, WAIT_MS), waited(simplygo, WAIT_MS)]);
  return { email: emailResult, simplygo: simplygoResult };
}
