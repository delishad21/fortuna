"use client";

/**
 * Split… on an open saved entry (To review, Transactions), and the "Split
 * from …" line with Undo split on its parts. They save straight away and call
 * onDone with what happened, so the screen reloads.
 */

import { useState } from "react";
import { Scissors, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { getCategories } from "@/app/actions/categories";
import { splitTransaction, unsplitTransaction } from "@/app/actions/transactions";
import { SplitTransactionModal, type SplitOriginal } from "./SplitTransactionModal";
import { SPLIT, splitOriginText, type SplitOrigin } from "../../../shared/split";

type Category = { id: string; name: string; color: string; icon?: string | null };

export function SplitButton({
  transaction,
  categories: provided,
  markReviewed = false,
  disabled = false,
  onDone,
  onError,
}: {
  transaction: SplitOriginal & { id: string };
  categories?: Category[];
  /** From To review: choosing each part's category and type reviews them. */
  markReviewed?: boolean;
  disabled?: boolean;
  onDone: (message: string) => void | Promise<void>;
  onError?: (error: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const [categories, setCategories] = useState<Category[]>(provided ?? []);
  const start = async () => {
    if (!provided?.length && !categories.length) {
      try {
        setCategories(await getCategories());
      } catch (error) {
        onError?.(error);
      }
    }
    setOpen(true);
  };
  return (
    <>
      <Button variant="secondary" size="sm" leftIcon={<Scissors className="size-4" />} disabled={disabled} onClick={() => void start()}>
        {SPLIT.action}
      </Button>
      {open ? (
        <SplitTransactionModal
          isOpen
          transaction={transaction}
          categories={provided?.length ? provided : categories}
          linkSubject={{ transactionId: transaction.id }}
          onClose={() => setOpen(false)}
          onConfirm={async (parts) => {
            const result = await splitTransaction(transaction.id, parts, { markReviewed });
            await onDone([SPLIT.done(parts.length), ...(result.warnings ?? [])].join("\n"));
          }}
        />
      ) : null}
    </>
  );
}

/** "Split from GRAB*TRIP (−$50.00), part 1 of 3 · Undo split". */
export function SplitOriginNote({
  partId,
  origin,
  disabled = false,
  onDone,
  onError,
}: {
  partId: string;
  origin: SplitOrigin;
  disabled?: boolean;
  onDone: (message: string) => void | Promise<void>;
  onError?: (error: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    if (!window.confirm(SPLIT.undoConfirm)) return;
    setBusy(true);
    try {
      const result = await unsplitTransaction(partId);
      await onDone([SPLIT.undone, ...(result.warnings ?? [])].join("\n"));
    } catch (error) {
      onError?.(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>{splitOriginText(origin)}</span>
      <Button variant="ghost" size="sm" leftIcon={<Undo2 className="size-4" />} disabled={disabled || busy} onClick={() => void undo()}>
        {SPLIT.undo}
      </Button>
    </span>
  );
}
