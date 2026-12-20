"use client";

import { useState } from "react";
import { HandCoins } from "lucide-react";
import { clearTransactionsReimbursable, setTransactionsReimbursable } from "@/app/actions/reimbursables";
import { getTransaction } from "@/app/actions/transactions";
import { Button } from "@/components/ui/Button";
import { formatCurrency } from "@/components/analytics/parts";
import { ReimbursableEditor } from "./ReimbursableEditor";
import { PaidBackForm } from "./PaidBackForm";
import { REIMBURSEMENTS } from "@/lib/glossary";
import { Initial } from "./OwedByField";
import { flagFromRow, sharesSummary, type ReimbursableFlag } from "@/lib/reimbursables";

/**
 * A transaction's reimbursable flag in its details: "Owed by Madeline ·
 * $7.40" (or each person and their amount) and the note, with Mark / Edit /
 * Unmark. Saves straight away.
 */
export function ReimbursableSection({
  transaction,
  onChanged,
}: {
  transaction: Parameters<typeof flagFromRow>[0] & { id: string; amountOut: number | null };
  onChanged: () => void | Promise<void>;
}) {
  const [flag, setFlag] = useState<ReimbursableFlag | null>(flagFromRow(transaction));
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [done, setDone] = useState("");

  return (
    <div className="mt-3 flex flex-col gap-3 rounded-lg border border-stroke px-3 py-2 dark:border-dark-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {flag ? (
          <p className="flex min-w-0 items-center gap-2 text-sm text-dark dark:text-white">
            {flag.owedBy && (flag.shares?.length ?? 0) < 2 ? <Initial name={flag.owedBy} /> : null}
            <span className="min-w-0">
              <span className="font-medium">{sharesSummary(flag, formatCurrency)}</span>
              {flag.note ? <span className="block truncate text-xs text-dark-5 dark:text-dark-6">{flag.note}</span> : null}
            </span>
          </p>
        ) : (
          <p className="text-xs text-dark-5 dark:text-dark-6">Not reimbursable</p>
        )}
        {!editing && !paying ? (
          <span className="flex flex-wrap gap-2">
            {flag && !flag.resolvedAt ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => { setDone(""); setPaying(true); }}>
                {REIMBURSEMENTS.paidBack}…
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="secondary" leftIcon={<HandCoins className="h-4 w-4" />} onClick={() => setEditing(true)}>
              {flag ? "Edit reimbursable" : "Reimbursable…"}
            </Button>
          </span>
        ) : null}
      </div>
      {done ? <p role="status" className="text-xs text-green">{done}</p> : null}
      {paying ? (
        <PaidBackForm
          transactionId={transaction.id}
          onCancel={() => setPaying(false)}
          onDone={async (message) => {
            setPaying(false);
            setDone(message);
            await onChanged();
          }}
        />
      ) : null}
      {editing ? (
        <ReimbursableEditor
          current={flag}
          amountOut={Number(transaction.amountOut || 0)}
          onCancel={() => setEditing(false)}
          onSave={async (input) => {
            await setTransactionsReimbursable({ ids: [transaction.id], ...input });
            const fresh = await getTransaction(transaction.id).catch(() => null);
            setFlag(fresh ? flagFromRow(fresh.transaction ?? fresh) : null);
            setEditing(false);
            await onChanged();
          }}
          onClear={async () => {
            await clearTransactionsReimbursable([transaction.id]);
            setFlag(null);
            setEditing(false);
            await onChanged();
          }}
        />
      ) : null}
    </div>
  );
}
