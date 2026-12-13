"use client";

import { useEffect, useState } from "react";
import {
  getSourceTransactionCandidates,
  type SourceTransactionCandidatesResponse,
  type WalletSummary,
} from "@/app/actions/trips";
import { createTripEntry, recordTripCashCount } from "@/lib/tripMutations";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { ExistingTransactionsSelector } from "@/components/ui/ExistingTransactionsSelector";
import { NumberInput } from "@/components/ui/NumberInput";

const fmt = (value: number) =>
  value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Recorded versus counted line for the latest cash count, or nothing. */
export function walletCountNote(summary?: WalletSummary | null) {
  const count = summary?.lastCount;
  if (!count) return null;
  const sign = count.difference > 0 ? "+" : "";
  return `Recorded ${fmt(count.recorded)} · counted ${fmt(count.counted)} (${sign}${fmt(count.difference)})`;
}

type Candidate = SourceTransactionCandidatesResponse["transactions"][number];

/**
 * Counting a wallet's cash, and returning leftover money to the bank: a funding-out
 * linked to the SGD bank credit it became.
 */
export function TripWalletCashCard({
  tripId,
  baseCurrency,
  summary,
  onChanged,
  onError,
  onSuccess,
}: {
  tripId: string;
  baseCurrency: string;
  summary: WalletSummary;
  onChanged: () => Promise<void>;
  onError: (title: string, message: string) => void;
  onSuccess: (title: string, message: string) => void;
}) {
  const balance = summary.balances.find((b) => b.currency === summary.currency)?.amount ?? 0;
  const [counted, setCounted] = useState("");
  const [busy, setBusy] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [pickedId, setPickedId] = useState("");
  const [localAmount, setLocalAmount] = useState("");
  const pageSize = 20;
  const picked = candidates.find((c) => c.id === pickedId) || null;
  const sameCurrency = summary.currency.toUpperCase() === baseCurrency.toUpperCase();

  useEffect(() => {
    setCounted("");
    setReturnOpen(false);
  }, [summary.id]);

  const run = async (title: string, action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      await onChanged();
      onSuccess(title, done);
      return true;
    } catch (error) {
      onError(title, error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const recordCount = async () => {
    const value = Number(counted);
    if (counted.trim() === "" || !(value >= 0)) {
      onError("Count cash", "Enter the amount you counted.");
      return;
    }
    const ok = await run(
      "Count cash",
      () => recordTripCashCount(tripId, summary.id, value),
      "The difference is recorded as Unaccounted cash.",
    );
    if (ok) setCounted("");
  };

  const searchCredits = async (nextPage = page) => {
    setLoading(true);
    try {
      const result = await getSourceTransactionCandidates(tripId, {
        search: search || undefined,
        direction: "in",
        limit: pageSize,
        offset: (nextPage - 1) * pageSize,
      });
      setCandidates((result.transactions || []).filter((row) => Number(row.amountIn || 0) > 0));
      setTotal(result.total || 0);
      setPage(nextPage);
    } catch (error) {
      onError("Search failed", error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  const openReturn = () => {
    setReturnOpen(true);
    setPickedId("");
    setLocalAmount("");
    void searchCredits(1);
  };

  const pick = (id: string) => {
    const next = id === pickedId ? "" : id;
    setPickedId(next);
    const credit = candidates.find((c) => c.id === next);
    if (credit && sameCurrency) setLocalAmount(String(credit.amountIn));
  };

  const submitReturn = async () => {
    if (!picked) return;
    const amount = Number(localAmount);
    if (!(amount > 0)) {
      onError("Return to bank", `Enter the ${summary.currency} that left the wallet.`);
      return;
    }
    const ok = await run(
      "Return to bank",
      () =>
        createTripEntry(tripId, {
          walletId: summary.id,
          type: "funding_out",
          date: picked.date,
          description: picked.label?.trim() || picked.description,
          localCurrency: summary.currency,
          localAmount: amount,
          fundingOut: {
            destinationType: "bank",
            bankTransactionId: picked.id,
            destinationCurrency: baseCurrency,
            destinationAmount: Number(picked.amountIn),
          },
        }),
      "Linked to the bank credit and counted as money back for the trip.",
    );
    if (ok) setReturnOpen(false);
  };

  const note = walletCountNote(summary);

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div>
          <h4 className="text-sm font-semibold text-dark dark:text-white">Count and return</h4>
          <p className="text-xs text-dark-5 dark:text-dark-6">
            Recorded balance: {fmt(balance)} {summary.currency}
            {note ? ` • Last count: ${note}` : ""}
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-[minmax(0,220px)_auto] md:items-end">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">
              Counted ({summary.currency})
            </label>
            <NumberInput
              value={counted}
              onChange={(e) => setCounted(e.target.value)}
              placeholder={fmt(balance)}
            />
          </div>
          <Button variant="secondary" onClick={() => void recordCount()} disabled={busy || !counted.trim()}>
            Record count
          </Button>
        </div>
        {counted.trim() !== "" && Number(counted) >= 0 && (
          <p className="text-xs text-dark-5 dark:text-dark-6">
            Difference {fmt(Number(counted) - balance)} {summary.currency}, recorded as Unaccounted cash at
            the wallet's average rate.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stroke pt-3 dark:border-dark-3">
          <p className="text-xs text-dark-5 dark:text-dark-6">
            Changed leftover money back to {baseCurrency}, or withdrew it? Link the bank credit.
          </p>
          <Button variant="secondary" onClick={openReturn} disabled={busy || balance <= 0}>
            Return to bank
          </Button>
        </div>

        {returnOpen && (
          <div className="space-y-3">
            <div className="h-[320px] overflow-hidden">
              <ExistingTransactionsSelector
                className="h-full"
                title={`Bank credits (${baseCurrency})`}
                searchPlaceholder="Search bank transactions..."
                searchValue={search}
                onSearchValueChange={setSearch}
                onSearch={() => void searchCredits(1)}
                isLoading={loading}
                transactions={candidates.map((c) => ({
                  id: c.id,
                  date: c.date,
                  description: c.description,
                  label: c.label,
                  amountIn: c.amountIn,
                  amountOut: c.amountOut,
                  category: c.category ?? null,
                }))}
                selectedIds={new Set(pickedId ? [pickedId] : [])}
                onToggleSelect={pick}
                totalItems={total}
                currentPage={page}
                pageSize={pageSize}
                onPageChange={(next) => void searchCredits(next)}
                emptyMessage="No unused bank credits found."
              />
            </div>
            {picked && (
              <div className="grid gap-3 md:grid-cols-[minmax(0,220px)_auto] md:items-end">
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">
                    {summary.currency} out of the wallet
                  </label>
                  <NumberInput
                    value={localAmount}
                    onChange={(e) => setLocalAmount(e.target.value)}
                    placeholder={fmt(balance)}
                  />
                </div>
                <div className="flex gap-2">
                  <Button variant="primary" onClick={() => void submitReturn()} disabled={busy}>
                    Return {fmt(Number(picked.amountIn))} {baseCurrency}
                  </Button>
                  <Button variant="secondary" onClick={() => setReturnOpen(false)} disabled={busy}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
