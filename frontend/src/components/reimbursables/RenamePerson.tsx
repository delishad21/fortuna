"use client";

import { useState } from "react";
import { renameOwedByPerson } from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { mergeConfirmText, renameDoneText, renameProblem, type OwedByRename } from "@/lib/reimbursables";
import { OwedByField, loadOwedByNames } from "./OwedByField";

/**
 * Renames a person in Owed by, on every entry they owe (resolved ones too),
 * in a small dialog. A name someone already has merges the two, after a
 * confirm that says so.
 */
export function RenamePerson({
  person,
  onClose,
  onDone,
}: {
  person: string;
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const [name, setName] = useState(person);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The merge waiting for a yes, from the server's preview.
  const [merge, setMerge] = useState<OwedByRename | null>(null);
  const problem = renameProblem(name);
  const unchanged = name.replace(/\s+/g, " ").trim() === person;

  const run = async (confirmed: boolean) => {
    setSaving(true);
    setError("");
    try {
      if (!confirmed) {
        const preview = await renameOwedByPerson(person, name, true);
        if (preview.merged) {
          setMerge(preview);
          setSaving(false);
          return;
        }
      }
      const result = await renameOwedByPerson(person, name);
      void loadOwedByNames(true);
      await onDone(renameDoneText(result));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not rename");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-person-title"
        className="w-full max-w-sm rounded-xl border border-stroke bg-white p-4 shadow-card dark:border-stroke-dark dark:bg-gray-dark"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.key === "Escape" && onClose()}
      >
        <h2 id="rename-person-title" className="text-base font-semibold text-dark dark:text-white">
          {merge ? `Merge into ${merge.merged?.name}?` : `Rename ${person}`}
        </h2>
        {merge ? (
          <p className="mt-2 text-sm text-dark dark:text-white">{mergeConfirmText(merge)}</p>
        ) : (
          <>
            <p className="mb-3 mt-0.5 text-sm text-dark-5 dark:text-dark-6">Every entry owed by {person} gets the new name.</p>
            <OwedByField
              value={name}
              onChange={setName}
              onSubmit={() => !problem && !unchanged && void run(false)}
              autoFocus
              optional={false}
              label="New name"
              placeholder="Name"
              hint={problem && name.trim() ? problem : undefined}
            />
          </>
        )}
        {error ? (
          <p role="alert" className="mt-2 text-sm text-red">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={merge ? () => setMerge(null) : onClose}>
            {merge ? "Back" : "Cancel"}
          </Button>
          {merge ? (
            <Button type="button" size="sm" disabled={saving} onClick={() => void run(true)}>
              Merge
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={saving || !!problem || unchanged} onClick={() => void run(false)}>
              Rename
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
