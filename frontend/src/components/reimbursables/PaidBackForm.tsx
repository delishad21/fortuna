"use client";

import { useEffect, useMemo, useState } from "react";
import { getAccounts } from "@/app/actions/accounts";
import { getPaidBackOptions, recordPaidBack } from "@/app/actions/reimbursables";
import { formatCurrency } from "@/components/analytics/parts";
import { Button } from "@/components/ui/Button";
import { DatePicker } from "@/components/ui/DatePicker";
import { NumberInput } from "@/components/ui/NumberInput";
import { Select } from "@/components/ui/Select";
import type { Account } from "@/lib/accountTypes";
import { REIMBURSEMENTS } from "@/lib/glossary";
import { defaultPaidBackAccount, owedByKey, paidBackDone, paidBackProblem, parseAmount, type PaidBackOptions } from "@/lib/reimbursables";

const EPSILON = 0.005;

/**
 * "Paid back" on a person's share: what they have left, today and PayLah
 * filled in (each can be changed; a part is fine), and one press records the
 * incoming entry linked to their share. `person` picks the share when the
 * expense is owed by several; otherwise the one with something left.
 */
export function PaidBackForm({
  transactionId,
  person,
  onCancel,
  onDone,
}: {
  transactionId: string;
  person?: string | null;
  onCancel: () => void;
  onDone: (message: string) => void | Promise<void>;
}) {
  const [options, setOptions] = useState<PaidBackOptions | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [shareId, setShareId] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [account, setAccount] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void Promise.all([getPaidBackOptions(transactionId), getAccounts()])
      .then(([found, list]) => {
        if (!live) return;
        setOptions(found);
        setAccounts(list);
        const open = found.shares.filter((share) => share.left > EPSILON);
        const share = open.find((item) => person && owedByKey(item.name) === owedByKey(person)) ?? open[0];
        setShareId(share?.id ?? "");
        setAmount(share ? share.left.toFixed(2) : "");
        setDate(found.today);
        setAccount(defaultPaidBackAccount(list, found.account?.accountId));
      })
      .catch((reason) => live && setError((reason as Error).message));
    return () => {
      live = false;
    };
  }, [transactionId, person]);

  const open = useMemo(() => options?.shares.filter((share) => share.left > EPSILON) ?? [], [options]);
  const share = open.find((item) => item.id === shareId);
  if (error && !options) return <p className="text-xs text-red">{error}</p>;
  if (!options) return <p className="text-xs text-dark-5 dark:text-dark-6">Loading…</p>;
  if (!share) return <p className="text-xs text-dark-5 dark:text-dark-6">Nothing is left to pay back on this.</p>;
  const problem = paidBackProblem(amount, share.left) || (!account ? "Choose the account it came into" : "");

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const value = parseAmount(amount) as number;
      await recordPaidBack({ transactionId, shareId: share.id, amount: value, date, account });
      await onDone(paidBackDone(share.name, value, formatCurrency));
    } catch (reason) {
      setError((reason as Error).message);
      setSaving(false);
    }
  };

  return (
    <form
      data-paid-back
      className="flex flex-col gap-3 rounded-lg border border-stroke p-3 text-dark dark:border-dark-3 dark:text-white"
      onSubmit={(event) => {
        event.preventDefault();
        if (!problem) void save();
      }}
    >
      <p className="text-sm font-medium">
        {REIMBURSEMENTS.paidBack}
        {share.name ? ` by ${share.name}` : ""}
        <span className="ml-1 font-normal text-dark-5 dark:text-dark-6">· {formatCurrency(share.left)} left of {formatCurrency(share.owed)}</span>
      </p>
      {open.length > 1 ? (
        <Select
          size="sm"
          label="Who"
          value={shareId}
          onChange={(id) => {
            setShareId(id);
            const next = open.find((item) => item.id === id);
            if (next) setAmount(next.left.toFixed(2));
          }}
          options={open.map((item) => ({ value: item.id, label: `${item.name ?? REIMBURSEMENTS.unassigned} · ${formatCurrency(item.left)} left` }))}
        />
      ) : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs text-dark-5 dark:text-dark-6">
          Amount
          <NumberInput size="sm" step="0.01" min="0" value={amount} onChange={(event) => setAmount(event.target.value)} aria-label="Amount paid back" />
        </label>
        <div className="flex flex-col gap-1 text-xs text-dark-5 dark:text-dark-6">
          Date
          <DatePicker variant="field" value={date} onChange={setDate} />
        </div>
        <div className="flex flex-col gap-1 text-xs text-dark-5 dark:text-dark-6">
          Into
          <Select
            size="sm"
            value={account}
            onChange={setAccount}
            placeholder="Account"
            menuStrategy="fixed"
            options={accounts.filter((item) => !item.archived).map((item) => ({ value: item.id, label: item.name, color: item.color }))}
          />
        </div>
      </div>
      {error || (problem && amount.trim()) ? <p className="text-xs text-red">{error || problem}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" size="sm" isLoading={saving} disabled={!!problem || saving}>
          {REIMBURSEMENTS.paidBack}
        </Button>
      </div>
    </form>
  );
}
