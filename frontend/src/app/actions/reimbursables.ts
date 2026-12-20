"use server";

import { auth } from "@/lib/actionAuth";
import { dataServiceRequest } from "@/lib/dataService";
import type { MatchOrder, OwedByName, OwedByRename, PaidBackOptions, ReimbursableInput, ReimbursementOverview, RepaymentBatch, RepaymentLink, RepaymentMatch } from "@/lib/reimbursables";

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
  return call<ReimbursementOverview>("/overview");
}

/** Marks one row, or several, resolved (or open again with resolved false). */
export async function resolveReimbursement(id: string | string[], resolved: boolean) {
  return call("/resolve", "POST", { ids: Array.isArray(id) ? id : [id], resolved });
}

export async function setTransactionsReimbursable(input: ReimbursableInput & { ids: string[] }) {
  return call<{ owed: number; skipped: Array<{ id: string; description: string; reason: string }> }>("/set", "POST", input);
}

/** The names already used in Owed by, most recently used first (for suggestions). */
export async function getOwedByNames() {
  return (await call<{ names: OwedByName[] }>("/owed-by")).names;
}

/** Sets who owes these reimbursable expenses (null clears it); what is owed and the note stay. */
export async function setReimbursableOwedBy(ids: string[], owedBy: string | null) {
  return call<{ owedBy: string | null; skipped: Array<{ id: string; description: string; reason: string }> }>("/owed-by", "POST", { ids, owedBy });
}

/**
 * Renames a person in Owed by on every entry they owe (case and spacing
 * don't matter). A name someone already has merges the two; preview only
 * says what would happen.
 */
export async function renameOwedByPerson(from: string, to: string, preview = false) {
  return call<OwedByRename>("/owed-by/rename", "POST", { from, to, preview });
}

export async function clearTransactionsReimbursable(ids: string[]) {
  return call<{ transactions: unknown[] }>("/clear", "POST", { ids });
}

export type ConfirmResult = {
  warnings: string[];
  linked: number;
  rest: { amount: number; category: { id: string; name: string } | null } | null;
};

/**
 * Links a repayment to what it pays back and marks it reviewed (unless
 * markReviewed is false). replace makes these its only links;
 * remainderCategoryId says what the rest is when they cover only part.
 */
export async function confirmRepaymentLinks(
  transactionId: string,
  links: RepaymentLink[],
  markReviewed = true,
  options: { replace?: boolean; remainderCategoryId?: string | null } = {},
) {
  return call<ConfirmResult>("/proposals/confirm", "POST", { transactionId, links, markReviewed, ...options });
}

/** "Not a repayment": no more suggestions for it, and an unlinked Reimbursement mark is cleared. dismissed=false undoes it. */
export async function dismissRepaymentSuggestion(transactionId: string, dismissed = true) {
  return call<{ dismissed: boolean; clearedReimbursement: boolean }>("/proposals/dismiss", "POST", { transactionId, dismissed });
}

/** "Later": marks it a Reimbursement and reviewed, for matching on the Reimbursements tab. */
export async function deferRepaymentSuggestion(transactionId: string) {
  return call<{ markedReimbursement: boolean }>("/proposals/later", "POST", { transactionId });
}

/** Full matching for one money in, in the order picked. */
export async function matchRepayment(input: { transactionId: string; order?: MatchOrder; dateFrom?: string; dateTo?: string; scope?: "named" | "all" }) {
  const query = new URLSearchParams(
    Object.entries(input).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""),
  );
  return call<RepaymentMatch>(`/proposals/match?${query.toString()}`);
}

/** What the rest of a partly linked Reimbursement is; null makes it unused money again (undo). */
export async function setReimbursementRemainder(transactionId: string, categoryId: string | null) {
  return call<{ rest: { amount: number; category: { id: string; name: string } | null } }>("/remainder", "POST", { transactionId, categoryId });
}

/** Each person's share of an expense with what is left, the default account (PayLah) and today, for Paid back. */
export async function getPaidBackOptions(transactionId: string) {
  return call<PaidBackOptions>(`/paid-back/${encodeURIComponent(transactionId)}`);
}

/** "Paid back": one incoming entry on the account, linked to the person's share. */
export async function recordPaidBack(input: { transactionId: string; shareId: string; amount: number; date?: string; account?: string }) {
  return call<RepaymentBatch>("/paid-back", "POST", input);
}

/** Removes a batch of recorded repayments and their links. */
export async function undoRepayments(batchId: string) {
  return call<{ removed: number; alreadyUndone: boolean }>("/repayments/undo", "POST", { batchId });
}
