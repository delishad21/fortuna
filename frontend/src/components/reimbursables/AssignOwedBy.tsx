"use client";

import { useState } from "react";
import { setReimbursableOwedBy } from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { REIMBURSEMENTS } from "@/lib/glossary";
import { cleanOwedBy } from "@/lib/reimbursables";
import { OwedByField, loadOwedByNames } from "./OwedByField";

/**
 * Who owes one or more items on Reimbursements: the Owed by field with the
 * names used before, in a small dialog. Empty takes the name off.
 */
export function AssignOwedBy({
  ids,
  summary,
  current,
  onClose,
  onDone,
}: {
  ids: string[];
  /** "Grab · $12.40" or "3 items · $45.20". */
  summary: string;
  /** The name they share now, if any. */
  current?: string | null;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState(current ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const result = await setReimbursableOwedBy(ids, cleanOwedBy(name) || null);
      void loadOwedByNames(true);
      const count = ids.length - result.skipped.length;
      const what = count === 1 ? "1 item" : `${count} items`;
      await onDone(result.owedBy ? `${what} owed by ${result.owedBy}.` : `${what} not assigned.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setSaving(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-owed-by-title"
        className="w-full max-w-sm rounded-xl border border-stroke bg-white p-4 shadow-card dark:border-stroke-dark dark:bg-gray-dark"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.key === "Escape" && onClose()}
      >
        <h2 id="assign-owed-by-title" className="text-base font-semibold text-dark dark:text-white">
          {ids.length === 1 ? "Who owes this?" : "Who owes these?"}
        </h2>
        <p className="mb-3 mt-0.5 truncate text-sm text-dark-5 dark:text-dark-6">{summary}</p>
        <OwedByField
          value={name}
          onChange={setName}
          onSubmit={() => void save()}
          autoFocus
          label={REIMBURSEMENTS.owedBy}
          placeholder="Name"
          hint={current && !cleanOwedBy(name) ? `Saving with no name moves ${ids.length === 1 ? "it" : "them"} to ${REIMBURSEMENTS.unassigned}.` : undefined}
        />
        {error ? (
          <p role="alert" className="mt-2 text-sm text-red">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" size="sm" disabled={saving || (!current && !cleanOwedBy(name))} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
