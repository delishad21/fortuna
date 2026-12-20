"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, GitCompare, RefreshCw, Scissors, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TransactionTable } from "@/components/transaction-table/TransactionTable";
import { ReimbursableEditor } from "@/components/reimbursables/ReimbursableEditor";
import { flagFromRow, owedByOfShares, owedSummary } from "@/lib/reimbursables";
import { ReimbursementLinkPicker } from "@/components/reimbursement/ReimbursementLinkPicker";
import { SplitTransactionModal } from "@/components/transactions/SplitTransactionModal";
import { SPLIT, stagedSplitParts } from "../../../shared/split";
import { NewCategoryModal, withCategory } from "@/components/ui/NewCategoryModal";
import {
  commitAgentDraftSelection,
  decideAgentProposal,
  getAgentDraft,
  reconcileAgentDraft,
  setAgentDraftRowMerchantLogo,
  updateAgentDraftRow,
  uploadAgentDraftRowImage,
  validateAgentDraftSelection,
} from "@/app/actions/agentDrafts";
import { getCategories } from "@/app/actions/categories";
import { getAccountNumbers } from "@/app/actions/accountNumbers";
import { getAccounts } from "@/app/actions/accounts";
import type { Account } from "@/lib/accountTypes";
import { combinedPlans, type ReconcileChange } from "@/lib/reconcile";
import { ReconcilePanel } from "./ReconcilePanel";
import { DraftBalanceInput, DraftImageCell } from "./DraftRowExtras";
import { stagedAttention } from "@/lib/entryDetails";
import { stagedRowOriginal } from "@/lib/foreignAmounts";
import { ENTRY_TYPE } from "@/lib/glossary";
import {
  draftTableRows,
  selectedRowIndices,
  withNewCategory,
} from "./draftReviewRows";

type DraftRow = Record<string, any>;
type Draft = Record<string, any> & { rows: DraftRow[] };
type RowUpdate = {
  currentPayload?: Record<string, unknown>;
  selected?: boolean;
};

/** What a commit does to logged entries, for the confirmation, e.g. "\n\n3 confirm logged entries, 2 are new. 1 logged entry is deleted." */
function reconcileNote(selection: Record<string, any>) {
  const plans = (selection.validations || [])
    .map((item: Record<string, any>) => item.validation?.reconcile)
    .filter(Boolean);
  if (!plans.length) return "";
  const sum = (key: string) => plans.reduce((total: number, plan: Record<string, number>) => total + Number(plan[key] || 0), 0);
  const parts = [`${sum("matched")} confirm logged entries, ${sum("gaps")} are new.`];
  if (sum("toDelete")) parts.push(`${sum("toDelete")} logged entr${sum("toDelete") === 1 ? "y is" : "ies are"} deleted.`);
  if (sum("toMove")) parts.push(`${sum("toMove")} logged entr${sum("toMove") === 1 ? "y moves" : "ies move"} to another account.`);
  return `\n\n${parts.join(" ")}`;
}

export function AgentDraftReviewClient({
  initialDraft,
  initialDrafts,
  embedded = false,
  onCommitted,
  returnTo,
  returnLabel,
  fill = false,
  reviewActionLeft,
}: {
  initialDraft?: Draft;
  initialDrafts?: Draft[];
  embedded?: boolean;
  onCommitted?: () => void;
  /** Where "back" and a finished commit go, e.g. the chat that opened this import. */
  returnTo?: string;
  /** What the way back to `returnTo` says; "Back to chat" by default. */
  returnLabel?: string;
  /** Embedded in a container that sets the height, such as the chat's side panel. */
  fill?: boolean;
  /** Rendered just left of the "Validate & commit" button. */
  reviewActionLeft?: ReactNode;
}) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Draft[]>(
    initialDrafts || (initialDraft ? [initialDraft] : []),
  );
  const draftsRef = useRef(drafts);
  const rowUpdateQueuesRef = useRef(new Map<string, Promise<void>>());
  const pendingUpdateCountRef = useRef(0);
  const [categories, setCategories] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [financialAccounts, setFinancialAccounts] = useState<Account[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pendingCommit, setPendingCommit] = useState<Record<string, any> | null>(null);
  const [linkPicker, setLinkPicker] = useState<null | {
    draftId: string;
    rowId: string;
    title: string;
    mode: "expenses" | "reimbursements";
  }>(null);
  // "New category" was pressed: from this row's category picker, or from nowhere in particular.
  const [newCategoryFor, setNewCategoryFor] = useState<null | {
    row: { draftId: string; rowId: string } | null;
  }>(null);
  const [editingOwed, setEditingOwed] = useState<string | null>(null);
  /** The staged row whose Split editor is open. */
  const [splitting, setSplitting] = useState<{ draftId: string; rowId: string } | null>(null);
  const [showReconcile, setShowReconcile] = useState(false);

  useEffect(() => {
    Promise.all([getCategories({ scope: "settings" }), getAccountNumbers()])
      .then(([nextCategories, nextAccounts]) => {
        setCategories(nextCategories);
        setAccounts(nextAccounts);
      })
      .catch((error) => setMessage(error.message));
    // For moving logged entries the statement doesn't show to another account.
    getAccounts()
      .then(setFinancialAccounts)
      .catch(() => setFinancialAccounts([]));
  }, []);

  useEffect(() => {
    draftsRef.current = drafts;
  }, [drafts]);

  const flatRows = useMemo(() => draftTableRows(drafts), [drafts]);
  const splittingRow = splitting
    ? flatRows.find((item) => String(item.draft.id) === splitting.draftId && String(item.row.id) === splitting.rowId) ?? null
    : null;
  const transactions = flatRows.map((item) => item.transaction);
  const selectedIndices = selectedRowIndices(flatRows);

  const refresh = async () => {
    const nextDrafts = await Promise.all(
      draftsRef.current.map((draft) =>
        getAgentDraft(draft.id).then((result) => result.draft as Draft),
      ),
    );
    draftsRef.current = nextDrafts;
    setDrafts(nextDrafts);
  };

  const replaceDraft = (draftId: string, nextDraft: Draft) => {
    const nextDrafts = draftsRef.current.map((draft) =>
      draft.id === draftId ? nextDraft : draft,
    );
    draftsRef.current = nextDrafts;
    setDrafts(nextDrafts);
  };

  const updateRow = (
    index: number,
    createInput: (latestRow: DraftRow) => RowUpdate,
  ) => {
    const item = flatRows[index];
    if (!item) return;
    updateRowById(String(item.draft.id), String(item.row.id), createInput);
  };

  /** Saves a row change after any earlier one on that row, retrying once on a stale version. */
  const updateRowById = (
    draftId: string,
    rowId: string,
    createInput: (latestRow: DraftRow) => RowUpdate,
  ) => {
    const queueKey = `${draftId}:${rowId}`;
    const previous = rowUpdateQueuesRef.current.get(queueKey) ||
      Promise.resolve();

    pendingUpdateCountRef.current += 1;
    setBusy(true);
    setMessage("");
    setPendingCommit(null);

    const run = previous
      .catch(() => undefined)
      .then(async () => {
        let latestDraft = draftsRef.current.find(
          (draft) => String(draft.id) === draftId,
        );
        let latestRow = latestDraft?.rows.find(
          (row) => String(row.id) === rowId,
        );
        if (!latestDraft || !latestRow) return;

        const save = (row: DraftRow) => {
          const input = createInput(row);
          return updateAgentDraftRow(draftId, rowId, {
            expectedVersion: row.version,
            ...input,
            ...(input.currentPayload
              ? { reviewStatus: "edited" as const }
              : {}),
          });
        };

        try {
          await save(latestRow);
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "Draft row is stale") {
            throw error;
          }
          const refreshed = (await getAgentDraft(draftId)).draft as Draft;
          replaceDraft(draftId, refreshed);
          latestDraft = refreshed;
          latestRow = refreshed.rows.find((row) => String(row.id) === rowId);
          if (!latestRow) return;
          await save(latestRow);
        }

        const refreshed = (await getAgentDraft(draftId)).draft as Draft;
        replaceDraft(draftId, refreshed);
      })
      .catch((error) => {
        setMessage(
          error instanceof Error ? error.message : "Could not update row",
        );
      })
      .finally(() => {
        if (rowUpdateQueuesRef.current.get(queueKey) === run) {
          rowUpdateQueuesRef.current.delete(queueKey);
        }
        pendingUpdateCountRef.current -= 1;
        if (pendingUpdateCountRef.current === 0) setBusy(false);
      });

    rowUpdateQueuesRef.current.set(queueKey, run);
  };

  const updateField = (index: number, field: string, value: any) => {
    const item = flatRows[index];
    if (!item) return;
    updateRow(index, (latestRow) => ({
      currentPayload: { ...latestRow.currentPayload, [field]: value },
    }));
  };

  const setAllSelected = async (selected: boolean) => {
    setBusy(true);
    setMessage("");
    setPendingCommit(null);
    try {
      await Promise.all(
        flatRows
          .filter((item) => item.row.selected !== selected)
          .map((item) =>
            updateAgentDraftRow(item.draft.id, item.row.id, {
              expectedVersion: item.row.version,
              selected,
            }),
          ),
      );
      await refresh();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not update rows",
      );
    } finally {
      setBusy(false);
    }
  };

  const commitValidated = async (selection: Record<string, any>) => {
    setBusy(true);
    setMessage("");
    try {
      // One commit for every selected file: links between them are kept, and
      // nothing is saved if any file fails.
      await commitAgentDraftSelection(
        selection.validations.map(
          ({ draftId, validation }: Record<string, any>) => ({
            draftId,
            confirmationToken: validation.confirmationToken,
          }),
        ),
      );
      setPendingCommit(null);
      if (onCommitted) onCommitted();
      else {
        router.push(returnTo || "/imports?tab=history");
        router.refresh();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Commit failed");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const commitSelectedDrafts = async () => {
    setBusy(true);
    setMessage("");
    setPendingCommit(null);
    try {
      const candidates = drafts.filter((draft) =>
        draft.rows.some((row: DraftRow) => row.selected),
      );
      if (!candidates.length) return;
      const selection = await validateAgentDraftSelection(candidates.map((draft) => draft.id));
      const invalid = selection.validations.filter((item: Record<string, any>) => !item.validation.valid);
      if (invalid.length) {
        setMessage(
          invalid
            .flatMap(({ filename, validation }: Record<string, any>) =>
              [
                ...(validation.errors || []),
                ...(validation.warnings || []),
              ].map(
                (item: any) =>
                  `${filename}${item.rowIndex !== undefined ? ` row ${item.rowIndex + 1}` : ""}: ${item.message}`,
              ),
            )
            .join("\n") || "Resolve the flagged rows before committing.",
        );
        await refresh();
        return;
      }
      const selected = selection.validations.reduce(
        (sum: number, item: Record<string, any>) => sum + Number(item.validation.summary?.selected || 0),
        0,
      );
      if (selection.duplicates.length) {
        setPendingCommit(selection);
        return;
      }
      if (
        !window.confirm(
          `Commit ${selected} selected rows across ${selection.validations.length} staged import${selection.validations.length === 1 ? "" : "s"}?${reconcileNote(selection)}`,
        )
      )
        return;
      await commitValidated(selection);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Commit failed");
    } finally {
      setBusy(false);
    }
  };

  /** A category was created from the picker: list it, and set it on the row it was picked for. */
  const categoryCreated = (
    category: { id: string; name: string; color: string },
    row: { draftId: string; rowId: string } | null,
  ) => {
    setCategories((current) => withCategory(current, category));
    if (!row) return;
    updateRowById(row.draftId, row.rowId, (latestRow) => ({
      currentPayload: withNewCategory(latestRow.currentPayload, category.id),
    }));
  };

  /** Change a draft's reconcile plan; retried once on a newer draft version. */
  const changeReconcile = async (draftId: string, change: ReconcileChange) => {
    setBusy(true);
    setMessage("");
    setPendingCommit(null);
    try {
      await Promise.all(
        [...rowUpdateQueuesRef.current.values()].map((queued) => queued.catch(() => undefined)),
      );
      const save = (version: number) =>
        reconcileAgentDraft(draftId, { expectedVersion: version, ...change });
      const current = draftsRef.current.find((draft) => String(draft.id) === draftId);
      try {
        await save(Number(current?.version));
      } catch (error) {
        if (!(error instanceof Error) || error.message !== "Import draft is stale") throw error;
        const latest = (await getAgentDraft(draftId)).draft as Draft;
        await save(Number(latest.version));
      }
      replaceDraft(draftId, (await getAgentDraft(draftId)).draft as Draft);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not change the match");
    } finally {
      setBusy(false);
    }
  };

  /** Mark the row first; a second click edits its optional links. */
  const openReimbursement = async (globalIndex: number) => {
    const item = flatRows[globalIndex];
    if (!item) return;
    const draftId = String(item.draft.id);
    const rowId = String(item.row.id);
    const payload = item.row.currentPayload || {};
    if (!(Number(payload.amountIn || 0) > 0)) {
      setMessage("Only money-in rows can be reimbursements.");
      return;
    }
    if (payload.linkage?.type !== "reimbursement") {
      updateField(globalIndex, "linkage", { type: "reimbursement" });
      return;
    }
    setLinkPicker({
      draftId,
      rowId,
      title: String(payload.label || payload.description || "Reimbursement"),
      mode: "expenses",
    });
  };

  const openReimbursedBy = (globalIndex: number) => {
    const item = flatRows[globalIndex];
    if (!item) return;
    const payload = item.row.currentPayload || {};
    setLinkPicker({
      draftId: String(item.draft.id),
      rowId: String(item.row.id),
      title: String(payload.label || payload.description || "Expense"),
      mode: "reimbursements",
    });
  };

  // Money out of a bank statement row that isn't internal can be owed back.
  const canOwe = (item: { draft: Draft; row: DraftRow }) =>
    item.draft.mode === "main" &&
    Number(item.row.currentPayload?.amountOut) > 0 &&
    item.row.currentPayload?.linkage?.type !== "internal";

  const reconcilePlans = combinedPlans(drafts as any);
  const reconcileCount = reconcilePlans.reduce(
    (sum, { plan }) => sum + plan.summary.matched + plan.summary.leftovers,
    0,
  );
  const reconcileLeftovers = reconcilePlans.reduce(
    (sum, { plan }) => sum + plan.summary.leftovers,
    0,
  );

  // Linked rows must be committed together: flag pairs where only one side is selected.
  const linkProblems = useMemo(() => {
    const rowsById = new Map<string, { draft: Draft; row: DraftRow; index: number }>();
    flatRows.forEach((item, index) =>
      rowsById.set(String(item.row.id), { draft: item.draft, row: item.row, index }),
    );
    const seen = new Set<string>();
    const problems: Array<{ key: string; message: string; selectIndex?: number }> = [];
    for (const item of flatRows) {
      const views = [
        ...(item.row.links?.asReimbursement || []),
        ...(item.row.links?.asExpense || []),
      ] as Array<Record<string, any>>;
      for (const view of views) {
        if (!view.stagedRowId) continue;
        const pairKey = [String(item.row.id), String(view.stagedRowId)].sort().join(":");
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);
        const partner = rowsById.get(String(view.stagedRowId));
        const name = (row: DraftRow) =>
          String(row.currentPayload?.label || row.currentPayload?.description || "row");
        if (!partner) {
          if (item.row.selected)
            problems.push({
              key: pairKey,
              message: `${item.draft.sourceFilename} row ${item.row.rowIndex + 1} (${name(item.row)}) is linked to row ${(view.rowIndex ?? 0) + 1} of ${view.filename || "another staged import"}, which isn't in this review. Open both imports together to commit them, or remove the link.`,
            });
          continue;
        }
        if (!!item.row.selected === !!partner.row.selected) continue;
        const unselected = item.row.selected ? partner : { draft: item.draft, row: item.row, index: flatRows.indexOf(item) };
        const selected = item.row.selected ? item : partner;
        problems.push({
          key: pairKey,
          message: `${selected.draft.sourceFilename} row ${selected.row.rowIndex + 1} (${name(selected.row)}) is linked to ${unselected.draft.sourceFilename} row ${unselected.row.rowIndex + 1} (${name(unselected.row)}), which isn't selected.`,
          selectIndex: unselected.index,
        });
      }
    }
    return problems;
  }, [flatRows]);

  return (
    <div
      className={
        embedded
          ? fill
            ? "h-full"
            : "h-[68vh]"
          : "h-[calc(100vh-9rem)] space-y-3"
      }
    >
      {!embedded && (
        <div className="flex items-end justify-between">
          <div>
            <Link href={returnTo || "/imports"} className="text-sm text-primary">
              {returnTo ? `← ${returnLabel || "Back to chat"}` : "← Imports"}
            </Link>
            <h1 className="font-display text-2xl font-bold text-dark dark:text-white">
              {drafts.length === 1
                ? drafts[0].sourceFilename
                : "Staged imports"}
            </h1>
          </div>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => void refresh()}
            leftIcon={<RefreshCw className="size-4" />}
          >
            Refresh
          </Button>
        </div>
      )}
      {message && (
        <div className="whitespace-pre-wrap rounded-lg border border-stroke p-3 text-sm text-dark dark:border-dark-3 dark:text-white">
          {message}
        </div>
      )}
      {linkProblems.length > 0 && (
        <section
          className="rounded-lg border border-yellow-dark/40 bg-yellow-light-4 p-3 text-sm text-dark dark:bg-dark-3 dark:text-white"
          aria-label="Linked rows that will not be committed together"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-yellow-dark" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-medium">
                Linked rows must be committed together
              </p>
              {linkProblems.map((problem) => (
                <div key={problem.key} className="flex flex-wrap items-center gap-2">
                  <span className="text-dark-5 dark:text-dark-6">{problem.message}</span>
                  {problem.selectIndex !== undefined && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        updateRow(problem.selectIndex as number, () => ({ selected: true }))
                      }
                    >
                      Select it
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
      {pendingCommit && (
        <section className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-dark dark:text-white" aria-label="Possible duplicate transactions">
          <h2 className="font-semibold">Review {pendingCommit.duplicates.length} possible duplicate{pendingCommit.duplicates.length === 1 ? "" : "s"}</h2>
          <p className="mt-1 text-dark-5 dark:text-dark-6">These selected rows look like transactions already saved or selected elsewhere in this staged import. Exclude a row if it should not be imported.</p>
          <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto">
            {pendingCommit.duplicates.map((finding: Record<string, any>, index: number) => (
              <li key={`${finding.row.rowId}:${finding.match.rowId}:${index}`} className="rounded-md bg-white/70 p-3 dark:bg-dark-3">
                <span className="font-medium">{finding.row.filename} · row {finding.row.rowIndex + 1}: {finding.row.date} · {finding.row.description} · {finding.row.amountIn ? "+" : "−"}S${Number(finding.row.amountIn || finding.row.amountOut || 0).toFixed(2)}</span>
                <span className="block text-dark-5 dark:text-dark-6">Matches {finding.match.source === "saved" ? "saved transaction" : `${finding.match.filename} row ${finding.match.rowIndex + 1}`}: {finding.match.date} · {finding.match.description} · {finding.reasons.join(", ")}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setPendingCommit(null)}>Back to review</Button>
            <Button disabled={busy} onClick={() => void commitValidated(pendingCommit)}>Commit anyway</Button>
          </div>
        </section>
      )}
      <TransactionTable
        parsedData={{
          success: true,
          filename: drafts.map((draft) => draft.sourceFilename).join("; "),
          parserId: `${drafts.length} staged group${drafts.length === 1 ? "" : "s"}`,
          transactions,
          count: transactions.length,
        }}
        transactions={transactions}
        categories={categories}
        accountIdentifier=""
        accountIdentifiers={accounts}
        selectedIndices={selectedIndices}
        isCheckingDuplicates={false}
        isImporting={busy}
        showAccountSelector={false}
        onUpdateTransaction={updateField}
        onAccountIdentifierChange={() => undefined}
        onTransactionAccountIdentifierChange={(index, value) =>
          updateField(index, "accountIdentifier", value)
        }
        onImport={() => void commitSelectedDrafts()}
        look="cards"
        primaryActionLabel={`Validate & commit (${selectedIndices.size})`}
        reviewActionLeft={
          reconcilePlans.length || reviewActionLeft ? (
            <>
              {reconcilePlans.length > 0 && (
                <Button
                  variant="secondary"
                  leftIcon={<GitCompare className="size-4" />}
                  aria-expanded={showReconcile}
                  title={`${reconcileLeftovers} logged but not on the statement`}
                  className={reconcileLeftovers ? "text-yellow-dark" : undefined}
                  onClick={() => setShowReconcile(true)}
                >
                  Reconcile ({reconcileCount})
                </Button>
              )}
              {reviewActionLeft}
            </>
          ) : undefined
        }
        onSelectAll={() => void setAllSelected(true)}
        onDeselectAll={() => void setAllSelected(false)}
        onToggleSelection={(index) =>
          updateRow(index, (latestRow) => ({ selected: !latestRow.selected }))
        }
        onAddCategoryClick={(index) => {
          const item = index === undefined ? undefined : flatRows[index];
          setNewCategoryFor({
            row: item
              ? { draftId: String(item.draft.id), rowId: String(item.row.id) }
              : null,
          });
        }}
        onLinkageChange={(index, linkage) =>
          updateField(index, "linkage", linkage)
        }
        onOpenReimbursementSelector={(index) => void openReimbursement(index)}
        onOpenReimbursedBySelector={openReimbursedBy}
        deferCellCommit
        lockLinkedReimbursements={false}
        allowReservedCategorySelection
        renderExpandedSlots={(index) => {
          const item = flatRows[index];
          if (!item) return null;
          const payload = item.row.currentPayload || {};
          const flag = flagFromRow(payload);
          const draftId = String(item.draft.id);
          const rowId = String(item.row.id);
          const owing = canOwe(item);
          const setImage = (imageId: string | null, imageSource: "manual" | "auto" | null, logoMerchantKey?: string) =>
            updateRow(index, (latest) => ({
              currentPayload: { ...latest.currentPayload, imageId, imageSource, logoMerchantKey: logoMerchantKey ?? null },
            }));
          const proposals = (item.row.proposals || []) as Array<Record<string, any>>;
          const categoryName = (id: unknown) =>
            categories.find((category) => category.id === id)?.name;
          const proposalText = (proposal: Record<string, any>) =>
            [
              proposal.proposedLabel ? `Label ${proposal.proposedLabel}` : null,
              proposal.proposedCategoryId ? `Category ${categoryName(proposal.proposedCategoryId) || "?"}` : null,
            ]
              .filter(Boolean)
              .join(" · ");
          const original = stagedRowOriginal(payload);
          const main = item.draft.mode === "main";
          const splitParts = main ? stagedSplitParts(payload) : null;
          return {
            attention: [
              ...proposals
                .filter((proposal) => proposal.status === "proposed")
                .map((proposal) => ({
                  key: `proposal:${proposal.id}`,
                  text: (
                    <>
                      Assistant suggests {proposalText(proposal) || "a change"}
                      {Number(proposal.confidence) > 0 ? ` (${Math.round(Number(proposal.confidence) * 100)}%)` : ""}
                      {proposal.reason ? <span className="text-dark-5 dark:text-dark-6"> — {proposal.reason}</span> : null}
                    </>
                  ),
                  action: (
                    <>
                      <Button
                        size="sm"
                        disabled={busy}
                        leftIcon={<Check className="size-3" />}
                        onClick={() => void decideAgentProposal(proposal.id, "accept").then(refresh)}
                      >
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        leftIcon={<X className="size-3" />}
                        onClick={() => void decideAgentProposal(proposal.id, "reject").then(refresh)}
                      >
                        Reject
                      </Button>
                    </>
                  ),
                })),
              ...stagedAttention(item.row.review?.reasons, proposals).map((reason) => ({ key: reason, text: reason })),
            ],
            details: [
              ...(main
                ? [
                    {
                      key: "image",
                      label: "Image",
                      value: (
                        <DraftImageCell
                          payload={payload}
                          categories={categories}
                          disabled={busy}
                          onUpload={async (base64) => {
                            const saved = await uploadAgentDraftRowImage(draftId, rowId, base64);
                            setImage(saved.imageId, "manual");
                          }}
                          onRemove={async () => setImage(null, "manual")}
                          setLogo={async (website) => {
                            const result = await setAgentDraftRowMerchantLogo(draftId, rowId, website);
                            // A hand-set image stays; otherwise the row shows (and commits) the merchant's logo.
                            if (payload.imageSource !== "manual")
                              setImage(result.imageId, result.imageId ? "auto" : null, result.merchantKey);
                            return result;
                          }}
                        />
                      ),
                    },
                    {
                      key: "balance",
                      label: "Balance",
                      value: (
                        <DraftBalanceInput
                          payload={payload}
                          disabled={busy}
                          onBalanceChange={(balance) => updateField(index, "balance", balance)}
                        />
                      ),
                    },
                  ]
                : []),
              ...(original ? [{ key: "foreign", label: "Charged", value: original, note: "The amounts are SGD." }] : []),
              ...(splitParts
                ? [
                    {
                      key: "split",
                      label: SPLIT.title,
                      value: SPLIT.stagedNote(splitParts.length),
                      note: splitParts
                        .map((part) => `${part.label || part.description} ${Number(part.amountIn) > 0 ? "+" : "−"}$${Number(part.amountIn || part.amountOut || 0).toFixed(2)}`)
                        .join(" · "),
                    },
                  ]
                : []),
            ],
            // Split before commit: the row stays one statement row; it becomes the parts on commit.
            actions: main ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                leftIcon={<Scissors className="size-4" />}
                onClick={() => setSplitting({ draftId, rowId })}
              >
                {splitParts ? "Edit split…" : SPLIT.action}
              </Button>
            ) : null,
            typeActions: owing ? (
              <Button
                size="sm"
                variant={editingOwed === item.row.id ? "primary" : "secondary"}
                disabled={busy}
                aria-expanded={editingOwed === item.row.id}
                onClick={() => setEditingOwed(editingOwed === item.row.id ? null : item.row.id)}
              >
                {flag ? owedSummary(flag, (value) => value.toFixed(2)) : ENTRY_TYPE.reimbursable}
              </Button>
            ) : null,
            typePanel:
              owing && editingOwed === item.row.id ? (
                <div className="max-w-xl rounded-lg border border-stroke bg-white p-3 dark:border-dark-3 dark:bg-dark-2">
                  <ReimbursableEditor
                    current={flag}
                    amountOut={Number(payload.amountOut)}
                    disabled={busy}
                    onCancel={() => setEditingOwed(null)}
                    onSave={async ({ amount, note, owedBy, shares }) => {
                      updateRow(index, (latest) => ({
                        currentPayload: {
                          ...latest.currentPayload,
                          reimbursable: true,
                          // Several people: their shares, with their sum and names as the row's amount and Owed by.
                          reimbursableAmount: shares ? Math.round(shares.reduce((sum, share) => sum + share.amount * 100, 0)) / 100 : amount ?? null,
                          reimbursableNote: note,
                          reimbursableOwedBy: shares ? owedByOfShares(shares) : owedBy ?? null,
                          reimbursableShares: shares ?? null,
                        },
                      }));
                      setEditingOwed(null);
                    }}
                    onClear={
                      flag
                        ? async () => {
                            updateRow(index, (latest) => ({
                              currentPayload: {
                                ...latest.currentPayload,
                                reimbursable: false,
                                reimbursableAmount: null,
                                reimbursableNote: null,
                                reimbursableOwedBy: null,
                                reimbursableShares: null,
                              },
                            }));
                            setEditingOwed(null);
                          }
                        : undefined
                    }
                  />
                </div>
              ) : null,
            // Suggestions already decided: how the row got what it has.
            classificationExtra: proposals
              .filter((proposal) => proposal.status !== "proposed")
              .map(
                (proposal) =>
                  `Assistant suggested ${proposalText(proposal) || "a change"}${Number(proposal.confidence) > 0 ? ` (${Math.round(Number(proposal.confidence) * 100)}%)` : ""}: ${proposal.status === "auto_applied" ? "applied" : String(proposal.status).replace(/_/g, " ")}${proposal.reason ? ` — ${proposal.reason}` : ""}`,
              ),
          };
        }}
      />
      <NewCategoryModal
        isOpen={!!newCategoryFor}
        onClose={() => setNewCategoryFor(null)}
        onCreated={(category) => categoryCreated(category, newCategoryFor?.row ?? null)}
        onError={setMessage}
      />
      {showReconcile && reconcilePlans.length > 0 && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="absolute inset-0 bg-black/50 dark:bg-black/70"
            onClick={() => setShowReconcile(false)}
          />
          <div
            role="dialog"
            aria-label="Reconcile with logged entries"
            className="relative flex h-full w-full max-w-2xl flex-col bg-white shadow-[var(--shadow-card-2)] dark:bg-dark-2"
          >
            <div className="flex items-center justify-between border-b border-stroke px-5 py-3 dark:border-dark-3">
              <h2 className="font-semibold text-dark dark:text-white">Reconcile</h2>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setShowReconcile(false)}
                className="rounded-md p-1.5 text-dark-5 hover:bg-gray-1 dark:text-dark-6 dark:hover:bg-dark-3"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <ReconcilePanel
                drafts={drafts}
                accounts={financialAccounts}
                busy={busy}
                onChange={(draftId, change) => void changeReconcile(draftId, change)}
              />
            </div>
          </div>
        </div>
      )}
      {splittingRow ? (
        <SplitTransactionModal
          isOpen
          transaction={{
            ...splittingRow.row.currentPayload,
            description: String(splittingRow.row.currentPayload?.description || ""),
          }}
          categories={categories}
          linkSubject={{ draftRowId: String(splittingRow.row.id) }}
          currentDraftId={String(splittingRow.draft.id)}
          initialParts={stagedSplitParts(splittingRow.row.currentPayload)}
          onClose={() => setSplitting(null)}
          onConfirm={(parts) =>
            // Its parts carry the links and what is owed, so the row itself has none.
            updateRowById(String(splittingRow.draft.id), String(splittingRow.row.id), (latest) => ({
              currentPayload: {
                ...latest.currentPayload,
                splitParts: parts,
                linkage: null,
                reimbursable: false,
                reimbursableAmount: null,
                reimbursableNote: null,
                reimbursableOwedBy: null,
                reimbursableShares: null,
              },
            }))
          }
          onRemoveSplit={
            stagedSplitParts(splittingRow.row.currentPayload)
              ? () =>
                  updateRowById(String(splittingRow.draft.id), String(splittingRow.row.id), (latest) => ({
                    currentPayload: { ...latest.currentPayload, splitParts: null },
                  }))
              : undefined
          }
        />
      ) : null}
      {linkPicker && (
        <ReimbursementLinkPicker
          isOpen
          subject={{ draftRowId: linkPicker.rowId }}
          mode={linkPicker.mode}
          subjectTitle={linkPicker.title}
          currentDraftId={linkPicker.draftId}
          contextDraftIds={drafts.map((draft) => String(draft.id))}
          categories={linkPicker.mode === "expenses" ? categories : undefined}
          onClose={() => setLinkPicker(null)}
          onSaved={async ({ warnings }) => {
            setLinkPicker(null);
            await refresh();
            if (warnings.length) setMessage(warnings.join("\n"));
          }}
        />
      )}
    </div>
  );
}
