"use server";

import { auth } from "@/lib/actionAuth";
import { dataServiceRequest } from "@/lib/dataService";
import type { EmailReaderStatus } from "@/lib/emailReader";

/**
 * Settings › Email: Fortuna's bank email reader, through data-service's
 * /api/agent/email, for the web and mobile apps.
 */

async function userId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

const call = async <T>(path: string, method = "GET", body?: Record<string, unknown>) =>
  dataServiceRequest<T>(await userId(), `/api/agent/email${path}`, {
    method,
    ...(method === "GET" ? {} : { body: body ?? {} }),
  });
const id = (value: string) => encodeURIComponent(value);

export async function getEmailReaderStatus(): Promise<EmailReaderStatus | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  return call<EmailReaderStatus>("/status");
}

export async function setEmailReaderPaused(paused: boolean) {
  return call<{ paused: boolean }>("/pause", "POST", { paused });
}

/** Reads new mail now, instead of waiting for the next 5-minute check. */
export async function checkEmailNow() {
  return call<{ status: string; error?: string; counts?: Record<string, number> }>("/check", "POST");
}

export async function rollbackEmailTemplate(templateId: string) {
  return call<{ activated: string; retired: string[] }>(`/templates/${id(templateId)}/rollback`, "POST");
}

export async function retireEmailTemplate(templateId: string) {
  return call<{ retired: string }>(`/templates/${id(templateId)}/retire`, "POST");
}

export async function setEmailSenderIgnored(sender: string, ignored: boolean) {
  return call<{ sender: string; ignored: boolean }>("/ignored-senders", "POST", { sender, ignored });
}
