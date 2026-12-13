"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { reimbursementInput, type ReimbursableFlag, type ReimbursableInput } from "@/lib/reimbursables";

export function ReimbursableEditor({ current, amountOut, count = 1, disabled, onSave, onClear, onCancel }: {
  current?: ReimbursableFlag | null;
  amountOut?: number;
  count?: number;
  disabled?: boolean;
  onSave: (input: ReimbursableInput) => Promise<void>;
  onClear?: () => Promise<void>;
  onCancel?: () => void;
}) {
  const [value, setValue] = useState(current && current.owed !== amountOut ? current.owed.toFixed(2) : "");
  const [note, setNote] = useState(current?.note || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async (clear = false) => {
    setSaving(true);
    setError("");
    try {
      if (clear) await onClear?.();
      else await onSave(reimbursementInput(value, note, amountOut));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };
  const field = "mt-1 block w-full rounded border border-stroke bg-transparent p-2 dark:border-dark-3";
  return (
    <div className="grid gap-3 text-sm">
      <label>Amount owed{count > 1 ? " per expense" : ""} (optional)
        <input className={field} inputMode="decimal" placeholder="Full amount" value={value} onChange={event => setValue(event.target.value)} />
      </label>
      <label>Note (optional)
        <input className={field} maxLength={500} placeholder="Who owes it?" value={note} onChange={event => setNote(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-red">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={disabled || saving} onClick={() => void submit()}>{current ? "Save" : "Mark reimbursable"}</Button>
        {onClear && <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void submit(true)}>Unmark</Button>}
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
