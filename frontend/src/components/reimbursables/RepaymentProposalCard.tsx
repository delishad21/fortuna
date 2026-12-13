"use client";

import { useState } from "react";
import { ArrowDownLeft, Link2 } from "lucide-react";
import { confirmRepaymentLinks } from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import { RepaymentPicker } from "./RepaymentPicker";
import { MATCH_LABELS, type RepaymentProposal } from "@/lib/reimbursables";

/**
 * Money in that looks like a repayment: the items Fortuna proposes it pays
 * back, to confirm. A partial payment leaves the rest outstanding.
 */
export function RepaymentProposalCard({
  proposal,
  markReviewed = true,
  repayment,
  onConfirmed,
  onError,
}: {
  proposal: RepaymentProposal;
  /** The money in, when the card isn't already shown under it. */
  repayment?: { date: string; description: string; label: string | null; amountIn: number };
  markReviewed?: boolean;
  onConfirmed: (message: string) => Promise<void> | void;
  onError: (err: unknown) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [changing, setChanging] = useState(false);
  const onChange = () => setChanging(true);
  const total = proposal.links.reduce((sum, link) => sum + link.amount, 0);

  const confirm = async () => {
    setSaving(true);
    try {
      const result = await confirmRepaymentLinks(
        proposal.transactionId,
        proposal.links.map((link) => ({ transactionId: link.transactionId, amount: link.amount })),
        markReviewed,
      );
      await onConfirmed(
        `Linked ${formatCurrency(total)} to ${proposal.links.length === 1 ? "1 item" : `${proposal.links.length} items`} for ${proposal.person.name}.${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`,
      );
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const notes = [
    proposal.remainingOnItems > 0.005 ? `${formatCurrency(proposal.remainingOnItems)} stays outstanding on these items` : null,
    proposal.unallocated > 0.005 ? `${formatCurrency(proposal.unallocated)} of the payment isn't linked` : null,
    proposal.marksReimbursement ? "Will be marked a Reimbursement" : null,
  ].filter(Boolean) as string[];

  return (
    <div className="overflow-hidden rounded-lg border border-primary/30 bg-primary/5">
      {changing ? (
        <RepaymentPicker
          repayment={{
            id: proposal.transactionId,
            date: repayment?.date ?? "",
            name: repayment ? repayment.label || repayment.description : `Payment from ${proposal.person.name}`,
            amountIn: repayment?.amountIn ?? proposal.available,
          }}
          person={proposal.person}
          initial={proposal.links.map((link) => ({
            transactionId: link.transactionId,
            date: link.date,
            name: link.label || link.description,
            amount: link.amount,
            room: link.outstanding,
            marksOwed: false,
          }))}
          onClose={() => setChanging(false)}
          onSaved={async (message) => {
            setChanging(false);
            await onConfirmed(message);
          }}
        />
      ) : null}
      {repayment ? (
        <div className="flex items-center gap-3 border-b border-primary/15 px-4 py-3">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-green/15 text-green">
            <ArrowDownLeft className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-dark dark:text-white">{repayment.label || repayment.description}</p>
            <p className="text-xs text-dark-5 dark:text-dark-6">{formatDay(repayment.date, "d MMM yyyy")}</p>
          </div>
          <span className="shrink-0 text-base font-bold tabular-nums text-green">+{formatCurrency(repayment.amountIn)}</span>
        </div>
      ) : null}
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="flex items-center gap-2 text-sm text-dark dark:text-white">
            <Link2 className="size-4 shrink-0 text-primary" />
            <span>
              Pays back <span className="font-semibold">{formatCurrency(total)}</span> for{" "}
              <span className="font-semibold">{proposal.person.name}</span>
            </span>
            <span className="shrink-0 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-xs text-dark-5 dark:bg-dark-3 dark:text-dark-6">{MATCH_LABELS[proposal.match]}</span>
          </p>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" disabled={saving} onClick={onChange}>
              What was this for?
            </Button>
            <Button size="sm" disabled={saving} onClick={() => void confirm()}>
              {saving ? "Confirming…" : "Confirm"}
            </Button>
          </div>
        </div>
        <p className="-mt-1 flex flex-wrap items-center gap-2 text-sm text-dark-5 dark:text-dark-6">
          <span>
            Matched automatically to {proposal.links.length} item{proposal.links.length === 1 ? "" : "s"}. Not what you meant?
          </span>
          <button type="button" onClick={onChange} className="font-medium text-primary hover:underline">
            Change
          </button>
        </p>
        <ul className="flex flex-col gap-2.5">
          {proposal.links.map((link) => {
            const partial = link.amount < link.outstanding - 0.005;
            const share = link.outstanding > 0 ? Math.min(100, (link.amount / link.outstanding) * 100) : 100;
            return (
              <li key={link.transactionId} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate text-dark dark:text-white">
                    {link.label || link.description}
                    <span className="text-xs text-dark-5 dark:text-dark-6"> · {formatDay(link.date, "d MMM")}</span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums text-dark dark:text-white">{formatCurrency(link.amount)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 rounded-full bg-white dark:bg-dark-3">
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${share}%` }} />
                  </div>
                  <span className="w-32 shrink-0 text-right text-xs text-dark-5 dark:text-dark-6">
                    {partial ? `part of ${formatCurrency(link.outstanding)} owed` : "clears this item"}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        {notes.length ? (
          <p className="text-xs text-dark-5 dark:text-dark-6">{notes.join(" · ")}</p>
        ) : null}
      </div>
    </div>
  );
}
