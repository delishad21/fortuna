"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, ChevronDown, Copy, HandCoins, Plus, X } from "lucide-react";
import {
  clearTransactionsReimbursable,
  createReimbursementPerson,
  deleteReimbursementPerson,
  getOutstandingReimbursements,
  getRepaymentProposals,
  setTransactionsReimbursable,
  updateReimbursementPerson,
} from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextInput } from "@/components/ui/TextInput";
import { Segmented, formatCurrency, formatDay } from "@/components/analytics/parts";
import { EntryTable, type EditableEntry } from "@/components/entries/EntryTable";
import { RepaymentProposalCard } from "./RepaymentProposalCard";
import { ReimbursableEditor } from "./ReimbursableEditor";
import {
  describeShare,
  type OutstandingReimbursements,
  type PersonBalance,
  type ReimbursableItem,
  type RepaymentProposalWithRepayment,
} from "@/lib/reimbursables";
import { cn } from "@/lib/utils";

type Category = { id: string; name: string; color: string; icon?: string | null };
type Tab = "owed" | "paid" | "all";

const SETTLED = 0.005;
const DAY_MS = 86_400_000;

const daysAgo = (date: string) => Math.max(0, Math.floor((Date.now() - new Date(`${date}T00:00:00`).getTime()) / DAY_MS));
const openItems = (balance: PersonBalance) => (balance.items ?? []).filter((item) => item.outstanding > SETTLED);
/** The date of the oldest item still owing, or null when nothing is. */
const oldestOpen = (balance: PersonBalance) => openItems(balance).map((item) => item.date).sort()[0] ?? null;

/** A message to send someone who owes: what, how much, and the total. */
export function reminderText(balance: PersonBalance) {
  const lines = openItems(balance).map(
    (item) => `- ${formatDay(item.date, "d MMM")}  ${item.label || item.description}: ${formatCurrency(item.outstanding)}`,
  );
  return `Hi ${balance.person.name}, a reminder of what you owe me (${formatCurrency(balance.outstanding)}):\n${lines.join("\n")}\nThanks!`;
}

const toEntry = (item: ReimbursableItem): EditableEntry => ({
  id: item.id,
  date: item.date,
  description: item.description,
  label: item.label,
  categoryId: item.category?.id ?? null,
  amountIn: null,
  amountOut: item.amountOut,
  accountIdentifier: item.accountIdentifier ?? null,
  originalCurrency: item.originalCurrency,
  originalAmount: item.originalAmount,
  sgdAmountStatus: item.sgdAmountStatus,
  details: { Owes: describeShare(item.share), Repaid: formatCurrency(item.repaid), Left: formatCurrency(item.outstanding) },
});

/**
 * Who owes you, in the order you would chase them. A repayment that waits for
 * your confirmation comes first; each person opens into the same editable
 * table as the import review, so a wrong amount, category or date is fixed in
 * the row.
 */
export function ReimbursementsClient({ initial, categories = [] }: { initial: OutstandingReimbursements; categories?: Category[] }) {
  const [summary, setSummary] = useState(initial);
  const [proposals, setProposals] = useState<RepaymentProposalWithRepayment[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState("");

  const fail = useCallback((err: unknown, fallback = "Something went wrong") => setError(err instanceof Error ? err.message : fallback), []);

  /** Balances and repayments again, without closing what is open. */
  const reload = useCallback(async () => {
    try {
      const [balances, repayments] = await Promise.all([
        getOutstandingReimbursements({ items: "all" }),
        getRepaymentProposals(),
      ]);
      setSummary(balances);
      setProposals(repayments.proposals);
    } catch (err) {
      fail(err, "Failed to load");
    }
  }, [fail]);

  useEffect(() => {
    getRepaymentProposals()
      .then((result) => setProposals(result.proposals))
      .catch(() => setProposals([]));
  }, []);

  const done = async (message?: string) => {
    if (message) setNotice(message);
    setError(null);
    await reload();
  };

  const addPerson = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const { person } = await createReimbursementPerson(name);
      setNewName("");
      setNotice(`${name} added. Mark an item reimbursable from any transaction, or find past ones.`);
      await reload();
      setOpenId(person.id);
    } catch (err) {
      fail(err, "Failed to add");
    }
  };

  // Owing people first, the one waiting longest on top; settled people last.
  const people = useMemo(
    () =>
      [...summary.people].sort((a, b) => {
        const owingA = a.outstanding > SETTLED;
        const owingB = b.outstanding > SETTLED;
        if (owingA !== owingB) return owingA ? -1 : 1;
        if (!owingA) return a.person.name.localeCompare(b.person.name);
        return (oldestOpen(a) ?? "9").localeCompare(oldestOpen(b) ?? "9");
      }),
    [summary],
  );
  const firstOwing = people.find((entry) => entry.outstanding > SETTLED)?.person.id ?? null;
  const expanded = openId === null ? firstOwing : openId || null;
  const waiting = proposals ?? [];

  return (
    <div className="flex flex-col gap-5">
      {error ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-red/10 px-4 py-3 text-sm text-red">
          <span>{error}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setError(null)}><X className="size-4" /></button>
        </div>
      ) : null}
      {notice ? (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-green/10 px-4 py-3 text-sm text-dark dark:text-white">
          <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-green" />{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}><X className="size-4" /></button>
        </div>
      ) : null}

      {people.length === 0 ? (
        <Card className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 px-6 py-12 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
            <HandCoins className="size-7" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-dark dark:text-white">Nobody owes you yet</h2>
            <p className="mt-1.5 text-sm text-dark-5 dark:text-dark-6">
              Add the people you pay for. Then mark an item reimbursable from any transaction, or let Fortuna find the past ones.
            </p>
          </div>
          <AddPerson value={newName} onChange={setNewName} onAdd={() => void addPerson()} className="w-full max-w-sm" />
          <Link href="/reimbursements/backfill" className="text-sm font-medium text-primary hover:underline">
            Find past items
          </Link>
        </Card>
      ) : (
        <>
          <Card className="flex flex-wrap items-end justify-between gap-4 p-5">
            <div>
              <p className="text-sm text-dark-5 dark:text-dark-6">People owe you</p>
              <p className={cn("mt-1 text-4xl font-bold tabular-nums", summary.outstanding > SETTLED ? "text-dark dark:text-white" : "text-green")}>
                {formatCurrency(summary.outstanding)}
              </p>
              <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
                {summary.outstanding > SETTLED ? `across ${people.filter((entry) => entry.outstanding > SETTLED).length} of ${people.length} people` : "You're all paid up"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/reimbursements/backfill" className="inline-flex items-center rounded-lg border border-stroke px-3 py-2 text-sm font-medium text-dark hover:border-primary dark:border-dark-3 dark:text-white">
                Find past items
              </Link>
              <details className="relative">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-stroke px-3 py-2 text-sm font-medium text-dark hover:border-primary dark:border-dark-3 dark:text-white">
                  <Plus className="size-4" /> Add a person
                </summary>
                <div className="absolute right-0 z-20 mt-2 w-72 rounded-lg border border-stroke bg-white p-3 shadow-dropdown dark:border-dark-3 dark:bg-gray-dark">
                  <AddPerson value={newName} onChange={setNewName} onAdd={() => void addPerson()} />
                </div>
              </details>
            </div>
          </Card>

          {waiting.length > 0 ? (
            <section aria-label="Confirm repayments" className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-base font-semibold text-dark dark:text-white">
                Confirm repayments
                <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-white">{waiting.length}</span>
              </h2>
              <p className="-mt-1 text-sm text-dark-5 dark:text-dark-6">Money came in that looks like a repayment. Confirm it to mark those items paid back.</p>
              {waiting.map((proposal) => (
                <RepaymentProposalCard
                  key={proposal.transactionId}
                  proposal={proposal}
                  repayment={proposal.repayment}
                  markReviewed={proposal.repayment.reviewStatus === "to_review"}
                  onConfirmed={(message) => done(message)}
                  onError={(err) => fail(err, "Failed to confirm")}
                />
              ))}
            </section>
          ) : null}

          <section aria-label="Who owes you" className="flex flex-col gap-3">
            <h2 className="text-base font-semibold text-dark dark:text-white">Who owes you</h2>
            {people.map((balance) => (
              <PersonCard
                key={balance.person.id}
                balance={balance}
                categories={categories}
                open={expanded === balance.person.id}
                onToggle={() => setOpenId(expanded === balance.person.id ? "" : balance.person.id)}
                onChanged={done}
                onSaved={() => void reload()}
                onNotice={setNotice}
                onError={fail}
              />
            ))}
          </section>
        </>
      )}
    </div>
  );
}

function PersonCard({
  balance,
  categories,
  open,
  onToggle,
  onChanged,
  onSaved,
  onNotice,
  onError,
}: {
  balance: PersonBalance;
  categories: Category[];
  open: boolean;
  onToggle: () => void;
  onChanged: (message?: string) => Promise<void>;
  onSaved: () => void;
  onNotice: (message: string) => void;
  onError: (err: unknown, fallback?: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("owed");
  const owing = balance.outstanding > SETTLED;
  const items = balance.items ?? [];
  const oldest = oldestOpen(balance);
  const counts = {
    owed: items.filter((item) => item.outstanding > SETTLED).length,
    paid: items.filter((item) => item.outstanding <= SETTLED).length,
    all: items.length,
  };
  const shown = useMemo(
    () =>
      items
        .filter((item) => (tab === "owed" ? item.outstanding > SETTLED : tab === "paid" ? item.outstanding <= SETTLED : true))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [items, tab],
  );
  const entries = useMemo(() => shown.map(toEntry), [shown]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const copyReminder = async () => {
    try {
      await navigator.clipboard.writeText(reminderText(balance));
      onNotice(`Reminder for ${balance.person.name} copied. Paste it into a message.`);
    } catch (err) {
      onError(err, "Couldn't copy the reminder");
    }
  };

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${open ? "Hide" : "Show"} ${balance.person.name}'s items`}
          className="flex min-w-[15rem] flex-1 items-center gap-3 text-left"
        >
          <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold", owing ? "bg-primary/10 text-primary" : "bg-green/10 text-green")}>
            {owing ? balance.person.name.slice(0, 1).toUpperCase() : <Check className="size-4" />}
          </span>
          <span className="min-w-0 flex-1 basis-24">
            <span className="block truncate text-base font-semibold text-dark dark:text-white">{balance.person.name}</span>
            <span className="block text-xs text-dark-5 dark:text-dark-6">
              {owing
                ? `${balance.openItems} item${balance.openItems === 1 ? "" : "s"}${oldest ? ` · oldest ${daysAgo(oldest) === 0 ? "today" : `${daysAgo(oldest)} days ago`}` : ""}`
                : `Paid up · ${balance.itemCount} item${balance.itemCount === 1 ? "" : "s"} paid back`}
            </span>
          </span>
          <span className={cn("shrink-0 text-lg font-bold tabular-nums", owing ? "text-dark dark:text-white" : "text-green")}>
            {owing ? formatCurrency(balance.outstanding) : "S$0.00"}
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-dark-5 transition", open && "rotate-180")} />
        </button>
        {owing ? (
          <Button size="sm" leftIcon={<Copy className="size-4" />} onClick={() => void copyReminder()}>
            Copy reminder
          </Button>
        ) : null}
      </div>
      {open ? (
        <div className="flex flex-col gap-3 border-t border-stroke px-4 py-4 dark:border-stroke-dark sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              options={[
                { value: "owed", label: `Still owed (${counts.owed})` },
                { value: "paid", label: `Paid back (${counts.paid})` },
                { value: "all", label: `All (${counts.all})` },
              ]}
              value={tab}
              onChange={setTab}
            />
            <p className="text-xs text-dark-5 dark:text-dark-6">
              Spent for {balance.person.name} {formatCurrency(balance.owed)} · paid back {formatCurrency(balance.repaid)}
            </p>
          </div>
          <EntryTable
            entries={entries}
            categories={categories}
            onSaved={onSaved}
            onError={(err) => onError(err, "Failed to save the change")}
            nothing={
              <p className="rounded-lg bg-gray-1 px-4 py-6 text-center text-sm text-dark-5 dark:bg-dark-2 dark:text-dark-6">
                {tab === "owed" ? `${balance.person.name} doesn't owe you anything right now.` : tab === "paid" ? "Nothing paid back yet." : `Nothing marked for ${balance.person.name} yet.`}
              </p>
            }
            renderBadges={(entry) => {
              const item = byId.get(entry.id);
              if (!item) return null;
              const settled = item.outstanding <= SETTLED;
              return (
                <span className="inline-flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="rounded border border-primary/30 bg-primary/5 px-1.5 py-px text-[11px] text-primary">
                    {balance.person.name} owes {formatCurrency(item.owed)}
                    {item.share.kind === "full" ? "" : ` (${describeShare(item.share)})`}
                  </span>
                  {settled ? (
                    <span className="rounded bg-green/10 px-1.5 py-px text-[11px] font-medium text-green">Paid back</span>
                  ) : item.repaid > SETTLED ? (
                    <span className="rounded bg-amber-500/10 px-1.5 py-px text-[11px] text-amber-700 dark:text-amber-300">
                      {formatCurrency(item.repaid)} paid · {formatCurrency(item.outstanding)} left
                    </span>
                  ) : (
                    <span className="rounded bg-gray-2 px-1.5 py-px text-[11px] text-dark-5 dark:bg-dark-3 dark:text-dark-6">Not paid yet</span>
                  )}
                  {item.note ? <span className="text-dark-5 dark:text-dark-6">{item.note}</span> : null}
                </span>
              );
            }}
            renderDetails={(entry) => {
              const item = byId.get(entry.id);
              return item ? (
                <ItemDetails
                  item={item}
                  onSaved={async (message) => onChanged(message)}
                  onError={(err) => onError(err, "Failed to save")}
                />
              ) : null;
            }}
          />
          <details className="group rounded-lg border border-stroke dark:border-dark-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium text-dark dark:text-white">
              <span>Names {balance.person.name} pays with</span>
              <ChevronDown className="size-4 text-dark-5 transition group-open:rotate-180" />
            </summary>
            <div className="border-t border-stroke p-4 dark:border-dark-3">
              <PersonSettings
                key={balance.person.id}
                balance={balance}
                onSaved={async (message) => onChanged(message)}
                onRemoved={async (message) => onChanged(message)}
                onError={(err) => onError(err, "Failed to save")}
              />
            </div>
          </details>
        </div>
      ) : null}
    </Card>
  );
}

/** What an item's row opens into: who owes it and how much, a note, the repayments, and Unmark. */
function ItemDetails({
  item,
  onSaved,
  onError,
}: {
  item: ReimbursableItem;
  onSaved: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      {item.repayments.length ? (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">Paid back so far</p>
          <ul className="flex flex-col gap-1 text-sm">
            {item.repayments.map((repayment) => (
              <li key={repayment.transactionId} className="flex justify-between gap-3">
                <span className="min-w-0 truncate text-dark dark:text-white">
                  {repayment.label || repayment.description}
                  <span className="text-xs text-dark-5 dark:text-dark-6"> · {formatDay(repayment.date, "d MMM yyyy")}</span>
                </span>
                <span className="shrink-0 font-medium tabular-nums text-green">{formatCurrency(repayment.amount)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {editing ? (
        <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
          <ReimbursableEditor
            current={{ personId: item.personId ?? "", person: null, owed: item.owed, share: item.share, note: item.note }}
            amountOut={item.amountOut}
            onCancel={() => setEditing(false)}
            onSave={async (input) => {
              try {
                await setTransactionsReimbursable({ ids: [item.id], ...input });
                setEditing(false);
                await onSaved("Saved who owes this item.");
              } catch (err) {
                onError(err);
              }
            }}
          />
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            Change who owes it, the share or the note
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              try {
                await clearTransactionsReimbursable([item.id]);
                await onSaved(`${item.label || item.description} is no longer reimbursable.`);
              } catch (err) {
                onError(err);
              }
            }}
          >
            Not reimbursable (unmark)
          </Button>
        </div>
      )}
    </div>
  );
}

function AddPerson({ value, onChange, onAdd, className }: { value: string; onChange: (value: string) => void; onAdd: () => void; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="min-w-0 flex-1">
        <TextInput
          value={value}
          placeholder="Name, e.g. Madeline"
          aria-label="Name of the person to add"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onAdd();
          }}
        />
      </div>
      <Button variant="secondary" disabled={!value.trim()} onClick={onAdd}>
        Add
      </Button>
    </div>
  );
}

function PersonSettings({
  balance,
  onSaved,
  onRemoved,
  onError,
}: {
  balance: PersonBalance;
  onSaved: (message: string) => Promise<void>;
  onRemoved: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const { person } = balance;
  const [name, setName] = useState(person.name);
  const [aliases, setAliases] = useState(person.aliases.join(", "));
  const [saving, setSaving] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setSaving(true);
    try {
      await work();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="flex flex-col gap-3">
        <p className="text-xs text-dark-5 dark:text-dark-6">
          Money in naming {person.name} or one of these names (as whole words, e.g. the full name on a PayNow transfer) is offered as their repayment.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} aria-label="Name" />
          <TextInput
            value={aliases}
            placeholder="Other names, separated by commas"
            onChange={(event) => setAliases(event.target.value)}
            aria-label="Other names"
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {balance.itemCount === 0 ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => void run(async () => {
                await deleteReimbursementPerson(person.id);
                await onRemoved(`${person.name} removed.`);
              })}
            >
              Remove
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => void run(async () => {
                await updateReimbursementPerson(person.id, { archived: !person.archived });
                await onRemoved(person.archived ? `${person.name} restored.` : `${person.name} archived; their items stay marked.`);
              })}
            >
              {person.archived ? "Restore" : "Archive"}
            </Button>
          )}
          <Button
            size="sm"
            disabled={saving || !name.trim()}
            onClick={() => void run(async () => {
              await updateReimbursementPerson(person.id, {
                name: name.trim(),
                aliases: aliases.split(",").map((alias) => alias.trim()).filter(Boolean),
              });
              await onSaved("Names saved.");
            })}
          >
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
