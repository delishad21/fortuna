"use client";

import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import type { TripBalances } from "@/app/actions/tripSharing";
import { changeTripCosts } from "@/lib/tripSharingMutations";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { NumberInput } from "@/components/ui/NumberInput";
import { Select } from "@/components/ui/Select";

type SplitMode = "equal" | "exact" | "shares";

interface TripSplitModalProps {
  isOpen: boolean;
  onClose: () => void;
  tripId: string;
  balances: TripBalances;
  /** Start with this entry chosen. */
  entryId?: string | null;
  onSaved: (balances: TripBalances) => void;
}

const ME = "me";

const formatAmount = (value: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-SG", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
};

const modes: Array<{ value: SplitMode; label: string }> = [
  { value: "equal", label: "Equally" },
  { value: "exact", label: "Exact amounts" },
  { value: "shares", label: "Shares" },
];

/** Marks spending I paid as shared: who owes me which part of it, my own part included. */
export function TripSplitModal({
  isOpen,
  onClose,
  tripId,
  balances,
  entryId,
  onSaved,
}: TripSplitModalProps) {
  const [selectedId, setSelectedId] = useState("");
  const [mode, setMode] = useState<SplitMode>("equal");
  const [rows, setRows] = useState<Record<string, { on: boolean; value: string }>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const expense = balances.expenses.find((row) => row.id === selectedId);
  const people = useMemo(
    () => [
      { id: ME, name: "Me" },
      ...balances.people.map((person) => ({ id: person.participantId, name: person.name })),
    ],
    [balances.people],
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedId(entryId || balances.expenses[0]?.id || "");
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, entryId]);

  // Start from the entry's current split, shown as exact amounts.
  useEffect(() => {
    if (!isOpen) return;
    const id = selectedId;
    const target = balances.expenses.find((row) => row.id === id);
    const parts = balances.people.flatMap((person) =>
      person.items
        .filter((item) => item.entryId === id && item.incoming)
        .map((item) => ({ id: person.participantId, value: item.original })),
    );
    if (!target || parts.length === 0) {
      setMode("equal");
      setRows({ [ME]: { on: true, value: "1" } });
      return;
    }
    const mine = Number((target.local - parts.reduce((sum, part) => sum + part.value, 0)).toFixed(4));
    setMode("exact");
    setRows(
      Object.fromEntries([
        [ME, { on: mine > 0, value: mine > 0 ? String(mine) : "" }],
        ...parts.map((part) => [part.id, { on: true, value: String(part.value) }]),
      ]),
    );
    // Only re-seed when the modal opens or the entry changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, selectedId]);

  if (!isOpen) return null;

  const chosen = people.filter((person) => rows[person.id]?.on);
  const total = chosen.reduce((sum, person) => sum + (Number(rows[person.id]?.value) || 0), 0);

  const handleSave = async (clear = false) => {
    if (!expense) return;
    const parts = clear
      ? [{ participantId: null, value: 1 }]
      : chosen.map((person) => ({
          participantId: person.id === ME ? null : person.id,
          value: mode === "equal" ? 1 : Number(rows[person.id]?.value),
        }));
    if (!clear && parts.some((part) => !(part.value > 0))) {
      setError("Enter an amount for everyone ticked.");
      return;
    }
    setIsSaving(true);
    setError("");
    try {
      onSaved(
        await changeTripCosts(tripId, {
          action: "split",
          entryId: expense.id,
          mode: clear ? "equal" : mode,
          parts,
        }),
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the split.");
    } finally {
      setIsSaving(false);
    }
  };

  const isSplit = balances.people.some((person) =>
    person.items.some((item) => item.entryId === selectedId && item.incoming),
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 dark:bg-black/70 p-4 flex items-center justify-center"
      onClick={onClose}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-dark-2 rounded-lg border border-stroke dark:border-dark-3 shadow-card-2 max-h-[85vh] overflow-hidden flex flex-col"
      >
        <div className="px-6 py-4 border-b border-stroke dark:border-dark-3">
          <h3 className="text-lg font-semibold text-dark dark:text-white">Split spending</h3>
          <p className="text-sm text-dark-5 dark:text-dark-6">
            Who shares this, your own part included. Their parts become what they owe you.
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-4">
          {balances.expenses.length === 0 ? (
            <div className="rounded-lg border border-dashed border-stroke dark:border-dark-3 px-3 py-4 text-sm text-dark-5 dark:text-dark-6">
              No spending that can be split. Spending that is already settled, reimbursed or
              shared with a trip member can&apos;t be split here.
            </div>
          ) : (
            <>
              <Select
                label="Spending"
                value={selectedId}
                onChange={setSelectedId}
                options={balances.expenses.map((row) => ({
                  value: row.id,
                  label: `${format(new Date(row.date), "dd MMM")} · ${row.description} · ${formatAmount(row.local, row.currency)}`,
                }))}
                className="w-full"
                buttonClassName="w-full"
              />
              <Select
                label="Split"
                value={mode}
                onChange={(value) => setMode(value as SplitMode)}
                options={modes}
                className="w-full"
                buttonClassName="w-full"
              />
              <div className="space-y-2">
                {people.map((person) => {
                  const row = rows[person.id];
                  return (
                    <div
                      key={person.id}
                      className="flex items-center gap-3 rounded-lg border border-stroke dark:border-dark-3 px-3 py-2"
                    >
                      <Checkbox
                        checked={!!row?.on}
                        onChange={(on) =>
                          setRows((prev) => ({
                            ...prev,
                            [person.id]: {
                              on,
                              value: prev[person.id]?.value || (mode === "shares" ? "1" : ""),
                            },
                          }))
                        }
                        aria-label={`Include ${person.name}`}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm text-dark dark:text-white">
                        {person.name}
                      </span>
                      {mode !== "equal" && (
                        <div className="w-36 shrink-0">
                          <NumberInput
                            size="sm"
                            value={row?.value ?? ""}
                            disabled={!row?.on}
                            onChange={(event) =>
                              setRows((prev) => ({
                                ...prev,
                                [person.id]: { on: true, value: event.target.value },
                              }))
                            }
                            rightIcon={
                              <span className="text-[10px]">
                                {mode === "shares" ? "shares" : expense?.currency}
                              </span>
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {expense && mode === "exact" && (
                <p className="text-xs text-dark-5 dark:text-dark-6">
                  {formatAmount(total, expense.currency)} of{" "}
                  {formatAmount(expense.local, expense.currency)}
                </p>
              )}
            </>
          )}
          {error && <p className="text-sm text-red">{error}</p>}
        </div>

        <div className="px-6 py-4 border-t border-stroke dark:border-dark-3 flex items-center justify-between gap-3">
          <div>
            {isSplit && (
              <Button variant="secondary" onClick={() => void handleSave(true)} disabled={isSaving}>
                Remove split
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void handleSave()}
              disabled={isSaving || !expense || chosen.length === 0}
            >
              {isSaving ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
