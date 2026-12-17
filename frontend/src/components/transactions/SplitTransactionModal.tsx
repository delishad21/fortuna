"use client";

/**
 * Split an entry into parts that add up to what moved (shared/split.ts): add
 * and remove parts, each with its description, amount in or out, type and
 * category; a reimbursement part picks the expenses it repays, an expense
 * part can be owed back. The caller saves the parts (a saved transaction, or
 * a staged row's payload).
 */

import { useEffect, useMemo, useState } from "react";
import { Plus, Scissors, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { CategorySelect } from "@/components/ui/CategorySelect";
import { Checkbox } from "@/components/ui/Checkbox";
import { segmentedItem, segmentedTrack } from "@/components/ui/PageTabs";
import { ReimbursementLinkPicker } from "@/components/reimbursement/ReimbursementLinkPicker";
import type { LinkEnd } from "@/app/actions/reimbursements";
import { entryKindOptions, type EntryKind } from "@/lib/entryDetails";
import { cn } from "@/lib/utils";
import {
  SPLIT,
  emptyPart,
  initialSplitParts,
  leftToAssign,
  partsFromPayload,
  splitPayload,
  splitProblem,
  type SplitDirection,
  type SplitPartDraft,
  type SplitPartPayload,
} from "../../../shared/split";

interface Category {
  id: string;
  name: string;
  color: string;
  icon?: string | null;
}

/** One part as the data service takes it (kept under its old name for callers). */
export type SplitTransactionChildInput = SplitPartPayload;

export interface SplitOriginal {
  description: string;
  label?: string | null;
  amountIn?: number | string | null;
  amountOut?: number | string | null;
  categoryId?: string | null;
  category?: { id: string; name?: string } | null;
  linkage?: {
    type?: string | null;
    reimbursesAllocations?: Array<{ transactionId?: string; amount: number; targetDescription?: string; targetDate?: string }>;
  } | null;
}

interface SplitTransactionModalProps {
  isOpen: boolean;
  transaction: SplitOriginal;
  categories: Category[];
  /** Where Repays… searches from: the saved transaction or the staged row. Without it a part can't repay. */
  linkSubject?: LinkEnd;
  /** The staged import the row is in. */
  currentDraftId?: string;
  /** The parts it already has (a staged row split before). */
  initialParts?: SplitPartPayload[] | null;
  onClose: () => void;
  onConfirm: (parts: SplitPartPayload[]) => void | Promise<void>;
  /** A staged row's split can be taken off again. */
  onRemoveSplit?: () => void | Promise<void>;
}

const muted = "text-dark-5 dark:text-dark-6";
const money = (value: number) => `$${Math.abs(value).toFixed(2)}`;
const signed = (value: number) => (value > 0 ? `+${money(value)}` : value < 0 ? `−${money(value)}` : money(0));

export function SplitTransactionModal({
  isOpen,
  transaction,
  categories,
  linkSubject,
  currentDraftId,
  initialParts,
  onClose,
  onConfirm,
  onRemoveSplit,
}: SplitTransactionModalProps) {
  const [parts, setParts] = useState<SplitPartDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState<string | null>(null);

  const originalNet = useMemo(
    () => Number(transaction.amountIn || 0) - Number(transaction.amountOut || 0),
    [transaction.amountIn, transaction.amountOut],
  );

  useEffect(() => {
    if (!isOpen) return;
    setParts(initialParts?.length ? partsFromPayload(initialParts) : initialSplitParts(transaction));
    setSaving(false);
    setError("");
    setPicking(null);
    // Only when it opens: the parts are the user's while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  if (!isOpen) return null;

  const left = leftToAssign(transaction, parts);
  const problem = splitProblem(transaction, parts);
  const update = (key: string, patch: Partial<SplitPartDraft>) =>
    setParts((current) => current.map((part) => (part.key === key ? { ...part, ...patch } : part)));
  const remove = (key: string) => setParts((current) => current.filter((part) => part.key !== key));
  const add = () =>
    setParts((current) => {
      // The new part takes what is left, in its direction.
      const rest = leftToAssign(transaction, current);
      const direction: SplitDirection = rest > 0 ? "in" : rest < 0 ? "out" : originalNet >= 0 ? "in" : "out";
      return [...current, { ...emptyPart(transaction, direction), amount: rest ? Math.abs(rest).toFixed(2) : "" }];
    });
  const pickingPart = parts.find((part) => part.key === picking) ?? null;

  const save = async () => {
    if (problem) return setError(problem);
    setSaving(true);
    setError("");
    try {
      await onConfirm(splitPayload(parts));
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Couldn't split it");
    } finally {
      setSaving(false);
    }
  };

  const removeSplit = async () => {
    if (!onRemoveSplit) return;
    setSaving(true);
    setError("");
    try {
      await onRemoveSplit();
      onClose();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Couldn't remove the split");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 dark:bg-black/70">
      <div
        role="dialog"
        aria-label={SPLIT.title}
        className="flex max-h-[calc(100vh-2rem)] w-full max-w-3xl flex-col rounded-lg border border-stroke bg-white shadow-card-2 dark:border-dark-3 dark:bg-dark-2"
      >
        <div className="flex items-start justify-between gap-3 border-b border-stroke px-5 py-4 dark:border-dark-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Scissors className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-dark dark:text-white">{SPLIT.title}</h2>
              <p className={cn("truncate text-sm", muted)}>
                {transaction.label || transaction.description} · <span className="tabular-nums">{signed(originalNet)}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-8 items-center justify-center rounded-full text-dark-5 hover:bg-gray-2 hover:text-dark dark:text-dark-6 dark:hover:bg-dark-3 dark:hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
          <p className={cn("text-sm", muted)}>{SPLIT.intro}</p>
          {parts.map((part, index) => (
            <PartEditor
              key={part.key}
              index={index}
              part={part}
              categories={categories}
              canRemove={parts.length > 2}
              canRepay={!!linkSubject}
              onChange={(patch) => update(part.key, patch)}
              onRemove={() => remove(part.key)}
              onPickRepays={() => setPicking(part.key)}
            />
          ))}
          <Button variant="secondary" size="sm" leftIcon={<Plus className="size-4" />} onClick={add} disabled={saving}>
            {SPLIT.addPart}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stroke px-5 py-3 dark:border-dark-3">
          <div className="text-sm">
            <span className={muted}>{SPLIT.leftToAssign} </span>
            <span
              className={cn(
                "font-semibold tabular-nums",
                Math.abs(left) < 0.005 ? "text-dark dark:text-white" : "text-red dark:text-red-light",
              )}
            >
              {signed(left)}
            </span>
            {error ? <p className="mt-1 text-sm text-red dark:text-red-light">{error}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {onRemoveSplit ? (
              <Button variant="ghost" onClick={() => void removeSplit()} disabled={saving}>
                {SPLIT.removeSplit}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving || !!problem} title={problem ?? undefined}>
              {saving ? SPLIT.saving : SPLIT.save}
            </Button>
          </div>
        </div>
      </div>

      {pickingPart && linkSubject ? (
        <div className="relative z-[70]">
          <ReimbursementLinkPicker
            isOpen
            subject={linkSubject}
            mode="expenses"
            subjectTitle={pickingPart.description || SPLIT.part(parts.indexOf(pickingPart))}
            currentDraftId={currentDraftId}
            categories={categories}
            amount={Number(pickingPart.amount) || 0}
            initialSelection={pickingPart.repays.map((item) => ({
              transactionId: item.transactionId,
              amount: item.amount,
              date: item.date ?? "",
              description: item.description ?? "",
              label: item.label ?? null,
              outstanding: item.amount,
            }))}
            confirmLabel="Use these"
            onConfirm={(links) => {
              update(pickingPart.key, { repays: links.map((link) => ({ ...link })) });
              setPicking(null);
            }}
            onClose={() => setPicking(null)}
            onSaved={() => setPicking(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

function PartEditor({
  index,
  part,
  categories,
  canRemove,
  canRepay,
  onChange,
  onRemove,
  onPickRepays,
}: {
  index: number;
  part: SplitPartDraft;
  categories: Category[];
  canRemove: boolean;
  canRepay: boolean;
  onChange: (patch: Partial<SplitPartDraft>) => void;
  onRemove: () => void;
  onPickRepays: () => void;
}) {
  const income = part.direction === "in";
  const repaid = part.repays.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const setDirection = (direction: SplitDirection) =>
    onChange({
      direction,
      // A reimbursement is money in; money out is an expense again.
      ...(direction === "out" && part.kind === "reimbursement" ? { kind: "none" as EntryKind, repays: [] } : {}),
      ...(direction === "in" ? { reimbursable: false, owed: "" } : {}),
    });
  return (
    <section aria-label={SPLIT.part(index)} className="space-y-3 rounded-lg border border-stroke p-3 dark:border-dark-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-dark-5 dark:text-dark-6">{SPLIT.part(index)}</h3>
        {canRemove ? (
          <button
            type="button"
            aria-label={`${SPLIT.removePart} ${index + 1}`}
            onClick={onRemove}
            className="flex size-7 items-center justify-center rounded-full text-dark-5 hover:bg-gray-2 hover:text-red dark:text-dark-6 dark:hover:bg-dark-3"
          >
            <Trash2 className="size-3.5" />
          </button>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <TextInput
          size="sm"
          aria-label="Description"
          value={part.description}
          placeholder="Description"
          onChange={(event) => onChange({ description: event.target.value })}
        />
        <TextInput
          size="sm"
          aria-label="Label"
          value={part.label}
          placeholder="Label (optional)"
          onChange={(event) => onChange({ label: event.target.value })}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Direction" className={cn(segmentedTrack, "h-9")}>
          {(["out", "in"] as const).map((direction) => (
            <button
              key={direction}
              type="button"
              role="radio"
              aria-checked={part.direction === direction}
              onClick={() => part.direction !== direction && setDirection(direction)}
              className={segmentedItem(part.direction === direction)}
            >
              {direction === "out" ? "Out" : "In"}
            </button>
          ))}
        </div>
        <TextInput
          size="sm"
          aria-label="Amount"
          type="number"
          inputMode="decimal"
          step="0.01"
          min="0"
          value={part.amount}
          placeholder="0.00"
          className="w-28"
          onChange={(event) => onChange({ amount: event.target.value })}
        />
        <div role="radiogroup" aria-label="Type" className={cn(segmentedTrack, "h-9 w-full sm:w-auto")}>
          {entryKindOptions(income).map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={part.kind === option.value}
              onClick={() =>
                option.value !== part.kind &&
                onChange({
                  kind: option.value,
                  ...(option.value !== "reimbursement" ? { repays: [] } : {}),
                  ...(option.value !== "none" ? { reimbursable: false, owed: "" } : {}),
                })
              }
              className={cn(segmentedItem(part.kind === option.value), "flex-1 justify-center px-2 sm:flex-none sm:px-3")}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {part.kind === "none" ? (
          <div className="w-full max-w-xs">
            <CategorySelect
              value={part.categoryId}
              categories={categories}
              onChange={(categoryId) => onChange({ categoryId })}
              onAddClick={() => undefined}
              excludeReserved
              emptyLabel="Uncategorized"
              tinted
            />
          </div>
        ) : null}
        {part.kind === "reimbursement" ? (
          canRepay ? (
            <Button variant="secondary" size="sm" onClick={onPickRepays} disabled={!(Number(part.amount) > 0)}>
              {part.repays.length ? `${SPLIT.repaysCount(part.repays.length)} · ${money(repaid)}` : SPLIT.repays}
            </Button>
          ) : (
            <span className={cn("text-xs", muted)}>Link what it repays after it&apos;s saved.</span>
          )
        ) : null}
        {part.kind === "none" && part.direction === "out" ? (
          <label className="flex items-center gap-2 text-sm text-dark dark:text-white">
            <Checkbox checked={part.reimbursable} onChange={(checked) => onChange({ reimbursable: checked, ...(checked ? {} : { owed: "" }) })} aria-label={SPLIT.owedBack} />
            {SPLIT.owedBack}
          </label>
        ) : null}
        {part.reimbursable && part.kind === "none" && part.direction === "out" ? (
          <TextInput
            size="sm"
            aria-label="Amount owed"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            value={part.owed}
            placeholder={part.amount ? `All ${money(Number(part.amount))}` : "All of it"}
            className="w-32"
            onChange={(event) => onChange({ owed: event.target.value })}
          />
        ) : null}
      </div>
    </section>
  );
}
