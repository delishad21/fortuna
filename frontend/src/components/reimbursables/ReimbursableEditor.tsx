"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/Button";
import { reimbursementInput, type ReimbursableFlag, type ReimbursableInput } from "@/lib/reimbursables";
import { FieldLabel, OwedByField, fieldClass, loadOwedByNames } from "./OwedByField";

/**
 * Marks an expense reimbursable, or edits it: who owes it (optional, with the
 * names used before), what is owed (the whole amount unless less) and a note.
 * For several entries at once (count > 1), an empty Owed by leaves each as it is.
 */
export function ReimbursableEditor({ current, amountOut, count = 1, disabled, onSave, onClear, onCancel }: {
  current?: ReimbursableFlag | null;
  amountOut?: number;
  count?: number;
  disabled?: boolean;
  onSave: (input: ReimbursableInput) => Promise<void>;
  onClear?: () => Promise<void>;
  onCancel?: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(current && current.owed !== amountOut ? current.owed.toFixed(2) : "");
  const [note, setNote] = useState(current?.note || "");
  const [owedBy, setOwedBy] = useState(current?.owedBy || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const several = count > 1;
  const submit = async (clear = false) => {
    setSaving(true);
    setError("");
    try {
      if (clear) await onClear?.();
      else {
        await onSave(reimbursementInput(value, note, amountOut, { name: owedBy, keepWhenEmpty: several }));
        // A new name is offered next time.
        void loadOwedByNames(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="grid gap-3 text-sm">
      <OwedByField
        value={owedBy}
        onChange={setOwedBy}
        onSubmit={() => void submit()}
        placeholder={several ? "Who owes them?" : "Who owes it?"}
        hint={several ? "Left empty, each keeps who it's owed by." : undefined}
      />
      <div>
        <FieldLabel htmlFor={`${id}-amount`}>{several ? "Amount owed per expense" : "Amount owed"}</FieldLabel>
        <input id={`${id}-amount`} className={fieldClass} inputMode="decimal" placeholder="Full amount" value={value} onChange={(event) => setValue(event.target.value)} />
      </div>
      <div>
        <FieldLabel htmlFor={`${id}-note`}>Note</FieldLabel>
        <input id={`${id}-note`} className={fieldClass} maxLength={500} placeholder="What it was for" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {error && <p role="alert" className="text-red">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={disabled || saving} onClick={() => void submit()}>{current ? "Save" : "Mark reimbursable"}</Button>
        {onClear && <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => void submit(true)}>Unmark</Button>}
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
