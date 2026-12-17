"use client";

import { useState, type ReactNode } from "react";
import { ArrowDownLeft, Link2 } from "lucide-react";
import {
  confirmRepaymentLinks,
  deferRepaymentSuggestion,
  dismissRepaymentSuggestion,
} from "@/app/actions/reimbursables";
import { ReimbursementLinkPicker } from "@/components/reimbursement/ReimbursementLinkPicker";
import { Button } from "@/components/ui/Button";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import { REIMBURSEMENTS } from "@/lib/glossary";
import { MATCH_LABELS, linksTotal, proposalSummary, type RepaymentLink, type RepaymentProposal } from "@/lib/reimbursables";
import { RestOfRepayment } from "./RestOfRepayment";

const EPSILON = 0.005;

/**
 * Money in that looks like a repayment, in review: one line saying what it
 * seems to pay back, with Accept (link as suggested), Review… (the link picker
 * with the suggestion ticked, to add, remove or change amounts), Not a
 * repayment (never suggested again; the Reimbursement mark goes) and Later
 * (left for the Reimbursements tab). Links covering only part of the money in
 * ask what the rest is first.
 */
export function RepaymentProposalCard({
  proposal,
  title,
  markReviewed = true,
  repayment,
  bare = false,
  summary,
  onLater,
  onConfirmed,
  onError,
}: {
  proposal: RepaymentProposal;
  /** The money in's name, for the link picker. */
  title?: string;
  /** The money in, when the card isn't already shown under it. */
  repayment?: { date: string; description: string; label: string | null; amountIn: number };
  markReviewed?: boolean;
  /** Inside a box that already frames it (an open entry's Needs attention): no border or padding of its own. */
  bare?: boolean;
  /** Shown instead of "Looks like it pays back…" and the match tag (the Reimbursements page says it its own way). */
  summary?: ReactNode;
  /** Later without saving anything (the Reimbursements page, where it is already a Reimbursement): just set it aside. */
  onLater?: () => void;
  onConfirmed: (message: string) => Promise<void> | void;
  onError: (err: unknown) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  /** Links chosen that leave part of the money in: waiting for what the rest is. */
  const [pending, setPending] = useState<RepaymentLink[] | null>(null);
  /** The pending links replace the saved ones (from Review…). */
  const [replacing, setReplacing] = useState(false);
  const total = proposal.total ?? linksTotal(proposal.links);
  const amountIn = proposal.amountIn ?? repayment?.amountIn ?? total + proposal.unallocated;
  const available = proposal.available ?? amountIn;

  const run = async (work: () => Promise<string>) => {
    setSaving(true);
    try {
      await onConfirmed(await work());
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const confirm = (links: RepaymentLink[], remainderCategoryId?: string | null, replace = false) =>
    run(async () => {
      const result = await confirmRepaymentLinks(proposal.transactionId, links, markReviewed, {
        replace,
        ...(remainderCategoryId !== undefined ? { remainderCategoryId } : {}),
      });
      setPending(null);
      const linked = linksTotal(links);
      const rest = result.rest?.category ? ` The other ${formatCurrency(result.rest.amount)} is ${result.rest.category.name}; undo under Reimbursements.` : "";
      return `Linked ${formatCurrency(linked)} to ${links.length === 1 ? "1 item" : `${links.length} items`}.${rest}${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`;
    });

  /** Links straight away when they use all that came in, else asks about the rest. */
  const choose = (links: RepaymentLink[], replace = false) => {
    if (linksTotal(links) < (replace ? amountIn : available) - EPSILON) {
      setPending(links);
      setReplacing(replace);
    } else void confirm(links, undefined, replace);
  };

  const dismiss = () =>
    run(async () => {
      const result = await dismissRepaymentSuggestion(proposal.transactionId);
      return result.clearedReimbursement
        ? "Not a repayment: it won't be suggested again and is no longer a Reimbursement. Pick its category."
        : "Not a repayment: it won't be suggested again.";
    });

  const later = () =>
    run(async () => {
      await deferRepaymentSuggestion(proposal.transactionId);
      return `Left for later: match it under Reimbursements → ${REIMBURSEMENTS.unmatched}.`;
    });

  return (
    <div className={bare ? "" : "overflow-hidden rounded-lg border border-primary/30 bg-primary/5"}>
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
      <div className={`flex flex-col gap-2 ${bare ? "" : "p-4"}`}>
        {pending ? (
          <RestOfRepayment
            amountIn={replacing ? amountIn : available}
            linked={linksTotal(pending)}
            busy={saving}
            onSave={(categoryId) => void confirm(pending, categoryId, replacing)}
            onBack={() => setPending(null)}
          />
        ) : (
          <>
            {summary ?? (
              <p className="flex flex-wrap items-center gap-2 text-sm text-dark dark:text-white">
                <Link2 className="size-4 shrink-0 text-primary" />
                <span>{proposalSummary(total, proposal.links.length, formatCurrency)}</span>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-xs text-dark-5 dark:bg-dark-3 dark:text-dark-6">
                  {MATCH_LABELS[proposal.match]}
                </span>
              </p>
            )}
            {available - total > EPSILON ? (
              <p className="text-xs text-dark-5 dark:text-dark-6">
                {formatCurrency(available - total)} of {formatCurrency(available)} isn&apos;t matched to anything owed.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={saving} onClick={() => choose(proposal.links.map(({ transactionId, amount }) => ({ transactionId, amount })))}>
                {saving ? "Saving…" : "Accept"}
              </Button>
              <Button size="sm" variant="secondary" disabled={saving} onClick={() => setPicking(true)}>
                Review…
              </Button>
              <Button size="sm" variant="secondary" disabled={saving} onClick={() => void dismiss()}>
                Not a repayment
              </Button>
              <Button size="sm" variant="ghost" disabled={saving} onClick={() => (onLater ? onLater() : void later())}>
                Later
              </Button>
            </div>
          </>
        )}
      </div>
      {picking ? (
        <ReimbursementLinkPicker
          isOpen
          subject={{ transactionId: proposal.transactionId }}
          mode="expenses"
          subjectTitle={title || repayment?.label || repayment?.description || "Money in"}
          initialSelection={proposal.links}
          confirmLabel="Use these links"
          onConfirm={(links) => {
            setPicking(false);
            choose(links, true);
          }}
          onClose={() => setPicking(false)}
          onSaved={() => setPicking(false)}
        />
      ) : null}
    </div>
  );
}
