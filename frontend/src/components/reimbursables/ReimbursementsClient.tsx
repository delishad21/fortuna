"use client";

import { useState } from "react";
import { getOutstandingReimbursements, resolveReimbursement } from "@/app/actions/reimbursables";
import { ReimbursementLinkPicker, type ReimbursementPickerMode } from "@/components/reimbursement/ReimbursementLinkPicker";
import { Button } from "@/components/ui/Button";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import type { ReimbursementOverview } from "@/lib/reimbursables";

export function ReimbursementsClient({ initial }: { initial: ReimbursementOverview }) {
  const [data, setData] = useState(initial);
  const [picker, setPicker] = useState<{ id: string; title: string; mode: ReimbursementPickerMode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function refresh(id?: string, resolved = true, warnings: string[] = []) {
    setBusy(true);
    setMessage(warnings.join(" "));
    try {
      if (id) await resolveReimbursement(id, resolved);
      setData(await getOutstandingReimbursements());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not refresh reimbursements");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="space-y-5">
      <h1 className="text-2xl font-bold text-dark dark:text-white">Reimbursements</h1>
      {message && <p role="alert">{message}</p>}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {(["owed", "unused"] as const).map(side => (
          <section key={side} className="min-w-0 rounded-xl bg-white shadow-1 dark:bg-gray-dark">
            <h2 className="flex flex-wrap justify-between gap-2 border-b border-stroke p-5 text-lg font-bold dark:border-dark-3">
              {side === "owed" ? "Owed to me" : "Unused money in"}
              <span className="text-primary">{formatCurrency(data.totals[side])}</span>
            </h2>
            {!data[side].length && <p className="p-5 text-sm">Nothing outstanding</p>}
            <ul className="divide-y divide-stroke dark:divide-dark-3">
              {data[side].map(row => {
                const title = row.label || row.description;
                return (
                  <li key={row.id} className="space-y-2 p-5">
                    <div className="flex justify-between gap-3 font-semibold">
                      <span className="break-words min-w-0">{title}</span>
                      <span className="tabular-nums">{formatCurrency(row.outstanding)}</span>
                    </div>
                    <p className="text-sm text-dark-5 dark:text-dark-6">
                      {formatDay(row.date, "d MMM yyyy")} · {"owed" in row ? formatCurrency(row.owed) + " owed" : formatCurrency(row.amountIn) + " received"}
                    </p>
                    {"note" in row && row.note && <p className="break-words text-sm">{row.note}</p>}
                    {row.links.map(link => <p key={link.transactionId} className="text-xs">Linked: {link.label || link.description} · {formatCurrency(link.amount)}</p>)}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPicker({ id: row.id, title, mode: side === "owed" ? "reimbursements" : "expenses" })}>
                        {side === "owed" ? "Reimbursed by…" : "Link expenses…"}
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void refresh(row.id)}>Mark resolved</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {!!data.resolved.length && (
        <details className="rounded-lg bg-white p-4 dark:bg-gray-dark">
          <summary className="cursor-pointer">Resolved manually ({data.resolved.length})</summary>
          {data.resolved.map(row => (
            <div key={row.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              {row.date} · {row.label || row.description} · {formatCurrency(row.amount)}
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => void refresh(row.id, false)}>Undo</Button>
            </div>
          ))}
        </details>
      )}
      {picker && <ReimbursementLinkPicker isOpen subject={{ transactionId: picker.id }} mode={picker.mode} subjectTitle={picker.title}
        onClose={() => setPicker(null)} onSaved={({ warnings }) => { setPicker(null); void refresh(undefined, true, warnings); }} />}
    </main>
  );
}
