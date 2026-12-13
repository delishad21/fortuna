"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  HandCoins,
  Pencil,
  Split,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import type { Wallet } from "@/app/actions/trips";
import type { TripBalances, TripPersonBalance } from "@/app/actions/tripSharing";
import {
  changeTripCosts,
  createTripParticipant,
  deleteTripParticipant,
  getTripBalances,
  renameTripParticipant,
} from "@/lib/tripSharingMutations";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Modal } from "@/components/ui/Modal";
import { TextInput } from "@/components/ui/TextInput";
import { TripSettleModal } from "@/components/trips/TripSettleModal";
import { TripPersonSettleModal } from "@/components/trips/TripPersonSettleModal";
import { TripSplitModal } from "@/components/trips/TripSplitModal";

interface TripPeoplePanelProps {
  tripId: string;
  baseCurrency: string;
  initialBalances: TripBalances | null;
  /** Wallets a repayment can go into or come from. */
  wallets?: Array<Pick<Wallet, "id" | "name" | "currency">>;
  /** Viewers of a shared trip can't change anything. */
  readOnly?: boolean;
  className?: string;
}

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

const openOf = (person: TripPersonBalance, entryId?: string) =>
  person.items.filter((item) => item.base > 0.005 && (!entryId || item.entryId === entryId));

const resolveTitle = (person: TripPersonBalance, entryId?: string) => {
  const items = openOf(person, entryId);
  return entryId && items[0]
    ? `Mark ${items[0].description} resolved?`
    : `Mark everything with ${person.name} resolved?`;
};

/** Says what resolving does: forgiving what they owe costs me; a forgiven debt doesn't. */
const resolveMessage = (person: TripPersonBalance, baseCurrency: string, entryId?: string) => {
  const items = openOf(person, entryId);
  const theirs = items.filter((item) => item.incoming).reduce((sum, item) => sum + item.base, 0);
  const mine = items.filter((item) => !item.incoming).reduce((sum, item) => sum + item.base, 0);
  const net = theirs - mine;
  const what =
    Math.abs(net) <= 0.005
      ? "What you owe each other cancels out."
      : net > 0
        ? `You let ${person.name} off ${formatAmount(net, baseCurrency)}; it stays part of your trip cost.`
        : `${person.name} lets you off ${formatAmount(-net, baseCurrency)}; it no longer counts as your cost.`;
  return `${what} No money moves.`;
};

const iconButtonClass =
  "rounded-md border border-stroke p-1 text-dark-5 transition-colors hover:bg-gray-2 hover:text-dark dark:border-dark-3 dark:text-dark-6 dark:hover:bg-dark-3 dark:hover:text-white";

/** People on the trip: what you owe each of them, and settling up. */
export function TripPeoplePanel({
  tripId,
  baseCurrency,
  initialBalances,
  wallets = [],
  readOnly = false,
  className = "",
}: TripPeoplePanelProps) {
  const [balances, setBalances] = useState<TripBalances>(
    initialBalances || { baseCurrency, people: [], expenses: [], repayments: [] },
  );
  const people = balances.people;
  const [newName, setNewName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [removing, setRemoving] = useState<TripPersonBalance | null>(null);
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ participantId: string; entryId?: string } | null>(null);
  const [resolving, setResolving] = useState<{ person: TripPersonBalance; entryId?: string } | null>(
    null,
  );
  const [splitting, setSplitting] = useState<{ entryId?: string } | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");

  const reload = async () => {
    setBalances(await getTripBalances(tripId));
  };

  const run = async (action: () => Promise<unknown>) => {
    setIsBusy(true);
    setError("");
    try {
      await action();
      await reload();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const handleAdd = async () => {
    const name = newName.trim();
    if (!name) return;
    if (await run(() => createTripParticipant(tripId, name))) setNewName("");
  };

  const handleRename = async (participantId: string) => {
    const name = renameValue.trim();
    if (!name) return;
    if (await run(() => renameTripParticipant(tripId, participantId, name))) {
      setRenamingId(null);
    }
  };

  const handleRemove = async (person: TripPersonBalance) => {
    await run(() => deleteTripParticipant(tripId, person.participantId));
  };

  return (
    <Card
      className={`flex flex-col rounded-xl border border-stroke dark:border-dark-3 ${className}`}
    >
      <CardHeader className="mb-3 flex items-center justify-between gap-3 pb-0">
        <CardTitle className="inline-flex items-center gap-2 text-sm font-semibold text-dark dark:text-white">
          <Users className="h-4 w-4 shrink-0 text-primary" />
          People
        </CardTitle>
        {!readOnly && people.length > 0 && (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Split className="h-3.5 w-3.5" />}
            onClick={() => setSplitting({})}
            className="h-7"
          >
            Split spending...
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2.5">
        {people.length === 0 && (
          <div className="rounded-lg border border-dashed border-stroke px-3 py-4 text-sm text-dark-5 dark:border-dark-3 dark:text-dark-6">
            Add the people you share costs with on this trip, so you can track
            what they owe you and what you owe them.
          </div>
        )}

        {people.map((person) => {
          const open = person.currencies.filter((row) => row.open > 0.005);
          const openItems = person.items.filter((item) => item.base > 0.005);
          const hadItems = person.items.length > 0;
          const isExpanded = expandedId === person.participantId;
          const isRenaming = renamingId === person.participantId;
          return (
            <div
              key={person.participantId}
              className="rounded-lg border border-stroke/90 bg-gray-1/40 px-3 py-2.5 dark:border-dark-3 dark:bg-dark-2/60"
            >
              <div className="flex items-center justify-between gap-2">
                {isRenaming ? (
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <TextInput
                      size="sm"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void handleRename(person.participantId);
                        if (event.key === "Escape") setRenamingId(null);
                      }}
                      autoFocus
                      className="flex-1"
                    />
                    <button
                      type="button"
                      className={iconButtonClass}
                      onClick={() => void handleRename(person.participantId)}
                      disabled={isBusy}
                      aria-label="Save name"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className={iconButtonClass}
                      onClick={() => setRenamingId(null)}
                      aria-label="Cancel rename"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <span className="truncate text-sm font-semibold text-dark dark:text-white">
                    {person.name}
                  </span>
                )}
                {!readOnly && !isRenaming && (
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<HandCoins className="h-3.5 w-3.5" />}
                      onClick={() => setPaying({ participantId: person.participantId })}
                      className="h-7"
                      disabled={openItems.length === 0}
                    >
                      Settle...
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setResolving({ person })}
                      className="h-7"
                      disabled={openItems.length === 0}
                    >
                      Mark resolved
                    </Button>
                    <button
                      type="button"
                      className={iconButtonClass}
                      onClick={() => {
                        setRenamingId(person.participantId);
                        setRenameValue(person.name);
                      }}
                      aria-label={`Rename ${person.name}`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="rounded-md border border-stroke p-1 text-red transition-colors hover:bg-red/10 dark:border-dark-3"
                      onClick={() => setRemoving(person)}
                      aria-label={`Remove ${person.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              <div className="mt-1 space-y-0.5 text-xs">
                {person.netBase > 0.005 && (
                  <div className="font-medium text-green">
                    Owes you {formatAmount(person.netBase, baseCurrency)}
                  </div>
                )}
                {person.netBase < -0.005 && (
                  <div className="font-medium text-red dark:text-red-light">
                    You owe {person.name} {formatAmount(-person.netBase, baseCurrency)}
                  </div>
                )}
                {Math.abs(person.netBase) <= 0.005 && (
                  <div className="text-dark-5 dark:text-dark-6">
                    {openItems.length > 0
                      ? "Evens out: settle to offset"
                      : hadItems
                        ? "Settled up"
                        : "Nothing owed"}
                  </div>
                )}
                {open
                  .filter((row) => row.currency.toUpperCase() !== baseCurrency.toUpperCase())
                  .map((row) => (
                    <div key={row.currency} className="text-dark-5 dark:text-dark-6">
                      You owe {formatAmount(row.open, row.currency)} in {row.currency}
                    </div>
                  ))}
                {person.paidBase > 0 && (
                  <div className="flex items-center gap-2 text-dark-5 dark:text-dark-6">
                    Paid back {formatAmount(person.paidBase, baseCurrency)}
                    {!readOnly && (
                      <button
                        type="button"
                        className="underline hover:text-dark dark:hover:text-white"
                        onClick={() => setSettlingId(person.participantId)}
                      >
                        Change what it covers
                      </button>
                    )}
                  </div>
                )}
              </div>
              {openItems.length > 0 && (
                <div className="mt-1.5">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs text-dark-5 hover:text-dark dark:text-dark-6 dark:hover:text-white"
                    onClick={() => setExpandedId(isExpanded ? null : person.participantId)}
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    {openItems.length} open {openItems.length === 1 ? "item" : "items"}
                  </button>
                  {isExpanded && (
                    <div className="mt-1 divide-y divide-stroke/70 dark:divide-dark-3">
                      {openItems.map((item) => (
                        <div
                          key={`${item.entryId}:${item.incoming}`}
                          className="flex items-center justify-between gap-2 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-dark dark:text-white">
                              {item.description}
                            </div>
                            <div className="text-dark-5 dark:text-dark-6">
                              {item.incoming ? "Their part" : "You owe"}{" "}
                              {formatAmount(item.local, item.currency)}
                              {item.currency.toUpperCase() !== baseCurrency.toUpperCase() &&
                                ` · ${formatAmount(item.base, baseCurrency)}`}
                            </div>
                          </div>
                          {!readOnly && (
                            <div className="flex shrink-0 items-center gap-1">
                              {item.incoming &&
                                balances.expenses.some((row) => row.id === item.entryId) && (
                                  <button
                                    type="button"
                                    className={iconButtonClass}
                                    onClick={() => setSplitting({ entryId: item.entryId })}
                                    aria-label={`Change the split of ${item.description}`}
                                  >
                                    <Split className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              <button
                                type="button"
                                className={iconButtonClass}
                                onClick={() =>
                                  setPaying({
                                    participantId: person.participantId,
                                    entryId: item.entryId,
                                  })
                                }
                                aria-label={`Settle ${item.description}`}
                              >
                                <HandCoins className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className={iconButtonClass}
                                onClick={() => setResolving({ person, entryId: item.entryId })}
                                aria-label={`Mark ${item.description} resolved`}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {!readOnly && (
          <div className="flex items-center gap-2 pt-1">
            <TextInput
              size="sm"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleAdd();
              }}
              placeholder="Name"
              className="flex-1"
            />
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<UserPlus className="h-3.5 w-3.5" />}
              onClick={() => void handleAdd()}
              disabled={isBusy || !newName.trim()}
            >
              Add person
            </Button>
          </div>
        )}

        {error && <p className="text-xs text-red">{error}</p>}
      </CardContent>

      <Modal
        isOpen={!!removing}
        onClose={() => setRemoving(null)}
        type="warning"
        title={`Remove ${removing?.name ?? "this person"}?`}
        message="People with IOUs, split spending or settlements can't be removed. Delete or change those first."
        confirmText="Remove"
        cancelText="Cancel"
        onConfirm={() => {
          if (removing) void handleRemove(removing);
        }}
      />

      <Modal
        isOpen={!!resolving}
        onClose={() => setResolving(null)}
        type="warning"
        title={resolving ? resolveTitle(resolving.person, resolving.entryId) : "Mark resolved"}
        message={resolving ? resolveMessage(resolving.person, baseCurrency, resolving.entryId) : ""}
        confirmText="Mark resolved"
        cancelText="Cancel"
        onConfirm={() => {
          if (!resolving) return;
          const { person, entryId } = resolving;
          void run(() =>
            changeTripCosts(tripId, { action: "resolve", participantId: person.participantId, entryId }),
          );
        }}
      />

      <TripPersonSettleModal
        isOpen={!!paying}
        onClose={() => setPaying(null)}
        tripId={tripId}
        baseCurrency={baseCurrency}
        person={people.find((person) => person.participantId === paying?.participantId) || null}
        entryId={paying?.entryId}
        wallets={wallets}
        repayments={balances.repayments}
        onSaved={setBalances}
      />

      <TripSplitModal
        isOpen={!!splitting}
        onClose={() => setSplitting(null)}
        tripId={tripId}
        balances={balances}
        entryId={splitting?.entryId}
        onSaved={setBalances}
      />

      <TripSettleModal
        isOpen={!!settlingId}
        onClose={() => setSettlingId(null)}
        tripId={tripId}
        baseCurrency={baseCurrency}
        participantId={settlingId}
        onSaved={setBalances}
      />
    </Card>
  );
}
