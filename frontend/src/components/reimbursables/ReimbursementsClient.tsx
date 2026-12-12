"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronRight, HandCoins, Plus, X } from "lucide-react";
import {
  clearTransactionsReimbursable,
  createReimbursementPerson,
  deleteReimbursementPerson,
  getOutstandingReimbursements,
  getRepaymentProposals,
  updateReimbursementPerson,
} from "@/app/actions/reimbursables";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { TextInput } from "@/components/ui/TextInput";
import { EmptyText, Segmented, formatCurrency, formatDay, formatMonth } from "@/components/analytics/parts";
import { RepaymentProposalCard } from "./RepaymentProposalCard";
import {
  describeShare,
  type OutstandingReimbursements,
  type PersonBalance,
  type RepaymentProposalWithRepayment,
} from "@/lib/reimbursables";
import { cn } from "@/lib/utils";

/**
 * What people owe for spending paid for them: each person's balance (their
 * items less the repayments linked to them) by month, their open items,
 * money in that looks like their repayments, and their names.
 */
export function ReimbursementsClient({ initial }: { initial: OutstandingReimbursements }) {
  const [summary, setSummary] = useState(initial);
  const [personId, setPersonId] = useState(initial.people[0]?.person.id || "");
  const [detail, setDetail] = useState<PersonBalance | null>(null);
  const [show, setShow] = useState<"open" | "all">("open");
  const [proposals, setProposals] = useState<RepaymentProposalWithRepayment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const requestId = useRef(0);

  const fail = (err: unknown, fallback: string) => setError(err instanceof Error ? err.message : fallback);

  const loadPerson = useCallback(async (id: string, items: "open" | "all") => {
    const request = ++requestId.current;
    if (!id) {
      setDetail(null);
      setProposals([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setDetail(null);
    setProposals([]);
    try {
      const [balance, repayments] = await Promise.all([
        getOutstandingReimbursements({ person: id, items }),
        getRepaymentProposals({ person: id }),
      ]);
      if (request !== requestId.current) return;
      setDetail(balance.people[0] || null);
      setProposals(repayments.proposals);
    } catch (err) {
      if (request === requestId.current) fail(err, "Failed to load");
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPerson(personId, show);
  }, [personId, show, loadPerson]);

  const refresh = async (message?: string) => {
    if (message) setNotice(message);
    setError(null);
    try {
      setSummary(await getOutstandingReimbursements({ items: "none" }));
    } catch {}
    await loadPerson(personId, show);
  };

  const addPerson = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const { person } = await createReimbursementPerson(name);
      setNewName("");
      setSummary(await getOutstandingReimbursements({ items: "none" }));
      setPersonId(person.id);
    } catch (err) {
      fail(err, "Failed to add");
    }
  };

  const people = summary.people;
  const monthStats = new Map((detail?.months ?? []).map((month) => [month.month, month]));
  const groups = (() => {
    const out: { month: string; items: NonNullable<PersonBalance["items"]> }[] = [];
    for (const item of [...(detail?.items ?? [])].reverse()) {
      const month = item.date.slice(0, 7);
      const last = out[out.length - 1];
      if (last && last.month === month) last.items.push(item);
      else out.push({ month, items: [item] });
    }
    return out;
  })();
  const repaidShare = detail && detail.owed > 0 ? Math.min(100, (detail.repaid / detail.owed) * 100) : 0;

  return (
    <div className="flex flex-col gap-5">
      {error ? <div role="alert" className="rounded-lg bg-red/10 px-4 py-3 text-sm text-red">{error}</div> : null}
      {notice ? (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-green/10 px-4 py-3 text-sm text-dark dark:text-white">
          <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-green" />{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      {people.length === 0 ? (
        <Card className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 px-6 py-12 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
            <HandCoins className="size-7" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-dark dark:text-white">Keep track of who owes you</h2>
            <p className="mt-1.5 text-sm text-dark-5 dark:text-dark-6">
              Add the people you pay for. Then mark their items from any transaction, or let Fortuna find the past ones.
            </p>
          </div>
          <AddPerson value={newName} onChange={setNewName} onAdd={() => void addPerson()} className="w-full max-w-sm" />
          <Link href="/reimbursements/backfill" className="text-sm font-medium text-primary hover:underline">
            Review past items
          </Link>
        </Card>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
          <aside className="flex flex-col gap-3 lg:sticky lg:top-4">
            <Card className="p-5">
              <p className="text-sm text-dark-5 dark:text-dark-6">Total owed to you</p>
              <p className="mt-1 text-3xl font-bold tabular-nums text-dark dark:text-white">{formatCurrency(summary.outstanding)}</p>
              <p className="mt-1 text-xs text-dark-5 dark:text-dark-6">across {people.length === 1 ? "1 person" : `${people.length} people`}</p>
            </Card>
            <nav aria-label="People" className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
              {people.map((entry) => {
                const active = entry.person.id === personId;
                const settled = entry.outstanding < 0.005;
                return (
                  <button
                    key={entry.person.id}
                    type="button"
                    onClick={() => setPersonId(entry.person.id)}
                    aria-pressed={active}
                    className={cn(
                      "flex min-w-40 shrink-0 items-center gap-3 rounded-lg border bg-white p-3 text-left transition dark:bg-gray-dark lg:min-w-0 lg:shrink",
                      active ? "border-primary ring-1 ring-primary" : "border-stroke hover:border-primary/50 dark:border-stroke-dark",
                    )}
                  >
                    <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold", active ? "bg-primary text-white" : "bg-primary/10 text-primary")}>
                      {entry.person.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-dark dark:text-white">{entry.person.name}</span>
                      <span className="block text-xs text-dark-5 dark:text-dark-6">
                        {settled ? "All settled" : `${entry.openItems} open item${entry.openItems === 1 ? "" : "s"}`}
                      </span>
                    </span>
                    <span className={cn("text-sm font-semibold tabular-nums", settled ? "text-green" : "text-dark dark:text-white")}>
                      {formatCurrency(entry.outstanding)}
                    </span>
                  </button>
                );
              })}
            </nav>
            <details className="group rounded-lg border border-dashed border-stroke px-3 py-2 dark:border-dark-3">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-primary">
                <Plus className="size-4" /> Add someone
              </summary>
              <AddPerson value={newName} onChange={setNewName} onAdd={() => void addPerson()} className="mt-3" />
            </details>
            <Link
              href={`/reimbursements/backfill${detail ? `?person=${encodeURIComponent(detail.person.name)}` : ""}`}
              className="flex items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-primary hover:bg-primary/5"
            >
              Review past items <ChevronRight className="size-4" />
            </Link>
          </aside>

          <div className="flex min-w-0 flex-col gap-5">
            {loading && !detail ? <p role="status" className="text-sm text-dark-5">Loading balance…</p> : error && !detail && personId ? <button type="button" className="self-start text-sm font-medium text-primary" onClick={() => void loadPerson(personId, show)}>Retry loading balance</button> : null}
            {detail ? (
              <div className={cn("flex flex-col gap-5", loading && "opacity-60")}>
                <Card className="p-5 sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-sm text-dark-5 dark:text-dark-6">{detail.person.name} owes you</p>
                      <p className={cn("mt-1 text-4xl font-bold tabular-nums", detail.outstanding > 0.005 ? "text-dark dark:text-white" : "text-green")}>
                        {formatCurrency(detail.outstanding)}
                      </p>
                      <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">
                        {detail.outstanding > 0.005 ? `${detail.openItems} open item${detail.openItems === 1 ? "" : "s"}` : "Everything is settled"}
                      </p>
                    </div>
                    <dl className="grid grid-cols-2 gap-x-8 gap-y-1 text-sm">
                      <dt className="text-dark-5 dark:text-dark-6">Spent for them</dt>
                      <dd className="text-right font-semibold tabular-nums text-dark dark:text-white">{formatCurrency(detail.owed)}</dd>
                      <dt className="text-dark-5 dark:text-dark-6">Repaid</dt>
                      <dd className="text-right font-semibold tabular-nums text-green">{formatCurrency(detail.repaid)}</dd>
                    </dl>
                  </div>
                  <div className="mt-5" role="img" aria-label={`${Math.round(repaidShare)}% repaid`}>
                    <div className="h-2.5 overflow-hidden rounded-full bg-gray-2 dark:bg-dark-3">
                      <div className="h-full rounded-full bg-green" style={{ width: `${repaidShare}%` }} />
                    </div>
                    <p className="mt-1.5 text-xs text-dark-5 dark:text-dark-6">
                      {Math.round(repaidShare)}% repaid of {detail.itemCount} item{detail.itemCount === 1 ? "" : "s"}
                    </p>
                  </div>
                </Card>

                {proposals.length > 0 ? (
                  <section aria-label="Possible repayments" className="flex flex-col gap-3">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-dark dark:text-white">
                      Waiting for your confirmation
                      <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-white">{proposals.length}</span>
                    </h3>
                    {proposals.map((proposal) => (
                      <RepaymentProposalCard
                        key={proposal.transactionId}
                        proposal={proposal}
                        repayment={proposal.repayment}
                        markReviewed={proposal.repayment.reviewStatus === "to_review"}
                        onConfirmed={(message) => refresh(message)}
                        onError={(err) => fail(err, "Failed to link")}
                      />
                    ))}
                  </section>
                ) : null}

                <Card className="p-0">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stroke px-5 py-4 dark:border-stroke-dark">
                    <h3 className="text-base font-semibold text-dark dark:text-white">{show === "open" ? "Open items" : "All items"}</h3>
                    <Segmented
                      options={[
                        { value: "open", label: "Open" },
                        { value: "all", label: "All" },
                      ]}
                      value={show}
                      onChange={setShow}
                    />
                  </div>
                  {!groups.length ? (
                    <EmptyText>{show === "open" ? `${detail.person.name} owes nothing right now.` : detail.months.length === 0 ? `Nothing marked for ${detail.person.name} yet.` : "No items."}</EmptyText>
                  ) : (
                    groups.map((group) => {
                      const stats = monthStats.get(group.month);
                      return (
                        <div key={group.month}>
                          <div className="flex items-center justify-between gap-3 bg-gray-1 px-5 py-2 text-xs dark:bg-dark-2">
                            <span className="whitespace-nowrap font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6">{formatMonth(group.month, "MMMM yyyy")}</span>
                            {stats ? (
                              <span className="text-dark-5 dark:text-dark-6">
                                <span className="hidden sm:inline">{formatCurrency(stats.owed)} spent · <span className="text-green">{formatCurrency(stats.repaid)} repaid</span> · </span>
                                <span className={cn("whitespace-nowrap font-semibold", stats.outstanding > 0.005 ? "text-primary" : "text-dark-5")}>{formatCurrency(stats.outstanding)} left</span>
                              </span>
                            ) : null}
                          </div>
                          <ul className="divide-y divide-stroke px-5 dark:divide-stroke-dark">
                            {group.items.map((item) => {
                              const settled = item.outstanding < 0.005;
                              const itemShare = item.owed > 0 ? Math.min(100, (item.repaid / item.owed) * 100) : 0;
                              return (
                                <li key={item.id} className="flex items-start gap-3 py-3.5 sm:gap-4">
                                  <div className="w-9 shrink-0 text-center leading-tight">
                                    <p className="text-lg font-bold tabular-nums text-dark dark:text-white">{formatDay(item.date, "d")}</p>
                                    <p className="text-[11px] uppercase text-dark-5 dark:text-dark-6">{formatDay(item.date, "MMM")}</p>
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-semibold text-dark dark:text-white">{item.label || item.description}</p>
                                    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-dark-5 dark:text-dark-6">
                                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: item.category?.color || "#9ca3af" }} />
                                      <span>{item.category?.name || "Uncategorized"}</span>
                                      <span aria-hidden="true">·</span>
                                      <span>owes {describeShare(item.share)} of {formatCurrency(item.amountOut)}</span>
                                      {item.note ? <><span aria-hidden="true">·</span><span>{item.note}</span></> : null}
                                    </p>
                                    {item.repayments.length ? (
                                      <div className="mt-2 max-w-xs">
                                        <div className="h-1.5 rounded-full bg-gray-2 dark:bg-dark-3">
                                          <div className="h-1.5 rounded-full bg-green" style={{ width: `${itemShare}%` }} />
                                        </div>
                                        <p className="mt-1 text-xs text-green">
                                          Repaid {item.repayments.map((repayment) => `${formatCurrency(repayment.amount)} on ${formatDay(repayment.date, "d MMM")}`).join(", ")}
                                        </p>
                                      </div>
                                    ) : null}
                                  </div>
                                  <div className="shrink-0 text-right">
                                    {settled ? (
                                      <p className="inline-flex items-center gap-1 rounded-full bg-green/10 px-2 py-0.5 text-xs font-semibold text-green"><CheckCircle2 className="size-3" /> Settled</p>
                                    ) : (
                                      <p className="text-sm font-bold tabular-nums text-dark dark:text-white">{formatCurrency(item.outstanding)}</p>
                                    )}
                                    <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">
                                      {settled ? formatCurrency(item.owed) : `of ${formatCurrency(item.owed)}`}
                                      <span aria-hidden="true"> · </span>
                                      <button
                                        type="button"
                                        className="font-medium hover:text-red hover:underline"
                                        onClick={async () => {
                                          try {
                                            await clearTransactionsReimbursable([item.id]);
                                            await refresh(`${item.label || item.description} unmarked.`);
                                          } catch (err) {
                                            fail(err, "Failed to unmark");
                                          }
                                        }}
                                      >
                                        Unmark
                                      </button>
                                    </p>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })
                  )}
                </Card>

                <details className="group rounded-lg border border-stroke bg-white dark:border-stroke-dark dark:bg-gray-dark">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-semibold text-dark dark:text-white">
                    <span>Names {detail.person.name} pays with</span>
                    <ChevronRight className="size-4 text-dark-5 transition group-open:rotate-90" />
                  </summary>
                  <div className="border-t border-stroke p-5 dark:border-stroke-dark">
                    <PersonSettings
                      key={detail.person.id}
                      balance={detail}
                      onSaved={async (message) => refresh(message)}
                      onRemoved={async (message) => {
                        setNotice(message);
                        const next = await getOutstandingReimbursements({ items: "none" });
                        setSummary(next);
                        setPersonId(next.people[0]?.person.id || "");
                      }}
                      onError={(err) => fail(err, "Failed to save")}
                    />
                  </div>
                </details>
              </div>
            ) : null}
          </div>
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
