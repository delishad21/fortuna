"use client";
import { formatDayIn } from "@/lib/timezone";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Layers, Trash2 } from "lucide-react";
import { discardAgentDraft } from "@/app/actions/agentDrafts";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Checkbox } from "@/components/ui/Checkbox";
import { EmptyState } from "@/components/ui/EmptyState";
import { EMPTY } from "@/lib/glossary";
import { Modal } from "@/components/ui/Modal";
import { isOpenDraft } from "@/lib/stagedDrafts";

type StagedDraft = Record<string, any>;
type SelectionUpdate = Set<string> | ((current: Set<string>) => Set<string>);

/**
 * The staged imports list: pick some to review together, open one, or delete
 * them. Shown on Imports and on To review.
 */
export function StagedImportsList({
  drafts,
  selectedDraftIds,
  onSelectedChange,
  onReview,
  reviewing = false,
  draftHref,
  onUpload,
}: {
  drafts: StagedDraft[];
  selectedDraftIds: Set<string>;
  onSelectedChange: (next: SelectionUpdate) => void;
  /** Review these drafts together. */
  onReview: (draftIds: string[]) => void;
  reviewing?: boolean;
  /** Where a draft's name links to. */
  draftHref: (draftId: string) => string;
  /** Where "Upload a statement" goes; without it, to Imports. */
  onUpload?: () => void;
}) {
  const router = useRouter();
  const zone = useTimeZone();
  const [removedDraftIds, setRemovedDraftIds] = useState<Set<string>>(
    new Set(),
  );
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const staged = drafts.filter(
    (d) => isOpenDraft(d) && !removedDraftIds.has(d.id),
  );
  const deleteTargets = (pendingDelete || [])
    .map((id) => staged.find((draft) => draft.id === id))
    .filter((draft): draft is (typeof staged)[number] => !!draft);
  const deleteDrafts = async (draftIds: string[]) => {
    setDeleting(true);
    setDeleteError("");
    const removed: string[] = [];
    try {
      for (const draftId of draftIds) {
        await discardAgentDraft(draftId);
        removed.push(draftId);
      }
    } catch (error) {
      setDeleteError(
        error instanceof Error
          ? error.message
          : "Could not delete the staged import",
      );
    } finally {
      setRemovedDraftIds((current) => new Set([...current, ...removed]));
      onSelectedChange((current) => {
        const next = new Set(current);
        removed.forEach((id) => next.delete(id));
        return next;
      });
      setDeleting(false);
      router.refresh();
    }
  };
  const allSelected =
    staged.length > 0 &&
    staged.every((draft) => selectedDraftIds.has(draft.id));
  // Staged imports joined by reimbursement links must be committed together.
  const missingPartners = staged.flatMap((draft) =>
    selectedDraftIds.has(draft.id)
      ? ((draft.linkedDraftIds || []) as string[])
          .filter((id) => !selectedDraftIds.has(id))
          .flatMap((id) => {
            const partner = staged.find((item) => item.id === id);
            return partner ? [{ draft, partner }] : [];
          })
      : [],
  );
  const toggleDraft = (draftId: string) => {
    onSelectedChange((current) => {
      const next = new Set(current);
      if (next.has(draftId)) next.delete(draftId);
      else next.add(draftId);
      return next;
    });
  };
  return (
    <>
      {!staged.length ? (
        <EmptyState
          icon={Layers}
          title={EMPTY.staged.title}
          message={EMPTY.staged.message}
          action={{
            label: EMPTY.staged.action,
            ...(onUpload ? { onClick: onUpload } : { href: "/imports" }),
          }}
        />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stroke px-5 py-3 dark:border-dark-3">
            <div className="flex items-center gap-3 text-sm">
              <Checkbox
                checked={allSelected}
                indeterminate={selectedDraftIds.size > 0 && !allSelected}
                disabled={!staged.length}
                aria-label="Select all staged imports"
                onChange={(checked) =>
                  onSelectedChange(
                    checked
                      ? new Set(staged.map((draft) => draft.id))
                      : new Set(),
                  )
                }
              />
              <span className="font-medium text-dark dark:text-white">
                {selectedDraftIds.size
                  ? `${selectedDraftIds.size} of ${staged.length} selected`
                  : `${staged.length} staged ${staged.length === 1 ? "import" : "imports"}`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                disabled={!selectedDraftIds.size || deleting}
                leftIcon={<Trash2 className="size-4" />}
                className="text-dark-5 hover:text-red dark:text-dark-6"
                onClick={() => setPendingDelete([...selectedDraftIds])}
              >
                Delete selected ({selectedDraftIds.size})
              </Button>
              <Button
                size="sm"
                disabled={!selectedDraftIds.size || reviewing}
                isLoading={reviewing}
                onClick={() => onReview([...selectedDraftIds])}
              >
                Review selected ({selectedDraftIds.size})
              </Button>
            </div>
          </div>
          {deleteError && (
            <p
              role="alert"
              className="border-b border-stroke bg-red/5 px-5 py-3 text-sm text-red dark:border-dark-3"
            >
              {deleteError}
            </p>
          )}
          {missingPartners.length > 0 && (
            <div
              role="status"
              className="space-y-2 border-b border-yellow-dark/30 bg-yellow-light-4 px-5 py-3 text-sm text-dark dark:bg-dark-3 dark:text-white"
            >
              {missingPartners.map(({ draft, partner }) => (
                <div
                  key={`${draft.id}:${partner.id}`}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    {draft.sourceFilename} has reimbursement links to{" "}
                    {partner.sourceFilename}. Linked imports must be committed
                    together.
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      onSelectedChange(
                        (current) => new Set([...current, partner.id]),
                      )
                    }
                  >
                    Select {partner.sourceFilename} too
                  </Button>
                </div>
              ))}
            </div>
          )}
          <ul className="divide-y divide-stroke dark:divide-dark-3">
            {staged.map((d) => {
              const selected = selectedDraftIds.has(d.id);
              const labelling = Number(d.reviewSummary?.labelling || 0);
              const reconciliation = Number(
                d.reviewSummary?.reconciliation || 0,
              );
              const rows = Number(d._count?.rows || 0);
              return (
                <li
                  key={d.id}
                  className={`flex items-center gap-4 px-5 py-3.5 transition-colors ${
                    selected
                      ? "bg-primary/5"
                      : "hover:bg-gray-1 dark:hover:bg-dark-3/40"
                  }`}
                >
                  <Checkbox
                    checked={selected}
                    aria-label={`Select ${d.sourceFilename}`}
                    onChange={() => toggleDraft(d.id)}
                  />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={draftHref(d.id)}
                      className="block truncate font-medium text-dark hover:text-primary dark:text-white dark:hover:text-primary"
                      title={`Review ${d.sourceFilename}`}
                    >
                      {d.sourceFilename}
                    </Link>
                    <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">
                      {rows} {rows === 1 ? "transaction" : "transactions"}
                      {d.mode === "trip" ? " · Trip import" : ""}
                      {d.createdAt
                        ? ` · Staged ${formatDayIn(d.createdAt, zone)}`
                        : ""}
                      {d.status === "valid" ? " · Validated" : ""}
                    </p>
                  </div>
                  <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                    {labelling > 0 && (
                      <span className="rounded-full bg-yellow-light-4 px-2 py-0.5 text-xs font-medium text-yellow-dark dark:bg-yellow-dark/15">
                        {labelling} to label
                      </span>
                    )}
                    {reconciliation > 0 && (
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                        {reconciliation} to reconcile
                      </span>
                    )}
                    {!labelling && !reconciliation && (
                      <span className="rounded-full bg-green/10 px-2 py-0.5 text-xs font-medium text-green">
                        Ready
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={deleting}
                    aria-label={`Delete ${d.sourceFilename}`}
                    title="Delete"
                    onClick={() => setPendingDelete([d.id])}
                    className="shrink-0 rounded-md p-2 text-dark-5 transition-colors hover:bg-red/10 hover:text-red disabled:opacity-50 dark:text-dark-6"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <Modal
        isOpen={deleteTargets.length > 0}
        onClose={() => setPendingDelete(null)}
        type="warning"
        title={
          deleteTargets.length === 1
            ? "Delete staged import?"
            : `Delete ${deleteTargets.length} staged imports?`
        }
        message={[
          deleteTargets.map((draft) => draft.sourceFilename).join("\n"),
          "",
          "Its rows and review edits are discarded and nothing is saved to your transactions. The uploaded statement stays in Statements.",
          ...(deleteTargets.some((draft) => (draft.linkedDraftIds || []).length)
            ? [
                "Reimbursement links between these rows and other staged imports are removed too.",
              ]
            : []),
        ].join("\n")}
        confirmText={
          deleteTargets.length === 1 ? "Delete import" : "Delete imports"
        }
        onConfirm={() =>
          void deleteDrafts(deleteTargets.map((draft) => draft.id))
        }
      />
    </>
  );
}
