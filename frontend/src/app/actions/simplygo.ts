"use server";

import { auth } from "@/lib/actionAuth";
import { dataServiceRequest } from "@/lib/dataService";
import type { SimplyGoJourney, SimplyGoLink, SimplyGoResult, SimplyGoStatus } from "@/lib/simplygo";

/**
 * Settings › SimplyGo: the SimplyGo add-on, through data-service's
 * /api/agent/simplygo, for the web and mobile apps. Each action answers
 * { data } or { error }, so SimplyGo's own reason (a refused password, a
 * wrong code) reaches the screen. The password and code pass through and
 * aren't kept here.
 */

async function userId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

async function call<T>(path: string, method = "GET", body?: Record<string, unknown>): Promise<SimplyGoResult<T>> {
  try {
    return {
      data: await dataServiceRequest<T>(await userId(), `/api/agent/simplygo${path}`, {
        method,
        ...(method === "GET" ? {} : { body: body ?? {} }),
      }),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "SimplyGo is unavailable" };
  }
}

export async function getSimplyGoStatus() {
  return call<SimplyGoStatus>("/status");
}

export async function getSimplyGoJourneys(days = 3) {
  return call<{ journeys: SimplyGoJourney[] }>(`/journeys?days=${Math.max(1, Math.min(60, Math.round(days)))}&limit=50`);
}

/** The add-on switch. */
export async function setSimplyGoEnabled(enabled: boolean) {
  return call<SimplyGoStatus>("/enabled", "POST", { enabled });
}

/** The kill switch: nothing is asked of SimplyGo while it's on. */
export async function setSimplyGoStopped(stopped: boolean) {
  return call<SimplyGoStatus>("/stopped", "POST", { stopped });
}

/** account: an email or a Singapore mobile number (data-service takes either as `email`). */
export async function signInSimplyGo(account: string, password: string) {
  return call<SimplyGoStatus>("/sign-in", "POST", { email: account, password });
}

export async function submitSimplyGoCode(code: string) {
  return call<SimplyGoStatus>("/code", "POST", { code });
}

export async function resendSimplyGoCode() {
  return call<SimplyGoStatus>("/code/resend", "POST");
}

export async function signOutSimplyGo() {
  return call<SimplyGoStatus>("/sign-out", "POST");
}

export async function checkSimplyGoNow() {
  return call<{ result: { status: string; error?: string }; status: SimplyGoStatus }>("/check", "POST");
}

export async function linkSimplyGoCard(id: string, link: SimplyGoLink) {
  return call<{ status: SimplyGoStatus; written: Record<string, number> }>(`/cards/${encodeURIComponent(id)}`, "POST", link);
}

export async function setSimplyGoBusMrt(internal: boolean) {
  return call<{ internal: boolean; accounts: Array<{ id: string; name: string }>; past: { from: string | null; count: number } | null }>(
    "/bus-mrt",
    "POST",
    { internal },
  );
}

export async function getSimplyGoBusMrtPast() {
  return call<{ from: string | null; count: number }>("/bus-mrt/past");
}

export async function applySimplyGoBusMrtToPast() {
  return call<{ from: string | null; updated: number }>("/bus-mrt/apply-past", "POST");
}
