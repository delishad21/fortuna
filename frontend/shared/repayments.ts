/**
 * Repayments recorded from a screenshot in chat (record_repayments), shared
 * by web and phone: the confirmation card's rows and choices, and the
 * recorded card with Undo. No UI or server dependencies.
 */
import type { RecordedRepayment } from "./reimbursables";

export type ShareLink = { transactionId: string; shareId: string; amount: number };
export type RepaymentChoice = { action: "link"; links: ShareLink[] } | { action: "record" } | { action: "skip" };

export type RepaymentCandidate = {
  transactionId: string;
  shareId: string;
  name: string | null;
  date: string;
  description: string;
  label: string | null;
  owed: number;
  left: number;
  named: boolean;
  exact: boolean;
  toReview?: boolean;
};

export type RepaymentRow = {
  index: number;
  payment: { date: string | null; time?: string | null; sender: string | null; amount: number | null; unreadable?: string | null };
  status: "certain" | "choose" | "no_fit" | "no_match" | "duplicate" | "unreadable";
  reason: string;
  choice: RepaymentChoice;
  candidates: RepaymentCandidate[];
  duplicates: Array<{ id: string | null; row: number | null; date: string; description: string; label: string | null; amountIn: number; sameSender: boolean }>;
};

/** The confirmation card's preview (proposal kind record_repayments). */
export type RepaymentsPreview = { title: string; detail: string; account: { name: string }; rows: RepaymentRow[] };

/** The recorded card in a chat reply. */
export type RepaymentsBlock = { type: "repayments"; batchId: string; account: string; entries: RecordedRepayment[]; skipped: number; undone?: boolean };

export const REPAYMENTS_KIND = "record_repayments";

/** The status badge on a row of the card. */
export const ROW_STATUS: Record<RepaymentRow["status"], string> = {
  certain: "Match",
  choose: "Pick a share",
  no_fit: "More than one share",
  no_match: "No match",
  duplicate: "Already logged?",
  unreadable: "Couldn't read",
};

/** A row needs a look: anything but a certain match. */
export const needsLook = (row: RepaymentRow) => row.status !== "certain";

export type ChoiceOption = { key: string; label: string; detail?: string; choice: RepaymentChoice };

const money = (value: number) => `$${value.toFixed(2)}`;
const shortDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1];
  return `${d} ${month}${y !== new Date().getFullYear() ? ` ${y}` : ""}`;
};
const titleOf = (item: { label: string | null; description: string }) => item.label || item.description;

/** A choice's key, so the card's select can tell them apart. */
export function choiceKey(choice: RepaymentChoice) {
  if (choice.action !== "link") return choice.action;
  return `link:${choice.links.map((link) => `${link.shareId}=${link.amount.toFixed(2)}`).join(",")}`;
}

/**
 * What a row can become: Fortuna's suggestion first, then each share it
 * could pay back (all of the payment, at most what is left on the share),
 * record it without a link, or leave it out.
 */
export function choiceOptions(row: RepaymentRow): ChoiceOption[] {
  const amount = row.payment.amount ?? 0;
  const byShare = new Map(row.candidates.map((candidate) => [candidate.shareId, candidate]));
  const options: ChoiceOption[] = [];
  const add = (option: ChoiceOption) => {
    if (!options.some((item) => item.key === option.key)) options.push(option);
  };
  if (row.choice.action === "link" && row.choice.links.length > 1) {
    const total = row.choice.links.reduce((sum, link) => sum + link.amount, 0);
    const names = [...new Set(row.choice.links.map((link) => byShare.get(link.shareId)?.name).filter(Boolean))];
    add({
      key: choiceKey(row.choice),
      label: `${row.choice.links.length} of ${names.join(", ") || "their"} items · ${money(total)}`,
      detail: row.choice.links
        .map((link) => {
          const share = byShare.get(link.shareId);
          return share ? `${titleOf(share)} ${money(link.amount)}` : money(link.amount);
        })
        .join(" · "),
      choice: row.choice,
    });
  }
  if (amount > 0)
    for (const candidate of row.candidates) {
      const take = Math.min(amount, candidate.left);
      const choice: RepaymentChoice = {
        action: "link",
        links: [{ transactionId: candidate.transactionId, shareId: candidate.shareId, amount: Math.round(take * 100) / 100 }],
      };
      add({
        key: choiceKey(choice),
        label: `${candidate.name ?? "Not assigned"} · ${titleOf(candidate)} (${shortDate(candidate.date)})`,
        detail: `${money(candidate.left)} left${take < amount ? ` · ${money(amount - take)} stays unmatched` : ""}${candidate.toReview ? " · To review" : ""}`,
        choice,
      });
    }
  if (amount > 0 && row.payment.date)
    add({ key: "record", label: "Record without a link", detail: "Shows under money in not yet matched", choice: { action: "record" } });
  add({ key: "skip", label: "Leave it out", choice: { action: "skip" } });
  // The suggestion is always offered, even when the list above doesn't cover it.
  if (!options.some((item) => item.key === choiceKey(row.choice))) options.unshift({ key: choiceKey(row.choice), label: "Suggested", choice: row.choice });
  return options;
}

/** The payment as the card heads it: "20 Dec · MING ANN · $24.50". */
export const paymentLine = (row: RepaymentRow) =>
  [
    row.payment.date ? shortDate(row.payment.date) : "No date",
    row.payment.sender || "Unknown sender",
    row.payment.amount !== null ? money(row.payment.amount) : "No amount",
  ].join(" · ");

/** What a recorded entry pays back: "Pays back Ming Ann · Mookata (19 Dec)", or that it isn't linked. */
export const entryPaysBack = (entry: RecordedRepayment) =>
  entry.links.length
    ? `Pays back ${entry.links.map((link) => `${link.name ?? "Not assigned"} · ${titleOf(link)} (${shortDate(link.date)})`).join("; ")}`
    : "Not linked yet: under money in not yet matched";

/** How many entries a confirmed card will record. */
export const recordedCount = (choices: RepaymentChoice[]) => choices.filter((choice) => choice.action !== "skip").length;

/** The confirm button: "Record 3 repayments", or "Nothing to record". */
export const confirmLabel = (choices: RepaymentChoice[]) => {
  const count = recordedCount(choices);
  return count ? `Record ${count} repayment${count === 1 ? "" : "s"}` : "Nothing to record";
};

/** The recorded card's heading: "Recorded 2 repayments on Paylah". */
export const recordedTitle = (block: Pick<RepaymentsBlock, "entries" | "account" | "undone">) =>
  `${block.undone ? "Removed" : "Recorded"} ${block.entries.length} repayment${block.entries.length === 1 ? "" : "s"} ${block.undone ? "from" : "on"} ${block.account}`;

export { shortDate as repaymentDate, money as repaymentMoney };
