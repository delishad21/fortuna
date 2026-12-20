"use client";

import { useState } from "react";
import { ArrowDownLeft, Clock, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import {
  NEEDS_APPROVAL,
  ROW_STATUS,
  choiceKey,
  choiceOptions,
  confirmLabel,
  entryPaysBack,
  needsLook,
  paymentLine,
  recordedCount,
  recordedTitle,
  repaymentDate,
  repaymentMoney,
  timeLeft,
  type Proposal,
  type RepaymentChoice,
  type RepaymentsBlock,
  type RepaymentsPreview,
} from "@/lib/chat/client";

/**
 * Repayments recorded from a screenshot: each entry with what it pays back,
 * and one Undo that removes them all (and their links).
 */
export function RepaymentsRecorded({ block, onUndo }: { block: RepaymentsBlock; onUndo: (batchId: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <section
      data-repayments={block.batchId}
      aria-label={recordedTitle(block)}
      className="w-full max-w-2xl rounded-xl border border-stroke bg-white p-3 dark:border-stroke-dark dark:bg-dark-2"
    >
      <div className="flex items-center justify-between gap-3">
        <p className={`text-sm font-medium ${block.undone ? "text-dark-5 dark:text-dark-6" : ""}`}>{recordedTitle(block)}</p>
        {block.undone ? (
          <span className="rounded-full bg-gray-2 px-2 py-0.5 text-xs text-dark-5 dark:bg-dark-3 dark:text-dark-6">Undone</span>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Undo2 size={14} aria-hidden />}
            isLoading={busy}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError("");
              void onUndo(block.batchId)
                .catch((e) => setError((e as Error).message))
                .finally(() => setBusy(false));
            }}
          >
            Undo
          </Button>
        )}
      </div>
      <ul className={`mt-2 divide-y divide-stroke dark:divide-dark-3 ${block.undone ? "opacity-60" : ""}`}>
        {block.entries.map((entry) => (
          <li key={entry.transactionId} className="flex items-center gap-3 py-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-green/10 text-green">
              <ArrowDownLeft size={15} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-sm ${block.undone ? "line-through" : ""}`}>
                {entry.sender || entry.label} · {repaymentDate(entry.date)}
              </span>
              <span className="block truncate text-xs text-dark-5 dark:text-dark-6">Pays back {entryPaysBack(entry)}</span>
            </span>
            <span className="figure shrink-0 text-sm text-green">+{repaymentMoney(entry.amount)}</span>
          </li>
        ))}
      </ul>
      {block.skipped ? <p className="text-xs text-dark-5 dark:text-dark-6">{block.skipped} left out.</p> : null}
      {error && (
        <p role="alert" className="mt-1 text-xs text-red">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * The one confirmation for a screenshot with doubts: every payment with
 * Fortuna's match, rows that need a look first, each match changeable, and
 * one Record for the whole batch.
 */
export function RepaymentsConfirm({
  proposal,
  onConfirm,
  onReject,
}: {
  proposal: Proposal;
  onConfirm: (proposal: Proposal, choices: RepaymentChoice[]) => Promise<void>;
  onReject?: (proposal: Proposal) => Promise<void>;
}) {
  const preview = proposal.preview as RepaymentsPreview;
  const rows = preview.rows || [];
  const [choices, setChoices] = useState<RepaymentChoice[]>(() => rows.map((row) => row.choice)),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const left = timeLeft(proposal.expiresAt);
  const act = (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    void work()
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  };
  return (
    <section
      data-approval={proposal.id}
      tabIndex={-1}
      aria-label={`${NEEDS_APPROVAL}: ${preview.title}`}
      className="w-full max-w-2xl scroll-mt-4 rounded-xl border-2 border-primary bg-primary/5 p-3 outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-primary">
        <span className="rounded-full bg-primary px-2 py-0.5 text-white">{NEEDS_APPROVAL}</span>
        {left && (
          <span className="flex items-center gap-1 font-normal text-dark-5 dark:text-dark-6">
            <Clock size={12} aria-hidden />
            {left}
          </span>
        )}
      </p>
      <p className="text-sm font-medium">{preview.title}</p>
      <p className="text-xs text-dark-5 dark:text-dark-6">{preview.detail}. Change any match, then record them all at once.</p>
      <ol className="mt-3 space-y-2">
        {rows.map((row, index) => {
          const options = choiceOptions(row);
          const chosen = choiceKey(choices[index]);
          const detail = options.find((option) => option.key === chosen)?.detail;
          return (
            <li
              key={row.index}
              data-repayment-row={row.status}
              className="rounded-lg border border-stroke bg-white p-2.5 dark:border-stroke-dark dark:bg-dark-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">{paymentLine(row)}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                    needsLook(row) ? "bg-orange/10 text-orange" : "bg-green/10 text-green"
                  }`}
                >
                  {ROW_STATUS[row.status]}
                </span>
              </div>
              {needsLook(row) && <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">{row.reason}</p>}
              <div className="mt-2">
                <Select
                  size="sm"
                  value={chosen}
                  menuStrategy="fixed"
                  disabled={busy}
                  onChange={(key) => {
                    const option = options.find((item) => item.key === key);
                    if (option) setChoices((old) => old.map((choice, i) => (i === index ? option.choice : choice)));
                  }}
                  options={options.map((option) => ({ value: option.key, label: option.label, description: option.detail }))}
                />
                {detail && <p className="mt-1 text-xs text-dark-5 dark:text-dark-6">{detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {onReject && (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(() => onReject(proposal))}>
            Reject
          </Button>
        )}
        <Button size="sm" isLoading={busy} disabled={busy || !recordedCount(choices)} onClick={() => act(() => onConfirm(proposal, choices))}>
          {confirmLabel(choices)}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-red">
          {error}
        </p>
      )}
    </section>
  );
}
