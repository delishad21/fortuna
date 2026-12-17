"use client";

import { useEffect, useState } from "react";
import { formatDay } from "@/lib/dates";
import { todayIn } from "@/lib/timezone";
import { useTimeZone } from "@/components/providers/TimeZoneProvider";
import type { Wallet } from "@/app/actions/trips";
import type { TripBalances, TripPersonBalance } from "@/app/actions/tripSharing";
import { changeTripCosts } from "@/lib/tripSharingMutations";
import { Button } from "@/components/ui/Button";
import { DatePicker } from "@/components/ui/DatePicker";
import { NumberInput } from "@/components/ui/NumberInput";
import { Select } from "@/components/ui/Select";

interface TripPersonSettleModalProps {
  isOpen: boolean;
  onClose: () => void;
  tripId: string;
  baseCurrency: string;
  person: TripPersonBalance | null;
  /** Settle only this item instead of the whole balance. */
  entryId?: string | null;
  wallets: Array<Pick<Wallet, "id" | "name" | "currency">>;
  repayments: TripBalances["repayments"];
  onSaved: (balances: TripBalances) => void;
}

const NO_WALLET = "none";
const BANK = "bank:";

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

/**
 * Settles the balance with one person, or one item. SGD settles at the entries' stored SGD
 * value; a foreign wallet settles in the entries' own currency; any other currency needs a rate.
 */
export function TripPersonSettleModal({
  isOpen,
  onClose,
  tripId,
  baseCurrency,
  person,
  entryId,
  wallets,
  repayments,
  onSaved,
}: TripPersonSettleModalProps) {
  const zone = useTimeZone();
  const [method, setMethod] = useState(NO_WALLET);
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [date, setDate] = useState(todayIn(zone));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");

  const items = (person?.items || []).filter(
    (item) => item.base > 0.005 && (!entryId || item.entryId === entryId),
  );
  const net = Number(
    items.reduce((sum, item) => sum + (item.incoming ? item.base : -item.base), 0).toFixed(2),
  );
  const theyPay = net > 0;

  useEffect(() => {
    if (!isOpen) return;
    setMethod(theyPay && repayments.length > 0 ? BANK + repayments[0].id : NO_WALLET);
    setAmount("");
    setRate("");
    setError("");
    setDate(todayIn(zone));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, person?.participantId, entryId]);

  if (!isOpen || !person) return null;

  const repaymentId = method.startsWith(BANK) ? method.slice(BANK.length) : undefined;
  const wallet = wallets.find((row) => row.id === method);
  const currency = (wallet?.currency || baseCurrency).toUpperCase();
  const sameCurrency = items.filter((item) => item.currency.toUpperCase() === currency);
  const needsRate =
    !repaymentId && currency !== baseCurrency.toUpperCase() && sameCurrency.length === 0;
  const openInCurrency =
    sameCurrency.length > 0 && currency !== baseCurrency.toUpperCase()
      ? sameCurrency.reduce((sum, item) => sum + item.local, 0)
      : null;

  const options = [
    ...(theyPay
      ? repayments.map((row) => ({
          value: BANK + row.id,
          label: `Bank: ${row.description} · ${formatAmount(row.base, baseCurrency)}`,
          description: formatDay(row.date),
        }))
      : []),
    ...wallets.map((row) => ({
      value: row.id,
      label: `${theyPay ? "Into" : "From"} ${row.name} (${row.currency.toUpperCase()})`,
    })),
    { value: NO_WALLET, label: `Outside the trip wallets (${baseCurrency})` },
  ];

  const handleSave = async () => {
    const value = amount.trim() ? Number(amount) : undefined;
    if (value !== undefined && !(value > 0)) {
      setError("Enter an amount greater than 0, or leave it empty to settle everything.");
      return;
    }
    if (needsRate && !(Number(rate) > 0)) {
      setError(`Enter the ${baseCurrency} value of one ${currency}.`);
      return;
    }
    setIsSaving(true);
    setError("");
    try {
      onSaved(
        await changeTripCosts(tripId, {
          action: "settle",
          participantId: person.participantId,
          entryId: entryId || undefined,
          repaymentId,
          walletId: wallet?.id,
          amount: repaymentId ? undefined : value,
          rate: needsRate ? Number(rate) : undefined,
          date,
        }),
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not settle.");
    } finally {
      setIsSaving(false);
    }
  };

  const scope = entryId ? items[0]?.description || "this item" : "the balance";

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 dark:bg-black/70 p-4 flex items-center justify-center"
      onClick={onClose}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg bg-white dark:bg-dark-2 rounded-lg border border-stroke dark:border-dark-3 shadow-card-2 max-h-[85vh] overflow-hidden flex flex-col"
      >
        <div className="px-6 py-4 border-b border-stroke dark:border-dark-3">
          <h3 className="text-lg font-semibold text-dark dark:text-white">
            Settle with {person.name}
          </h3>
          <p className="text-sm text-dark-5 dark:text-dark-6">
            {net === 0
              ? `Offsets what you and ${person.name} owe each other on ${scope}.`
              : theyPay
                ? `${person.name} owes you ${formatAmount(net, baseCurrency)} on ${scope}.`
                : `You owe ${person.name} ${formatAmount(-net, baseCurrency)} on ${scope}.`}{" "}
            What you owe each other cancels out first.
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-4">
          {items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-stroke dark:border-dark-3 px-3 py-4 text-sm text-dark-5 dark:text-dark-6">
              Nothing open with {person.name}.
            </div>
          ) : (
            <>
              {net !== 0 && (
                <Select
                  label={theyPay ? "Paid back" : "Paid from"}
                  value={method}
                  onChange={setMethod}
                  options={options}
                  className="w-full"
                  buttonClassName="w-full"
                />
              )}
              {net !== 0 && !repaymentId && (
                <NumberInput
                  label={`Amount (${currency})`}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder={
                    openInCurrency !== null
                      ? `All open: ${formatAmount(openInCurrency, currency)}`
                      : "Everything open"
                  }
                />
              )}
              {net !== 0 && needsRate && (
                <NumberInput
                  label={`${baseCurrency} per 1 ${currency}`}
                  value={rate}
                  onChange={(event) => setRate(event.target.value)}
                />
              )}
              {net !== 0 && !repaymentId && (
                <div>
                  <label className="mb-1 block text-sm font-medium text-dark dark:text-white">
                    Date
                  </label>
                  <DatePicker value={date} onChange={setDate} variant="field" />
                </div>
              )}
              {openInCurrency !== null && (
                <p className="text-xs text-dark-5 dark:text-dark-6">
                  Settles in {currency}: {currency} items close by their {currency} amount, and the
                  money enters the wallet at the {baseCurrency} value of what it repaid.
                </p>
              )}
            </>
          )}
          {error && <p className="text-sm text-red">{error}</p>}
        </div>

        <div className="px-6 py-4 border-t border-stroke dark:border-dark-3 flex items-center justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void handleSave()}
            disabled={isSaving || items.length === 0}
          >
            {isSaving ? "Saving..." : net === 0 ? "Offset" : "Settle"}
          </Button>
        </div>
      </div>
    </div>
  );
}
