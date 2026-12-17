"use client";

import { useCallback, useEffect, useState } from "react";
import { confirmRepaymentLinks, matchRepayment } from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { DatePicker } from "@/components/ui/DatePicker";
import { Select } from "@/components/ui/Select";
import { formatCurrency, formatDay } from "@/components/analytics/parts";
import { MATCH_LABELS, MATCH_ORDERS, linksTotal, owedByKey, type MatchOrder, type RepaymentLink, type RepaymentMatch } from "@/lib/reimbursables";
import { RestOfRepayment } from "./RestOfRepayment";

const EPSILON = 0.005;
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Full matching of unused money in against what is owed: every open item
 * dated before it (the ones naming the payer, or all), ticked in the order
 * picked (oldest first, within dates, closest total), with editable amounts
 * and a running total against what is left of the money in. Linking less than
 * that asks what the rest is; Mark resolved on the row takes the rest off.
 */
export function RepaymentMatcher({
  transactionId,
  onDone,
  onClose,
}: {
  transactionId: string;
  onDone: (message: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [order, setOrder] = useState<MatchOrder>("oldest_first");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [scope, setScope] = useState<"named" | "all" | undefined>(undefined);
  const [data, setData] = useState<RepaymentMatch | null>(null);
  const [ticked, setTicked] = useState<Map<string, string>>(new Map());
  const [pending, setPending] = useState<RepaymentLink[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const result = await matchRepayment({
        transactionId,
        order,
        ...(order === "date_range" ? { dateFrom, dateTo } : {}),
        ...(scope ? { scope } : {}),
      });
      setData(result);
      setTicked(new Map(result.candidates.filter((item) => item.amount > 0).map((item) => [item.transactionId, item.amount.toFixed(2)])));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not match this payment");
    } finally {
      setBusy(false);
    }
  }, [transactionId, order, dateFrom, dateTo, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const links: RepaymentLink[] = [...ticked.entries()]
    .map(([id, value]) => ({ transactionId: id, amount: round(Number(value) || 0) }))
    .filter((link) => link.amount > 0);
  const total = linksTotal(links);
  const available = data?.available ?? 0;
  const over = total > available + EPSILON;
  const tooMuch = data
    ? data.candidates.some((item) => ticked.has(item.transactionId) && Number(ticked.get(item.transactionId)) > item.outstanding + EPSILON)
    : false;

  const toggle = (id: string, outstanding: number) =>
    setTicked((previous) => {
      const next = new Map(previous);
      if (next.has(id)) next.delete(id);
      else next.set(id, round(Math.max(Math.min(outstanding, available - total), 0) || outstanding).toFixed(2));
      return next;
    });

  const confirm = async (chosen: RepaymentLink[], remainderCategoryId?: string | null) => {
    setBusy(true);
    setError("");
    try {
      const result = await confirmRepaymentLinks(transactionId, chosen, false, remainderCategoryId !== undefined ? { remainderCategoryId } : {});
      const rest = result.rest?.category ? ` The other ${formatCurrency(result.rest.amount)} is ${result.rest.category.name}.` : "";
      await onDone(`Linked ${formatCurrency(linksTotal(chosen))} to ${chosen.length === 1 ? "1 item" : `${chosen.length} items`}.${rest}${result.warnings.length ? ` ${result.warnings.join(" ")}` : ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not link these items");
    } finally {
      setBusy(false);
    }
  };

  const link = () => {
    if (total < available - EPSILON) setPending(links);
    else void confirm(links);
  };

  if (pending)
    return (
      <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
        <RestOfRepayment amountIn={available} linked={linksTotal(pending)} busy={busy} onSave={(categoryId) => void confirm(pending, categoryId)} onBack={() => setPending(null)} />
        {error ? <p className="mt-2 text-sm text-red" role="alert">{error}</p> : null}
      </div>
    );

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-stroke p-3 dark:border-dark-3">
      <div className="flex flex-wrap items-end gap-2">
        <Select
          value={order}
          onChange={(value) => setOrder(value as MatchOrder)}
          options={MATCH_ORDERS.map((item) => ({ value: item.value, label: item.label }))}
          size="sm"
          className="min-w-[170px]"
          menuStrategy="fixed"
          menuPlacement="auto"
        />
        {order === "date_range" ? (
          <>
            <DatePicker value={dateFrom} onChange={setDateFrom} />
            <DatePicker value={dateTo} onChange={setDateTo} />
          </>
        ) : null}
        {data && data.namedCount > 0 ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setScope(data.scope === "named" ? "all" : "named")}>
            {data.scope === "named" ? "Show all owed items" : `Only items naming them (${data.namedCount})`}
          </Button>
        ) : null}
      </div>

      {data ? (
        <>
          <p className="text-xs text-dark-5 dark:text-dark-6">
            {data.candidates.length} owed item{data.candidates.length === 1 ? "" : "s"} dated before {formatDay(data.repayment.date, "d MMM yyyy")}
            {data.scope === "named" ? " that name the payer" : ""} · ticked by {MATCH_LABELS[data.match].toLowerCase()}
          </p>
          <ul className="flex max-h-80 flex-col divide-y divide-stroke overflow-y-auto rounded-lg border border-stroke dark:divide-dark-3 dark:border-dark-3">
            {!data.candidates.length ? <li className="p-3 text-sm text-dark-5 dark:text-dark-6">Nothing owed before this payment.</li> : null}
            {data.candidates.map((item) => {
              const checked = ticked.has(item.transactionId);
              return (
                <li key={item.transactionId} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={checked}
                    disabled={busy}
                    onChange={() => toggle(item.transactionId, item.outstanding)}
                    aria-label={`Tick ${item.label || item.description}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-dark dark:text-white">{item.label || item.description}</span>
                    <span className="text-xs text-dark-5 dark:text-dark-6">
                      {formatDay(item.date, "d MMM yyyy")} · {formatCurrency(item.outstanding)} owed{item.owedBy ? ` by ${item.owedBy}` : ""}{item.note && owedByKey(item.note) !== owedByKey(item.owedBy) ? ` · ${item.note}` : ""}
                    </span>
                  </span>
                  {checked ? (
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      max={item.outstanding}
                      value={ticked.get(item.transactionId)}
                      onChange={(event) => setTicked((previous) => new Map(previous).set(item.transactionId, event.target.value))}
                      className="w-24 rounded-lg border border-stroke bg-transparent px-2 py-1 text-right tabular-nums dark:border-dark-3"
                      aria-label={`Amount for ${item.label || item.description}`}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className={`text-sm tabular-nums ${over ? "text-red" : "text-dark dark:text-white"}`}>
            Ticked <span className="font-semibold">{formatCurrency(total)}</span> of {formatCurrency(available)}
            {over ? " · more than the payment" : total < available - EPSILON ? ` · ${formatCurrency(available - total)} left` : " · all of it"}
          </p>
        </>
      ) : null}

      {error ? <p className="text-sm text-red" role="alert">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !links.length || over || tooMuch} onClick={link}>
          Link ticked items
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}
