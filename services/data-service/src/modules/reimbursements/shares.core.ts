/**
 * A reimbursable expense owed back by several people, each with their own
 * amount (reimbursable_shares). Pure rules, free of database access: cleaning
 * what the user gave, the summary kept on the transaction, and how saved
 * repayments count against each person's share.
 *
 * Every reimbursable has at least one share. One with no name is "not
 * assigned" (an expense marked reimbursable without saying who owes it); with
 * several people, each needs a name. The transaction's reimbursable_amount is
 * the shares' sum and reimbursable_owed_by their names joined ("Alice, Bob"),
 * so totals, analytics and older clients keep working (see the migration
 * 20261220000100_reimbursable_shares).
 */

import { EPSILON, money } from "./links.core";
import { OWED_BY_MAX, cleanOwedBy, noteMatcher, owedByKey } from "./reimbursables.core";

/** At most this many people on one expense. */
export const SHARES_MAX = 30;

/** A share as given by a client: who (optional when alone), how much, and a note. */
export type ShareInput = { name?: string | null; amount: number; note?: string | null };

/** A share as saved, in order. */
export type CleanShare = { name: string | null; amount: number; note: string | null };

/** A saved share, as the APIs show it. */
export type ShareView = { id: string; name: string | null; owed: number; note: string | null };

/** A share with what has been paid back on it. */
export type ShareLine = ShareView & { repaid: number; left: number };

const cents = (value: number) => Math.round(value * 100);

/** The names joined as reimbursable_owed_by keeps them ("Alice, Bob"); null when none is named. The SQL trigger joins the same way. */
export function owedBySummary(shares: Array<{ name: string | null | undefined }>): string | null {
  const names = shares.map((share) => share.name).filter((name): name is string => !!name);
  return names.length ? names.join(", ") : null;
}

/**
 * The shares to save, or why they can't be: each amount more than 0 with at
 * most two decimals; names tidied (at most 80 characters) and each person
 * once (case and spacing don't matter); with more than one person each needs
 * a name; together at most the expense (amountOut, when known). Rows with
 * neither a name nor an amount are left out.
 */
export function cleanShares(
  input: ShareInput[],
  amountOut?: number,
): { ok: true; shares: CleanShare[]; total: number; owedBy: string | null } | { ok: false; error: string } {
  const rows = input
    .map((share) => ({
      name: cleanOwedBy(share.name ?? null) ?? null,
      amount: Number(share.amount),
      note: share.note?.trim() ? share.note.trim().slice(0, 500) : null,
    }))
    .filter((share) => share.name || (Number.isFinite(share.amount) && share.amount !== 0));
  if (!rows.length) return { ok: false, error: "Add who owes it and how much" };
  if (rows.length > SHARES_MAX) return { ok: false, error: `At most ${SHARES_MAX} people can owe one expense` };
  const seen = new Set<string>();
  for (const share of rows) {
    const who = share.name ?? "the share";
    if (!Number.isFinite(share.amount) || share.amount <= 0) return { ok: false, error: `Enter what ${who} owes (more than 0)` };
    if (Math.abs(cents(share.amount) - share.amount * 100) > 1e-6) return { ok: false, error: `What ${who} owes has more than two decimals` };
    if (rows.length > 1 && !share.name) return { ok: false, error: "Give each person a name, or remove the empty row" };
    if (share.name) {
      const key = owedByKey(share.name);
      if (seen.has(key)) return { ok: false, error: `${share.name} is listed twice` };
      seen.add(key);
    }
  }
  const shares = rows.map((share) => ({ ...share, amount: money(share.amount) }));
  const total = money(shares.reduce((sum, share) => sum + cents(share.amount), 0) / 100);
  if (amountOut !== undefined && total - amountOut > EPSILON)
    return { ok: false, error: `The people owe ${total.toFixed(2)} together, more than the expense (${money(amountOut).toFixed(2)})` };
  return { ok: true, shares, total, owedBy: owedBySummary(shares) };
}

/** One person, or no one named, owing `amount`: the share a plain amount and owed-by make. */
export const singleShare = (amount: number, owedBy: string | null | undefined, note: string | null = null): CleanShare => ({
  name: cleanOwedBy(owedBy ?? null)?.slice(0, OWED_BY_MAX) ?? null,
  amount: money(amount),
  note,
});

/**
 * What has been paid back on each share, from the expense's saved
 * repayments (each with its amount and the repayment's description and
 * label). A repayment naming people on the expense (a PayNow "FROM ALICE
 * TAN"; names match as namedItems does, by any word of three letters or
 * more) pays their shares first. Repayments naming no one, and what a
 * named one paid beyond those people's shares, go to the shares with
 * something left, in order. Paying more than everyone owes leaves nothing
 * left; the expense counts the rest as covered as before.
 */
export function shareProgress(
  shares: Array<{ id: string; name: string | null; amount: number; note?: string | null }>,
  links: Array<{ amount: number; texts: Array<string | null | undefined> }>,
): ShareLine[] {
  const owed = shares.map((share) => cents(share.amount));
  const repaid = shares.map(() => 0);
  const matchers = shares.map((share) => (share.name ? noteMatcher(share.name) : null));
  const pay = (indices: number[], amount: number) => {
    let rest = amount;
    for (const index of indices) {
      if (rest <= 0) break;
      const take = Math.min(rest, owed[index] - repaid[index]);
      if (take <= 0) continue;
      repaid[index] += take;
      rest -= take;
    }
    return rest;
  };
  const unplaced: number[] = [];
  for (const link of links) {
    const amount = cents(link.amount);
    if (amount <= 0) continue;
    const named = matchers.map((match, index) => (match && match(...link.texts) ? index : -1)).filter((index) => index >= 0);
    const rest = named.length ? pay(named, amount) : amount;
    if (rest > 0) unplaced.push(rest);
  }
  const all = shares.map((_, index) => index);
  for (const amount of unplaced) pay(all, amount);
  return shares.map((share, index) => ({
    id: share.id,
    name: share.name,
    owed: owed[index] / 100,
    note: share.note ?? null,
    repaid: repaid[index] / 100,
    left: (owed[index] - repaid[index]) / 100,
  }));
}

/**
 * The same people owing a new total: each keeps their proportion, rounded to
 * cents, the last taking the rounding (as the trigger does when the amount
 * out changes). No people: one share with no name.
 */
export function scaleShares(shares: CleanShare[], total: number): CleanShare[] {
  if (!shares.length) return [singleShare(total, null)];
  const before = shares.reduce((sum, share) => sum + cents(share.amount), 0);
  const target = cents(total);
  if (before === target) return shares;
  let running = 0;
  return shares.map((share, index) => {
    const part =
      index === shares.length - 1 ? Math.max(target - running, 0) : before > 0 ? Math.round((cents(share.amount) * target) / before) : 0;
    running += part;
    return { ...share, amount: part / 100 };
  });
}

/** Loads a transaction's shares in order: `include: { reimbursableShares: SHARES_IN_ORDER }`. */
export const SHARES_IN_ORDER = { orderBy: [{ position: "asc" as const }, { id: "asc" as const }] };
