import { formatDay } from "./dates";
/**
 * The approval cards for what others owe (chat tools propose_reimbursable and
 * propose_repayment_change), shared by web and phone: one set of words for
 * both. No UI or server dependencies.
 */

export const MARK_KIND = "mark_reimbursable";
export const REPAYMENT_CHANGE_KIND = "change_repayments";

type Money = (amount: number, currency: string) => string;
type Owes = { name: string | null; owed: number; note?: string | null };
export type MarkRow = {
  id: string;
  date: string;
  title: string;
  description: string;
  currency: string;
  amountOut: number;
  owed: number;
  shares: Owes[];
  before: { owed: number; shares: Owes[]; note: string | null } | null;
  repaid: number;
  toReview: boolean;
};
export type SkippedRow = { id: string; date: string; description: string; reason: string };
export type UnusedRepayment = { id: string; name: string; date: string; description: string; label: string | null; currency: string; amountIn: number; unused: number; rows: number; total: number };
export type MarkPreview = {
  title: string;
  detail: string;
  action: "mark" | "change_person" | "unmark";
  totals: Array<{ currency: string; amount: number }>;
  people: Array<{ name: string | null; currency: string; owed: number; items: number }>;
  note?: string | null;
  rows: MarkRow[];
  skipped: SkippedRow[];
  unusedRepayments: UnusedRepayment[];
};

export type ChangeLine = { id: string; date: string; title: string; currency: string; amount: number; note?: string };
export type ChangeItem = { action: string; heading: string; subject: (ChangeLine & { direction: "in" | "out" }) | null; lines: ChangeLine[]; notes: string[] };
export type RepaymentChangePreview = { title: string; detail: string; items: ChangeItem[] };

/** How many rows a card lists before "Show all". */
export const CARD_ROWS = 20;

const counted = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
/** "Alice 30.00, Bob 25.00", or the one person's name. */
const names = (shares: Owes[]) => (shares.length > 1 ? shares.map((share) => `${share.name ?? "No name"} ${share.owed.toFixed(2)}`).join(", ") : shares[0]?.name ?? "no one named");

/** Who owes what in all: the first thing the card says. */
export function markPeople(preview: MarkPreview, money: Money) {
  if (preview.action === "unmark")
    return preview.totals.map((total) => ({ key: total.currency, name: "No longer owed", amount: money(total.amount, total.currency), detail: counted(preview.rows.length, "expense") }));
  return preview.people.map((person) => ({
    key: `${person.name ?? ""}:${person.currency}`,
    name: person.name ?? "No one named",
    amount: money(person.owed, person.currency),
    detail: counted(person.items, "expense"),
  }));
}

/** One expense on the card: what will be owed, and beneath it whatever isn't obvious from that. */
export function markRowView(row: MarkRow, preview: MarkPreview, money: Money) {
  const unmark = preview.action === "unmark";
  const notes: string[] = [];
  if (!unmark && row.owed < row.amountOut) notes.push(`of ${money(row.amountOut, row.currency)}`);
  if (!unmark && row.shares.length > 1) notes.push(names(row.shares));
  if (row.before && (unmark || row.before.owed !== row.owed || names(row.before.shares) !== names(row.shares)))
    notes.push(`Was owed by ${names(row.before.shares)}, ${money(row.before.owed, row.currency)}`);
  if (row.before?.note && preview.note !== undefined && preview.note !== row.before.note) notes.push(`Replaces the note “${row.before.note}”`);
  if (row.repaid > 0) notes.push(`${money(row.repaid, row.currency)} already repaid stays linked`);
  return {
    id: row.id,
    title: row.title,
    date: [formatDay(row.date), row.toReview ? "To review" : ""].filter(Boolean).join(" · "),
    amount: money(unmark ? row.before?.owed ?? 0 : row.owed, row.currency),
    notes,
  };
}

/** What was left out, grouped by why, the biggest group first. */
export function skippedGroups(skipped: SkippedRow[]) {
  const groups = new Map<string, SkippedRow[]>();
  for (const row of skipped || []) groups.set(row.reason, [...(groups.get(row.reason) ?? []), row]);
  return [...groups]
    .map(([reason, rows]) => ({ reason, rows: rows.map((row) => ({ id: row.id, title: row.description, date: formatDay(row.date) })) }))
    .sort((a, b) => b.rows.length - a.rows.length);
}

/** Money that came in from this person with nothing linked to it, which may have paid some of these already. */
export function unusedRepaymentText(repayment: UnusedRepayment, money: Money) {
  const label = repayment.label || repayment.description;
  return `${repayment.name} may have paid some of these already: “${label}” on ${formatDay(repayment.date)} has ${money(repayment.unused, repayment.currency)} not linked to anything. ${counted(repayment.rows, "expense")} here up to that day ${repayment.rows === 1 ? "is" : "are"} ${money(repayment.total, repayment.currency)}.`;
}

/** A line on a repayment change: what it pays back, or the entry it is about. */
export const changeLineView = (line: ChangeLine, money: Money) => ({
  id: line.id,
  title: line.title,
  date: [formatDay(line.date), line.note].filter(Boolean).join(" · "),
  amount: money(line.amount, line.currency),
});

/** What the lines under a change are. */
export const changeLinesLabel = (item: ChangeItem) =>
  item.action === "link" ? "Pays back" : item.action === "unlink" ? "No longer pays back" : item.action === "undo_recorded" ? "Removes" : "";
