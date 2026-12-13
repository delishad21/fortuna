"use server";

import { auth } from "@/lib/actionAuth";
import { dataServiceRequest } from "@/lib/dataService";
import type { ReimbursableInput, ReimbursementOverview } from "@/lib/reimbursables";

async function userId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  return session.user.id;
}

const call = async <T>(path: string, method = "GET", body?: unknown) =>
  dataServiceRequest<T>(await userId(), `/api/agent/reimbursables${path}`, {
    method,
    ...(body !== undefined ? { body } : {}),
  });

export async function getOutstandingReimbursements() {
  return call<ReimbursementOverview>("/overview?suggestions=false");
}

export async function resolveReimbursement(id: string, resolved: boolean) {
  return call("/resolve", "POST", { ids: [id], resolved });
}

export async function setTransactionsReimbursable(input: ReimbursableInput & { ids: string[] }) {
  return call<{ owed: number; skipped: Array<{ id: string; description: string; reason: string }> }>("/set", "POST", input);
}

export async function clearTransactionsReimbursable(ids: string[]) {
  return call<{ transactions: unknown[] }>("/clear", "POST", { ids });
}

export async function confirmRepaymentLinks(
  transactionId: string,
  links: Array<{ transactionId: string; amount: number }>,
  markReviewed = true,
) {
  return call<{ warnings: string[] }>("/proposals/confirm", "POST", { transactionId, links, markReviewed });
}
