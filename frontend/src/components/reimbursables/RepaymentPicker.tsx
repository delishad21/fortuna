"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { allocateRepayment, getRepaymentCandidates } from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { TextInput } from "@/components/ui/TextInput";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import type { RepaymentCandidate } from "@/lib/reimbursables";

export type PickedItem = { transactionId: string; date: string; name: string; amount: number; room: number; marksOwed: boolean };

const cents = (value: number) => Math.round(value * 100);
const SETTLED = 0.005;

/**
 * "What was this for?": choose the expenses a repayment paid back and how much
 * went to each. The person's own owed items are listed; a search finds any
 * expense by merchant, date or amount, including one not yet marked as owed
 * (saving marks it owed by the person for the amount applied).
 */
export function RepaymentPicker({
  repayment,
  person,
  initial,
  onClose,
  onSaved,
}: {
  repayment: { id: string; date: string; name: string; amountIn: number };
  person: { id: string; name: string };
  initial: PickedItem[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}) {
  const [picked, setPicked] = useState<Record<string, PickedItem>>(() => Object.fromEntries(initial.map((item) => [item.transactionId, item])));
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(initial.map((item) => [item.transactionId, item.amount.toFixed(2)])));
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [results, setResults] = useState<RepaymentCandidate[] | null>(null);
  const [searched, setSearched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      getRepaymentCandidates({ transactionId: repayment.id, person: person.id, query: search.trim(), dateFrom: from, dateTo: to })
        .then((result) => {
          if (!current) return;
          setResults(result.candidates);
          setSearched(result.searched);
        })
        .catch((err) => current && setError(err instanceof Error ? err.message : "Couldn't load items"));
    }, search ? 250 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [repayment.id, person.id, search, from, to]);

  const items = Object.values(picked);
  const amountOf = (id: string) => {
    const value = Number(text[id]);
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : 0;
  };
  const total = items.reduce((sum, item) => sum + amountOf(item.transactionId), 0);
  const left = repayment.amountIn - total;
  const problem = useMemo(() => {
    if (!items.length) return "Pick what this payment was for";
    for (const item of items) {
      const amount = amountOf(item.transactionId);
      if (!(amount > 0)) return `Enter an amount for ${item.name}`;
      if (amount > item.room + SETTLED) return `${item.name} can take at most ${formatCurrency(item.room)}`;
    }
    if (cents(total) > cents(repayment.amountIn)) return `That is ${formatCurrency(total - repayment.amountIn)} more than the payment`;
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, text, total, repayment.amountIn]);

  const toggle = (candidate: RepaymentCandidate) => {
    if (candidate.blocked) return;
    if (picked[candidate.id]) {
      setPicked(({ [candidate.id]: _removed, ...rest }) => rest);
      return;
    }
    const amount = Math.max(Math.min(candidate.room, repayment.amountIn - total), 0) || Math.min(candidate.room, repayment.amountIn);
    setPicked((current) => ({
      ...current,
      [candidate.id]: {
        transactionId: candidate.id,
        date: candidate.date,
        name: candidate.label || candidate.description,
        amount,
        room: candidate.room,
        marksOwed: !candidate.owedBy,
      },
    }));
    setText((current) => ({ ...current, [candidate.id]: amount.toFixed(2) }));
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await allocateRepayment(
        repayment.id,
        person.id,
        items.map((item) => ({ transactionId: item.transactionId, amount: amountOf(item.transactionId) })),
      );
      await onSaved(
        `${repayment.name} now pays back ${items.length === 1 ? items[0].name : `${items.length} items`}${result.marked ? `; ${result.marked === 1 ? "1 item" : `${result.marked} items`} marked as owed by ${person.name}` : ""}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="What was this for?">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-lg bg-white shadow-dropdown dark:bg-gray-dark">
        <div className="flex items-start justify-between gap-3 border-b border-stroke px-5 py-4 dark:border-dark-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-dark dark:text-white">What was this for?</h2>
            <p className="mt-0.5 truncate text-sm text-dark-5 dark:text-dark-6">
              {formatCurrency(repayment.amountIn)} from {person.name}{repayment.date ? ` · ${formatDay(repayment.date, "d MMM yyyy")}` : ""} · {repayment.name}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="text-dark-5 hover:text-dark dark:hover:text-white">
            <X className="size-5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          <section aria-label="Chosen items" className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-dark dark:text-white">
              {items.length ? `Chosen (${items.length})` : "Nothing chosen yet"}
            </h3>
            {items.map((item) => (
              <div key={item.transactionId} className="flex items-center gap-3 rounded-lg border border-stroke px-3 py-2 dark:border-dark-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-dark dark:text-white">{item.name}</p>
                  <p className="text-xs text-dark-5 dark:text-dark-6">
                    {formatDay(item.date, "d MMM yyyy")} · up to {formatCurrency(item.room)}
                    {item.marksOwed ? ` · will be marked owed by ${person.name}` : ""}
                  </p>
                </div>
                <label className="flex items-center gap-1 text-sm text-dark-5 dark:text-dark-6">
                  $
                  <input
                    inputMode="decimal"
                    aria-label={`Amount applied to ${item.name}`}
                    value={text[item.transactionId] ?? ""}
                    onChange={(event) => setText((current) => ({ ...current, [item.transactionId]: event.target.value }))}
                    className="h-9 w-24 rounded-lg border border-stroke bg-transparent px-2 text-right text-sm tabular-nums text-dark dark:border-dark-3 dark:text-white"
                  />
                </label>
                <button
                  type="button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => setPicked(({ [item.transactionId]: _removed, ...rest }) => rest)}
                  className="text-dark-5 hover:text-red"
                >
                  <X className="size-4" />
                </button>
              </div>
            ))}
          </section>

          <section aria-label="Find an item" className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-dark dark:text-white">{searched ? "Search results" : `${person.name}'s owed items`}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[12rem] flex-1">
                <TextInput value={search} placeholder="Search any expense: merchant, amount (28), date" aria-label="Search expenses" onChange={(event) => setSearch(event.target.value)} />
              </div>
              <input type="date" aria-label="From date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-11 rounded-lg border border-stroke bg-transparent px-2 text-sm text-dark dark:border-dark-3 dark:text-white" />
              <input type="date" aria-label="To date" value={to} onChange={(event) => setTo(event.target.value)} className="h-11 rounded-lg border border-stroke bg-transparent px-2 text-sm text-dark dark:border-dark-3 dark:text-white" />
            </div>
            {results === null ? (
              <p className="py-4 text-center text-sm text-dark-5 dark:text-dark-6">Loading…</p>
            ) : results.length === 0 ? (
              <p className="rounded-lg bg-gray-1 px-4 py-5 text-center text-sm text-dark-5 dark:bg-dark-2 dark:text-dark-6">
                {searched ? "No expense matches." : `${person.name} has no owed items. Search for the expense instead.`}
              </p>
            ) : (
              <ul className="flex max-h-72 flex-col divide-y divide-stroke overflow-y-auto rounded-lg border border-stroke dark:divide-dark-3 dark:border-dark-3">
                {results.map((candidate) => {
                  const on = !!picked[candidate.id];
                  return (
                    <li key={candidate.id} className={candidate.blocked ? "opacity-50" : undefined}>
                      <div className="flex items-center gap-3 px-3 py-2">
                        <Checkbox checked={on} disabled={!!candidate.blocked} aria-label={`Select ${candidate.label || candidate.description}`} onChange={() => toggle(candidate)} />
                        <button type="button" disabled={!!candidate.blocked} onClick={() => toggle(candidate)} className="flex min-w-0 flex-1 items-baseline justify-between gap-3 text-left">
                          <span className="min-w-0">
                            <span className="block truncate text-sm text-dark dark:text-white">{candidate.label || candidate.description}</span>
                            <span className="block text-xs text-dark-5 dark:text-dark-6">
                              {formatDay(candidate.date, "d MMM yyyy")} ·{" "}
                              {candidate.blocked ?? (candidate.owedBy ? `${person.name} owes ${formatCurrency(candidate.owed)}` : "Not marked as owed yet")}
                            </span>
                          </span>
                          <span className="shrink-0 text-sm font-medium tabular-nums text-dark dark:text-white">{formatCurrency(candidate.amountOut)}</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        <div className="flex flex-col gap-2 border-t border-stroke px-5 py-3 dark:border-dark-3">
          {error ? <p role="alert" className="text-sm text-red">{error}</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-dark-5 dark:text-dark-6">
              Applied {formatCurrency(total)} of {formatCurrency(repayment.amountIn)}
              {left > SETTLED ? ` · ${formatCurrency(left)} not linked` : ""}
            </p>
            <div className="flex items-center gap-2">
              {problem && items.length ? <span className="text-xs text-red">{problem}</span> : null}
              <Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={saving || !!problem} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
