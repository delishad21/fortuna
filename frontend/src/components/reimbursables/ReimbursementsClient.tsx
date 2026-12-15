"use client";
import { EMPTY } from "@/lib/glossary";

import { useState } from "react";
import { getOutstandingReimbursements, resolveReimbursement, setReimbursementRemainder } from "@/app/actions/reimbursables";
import { ReimbursementLinkPicker, type ReimbursementPickerMode } from "@/components/reimbursement/ReimbursementLinkPicker";
import { Button } from "@/components/ui/Button";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import { MATCH_LABELS, linksTotal, proposalSummary, type ReimbursementOverview } from "@/lib/reimbursables";
import { RepaymentMatcher } from "./RepaymentMatcher";

export function ReimbursementsClient({ initial }: { initial: ReimbursementOverview }) {
  const [data, setData] = useState(initial);
  const [picker, setPicker] = useState<{ id: string; title: string; mode: ReimbursementPickerMode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  /** The unused money in being matched in full. */
  const [matching, setMatching] = useState<string | null>(null);
  async function refresh(id?: string, resolved = true, warnings: string[] = [], rest = false) {
    setBusy(true);
    setMessage(warnings.join(" "));
    try {
      if (id && rest) await setReimbursementRemainder(id, null);
      else if (id) await resolveReimbursement(id, resolved);
      setData(await getOutstandingReimbursements());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not refresh reimbursements");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="space-y-5">
      {message && <p role="alert">{message}</p>}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {(["owed", "unused"] as const).map(side => (
          <section key={side} className="min-w-0 rounded-xl border border-stroke bg-white shadow-card dark:border-stroke-dark dark:bg-gray-dark">
            <div className="border-b border-stroke p-5 dark:border-dark-3">
              <h2 className="label-caps text-dark-5 dark:text-dark-6">{side === "owed" ? "Owed to me" : "Unused money in"}</h2>
              <p className="figure mt-1 text-figure text-dark dark:text-white">{formatCurrency(data.totals[side])}</p>
            </div>
            {!data[side].length && <p className="p-5 text-sm text-dark-5 dark:text-dark-6">{EMPTY.reimbursements}</p>}
            <ul className="divide-y divide-stroke dark:divide-dark-3">
              {data[side].map(row => {
                const title = row.label || row.description;
                return (
                  <li key={row.id} className="space-y-2 p-5">
                    <div className="flex justify-between gap-3 font-semibold">
                      <span className="break-words min-w-0">{title}</span>
                      <span className="figure shrink-0 text-base">{formatCurrency(row.outstanding)}</span>
                    </div>
                    <p className="text-sm text-dark-5 dark:text-dark-6">
                      {formatDay(row.date, "d MMM yyyy")} · {"owed" in row ? formatCurrency(row.owed) + " owed" : formatCurrency(row.amountIn) + " received"}
                    </p>
                    {"note" in row && row.note && <p className="break-words text-sm">{row.note}</p>}
                    {row.links.map(link => <p key={link.transactionId} className="text-xs">Linked: {link.label || link.description} · {formatCurrency(link.amount)}</p>)}
                    {"suggestion" in row && row.suggestion && matching !== row.id ? (
                      <p className="flex flex-wrap items-center gap-2 text-sm text-primary">
                        {proposalSummary(linksTotal(row.suggestion.links), row.suggestion.links.length, formatCurrency)}
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs">{MATCH_LABELS[row.suggestion.match]}</span>
                      </p>
                    ) : null}
                    {matching === row.id ? (
                      <RepaymentMatcher
                        transactionId={row.id}
                        onClose={() => setMatching(null)}
                        onDone={async (done) => {
                          setMatching(null);
                          await refresh();
                          setMessage(done);
                        }}
                      />
                    ) : null}
                    <div className="flex flex-wrap gap-2 pt-1">
                      {side === "unused" && matching !== row.id ? (
                        <Button size="sm" variant="secondary" disabled={busy} onClick={() => setMatching(row.id)}>
                          Match…
                        </Button>
                      ) : null}
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPicker({ id: row.id, title, mode: side === "owed" ? "reimbursements" : "expenses" })}>
                        {side === "owed" ? "Reimbursed by…" : "Link expenses…"}
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void refresh(row.id)}>
                        {side === "unused" && row.links.length ? "Mark the rest resolved" : "Mark resolved"}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {!!data.resolved.length && (
        <details className="rounded-xl border border-stroke bg-white shadow-card dark:border-stroke-dark dark:bg-gray-dark p-4">
          <summary className="cursor-pointer">Resolved manually ({data.resolved.length})</summary>
          {data.resolved.map(row => (
            <div key={row.id + (row.kind ?? "")} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                {row.date} · {row.label || row.description} · {formatCurrency(row.amount)}
                {row.kind === "rest" && row.restCategory ? ` · the rest (${formatCurrency(row.outstanding ?? 0)}) is ${row.restCategory.name}` : ""}
              </span>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void refresh(row.id, false, [], row.kind === "rest")}>Undo</Button>
            </div>
          ))}
        </details>
      )}
      {picker && <ReimbursementLinkPicker isOpen subject={{ transactionId: picker.id }} mode={picker.mode} subjectTitle={picker.title}
        onClose={() => setPicker(null)} onSaved={({ warnings }) => { setPicker(null); void refresh(undefined, true, warnings); }} />}
    </main>
  );
}
