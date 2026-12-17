"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDownLeft, X } from "lucide-react";
import { getOutstandingReimbursements, resolveReimbursement, setReimbursementRemainder } from "@/app/actions/reimbursables";
import { ReimbursementLinkPicker, type ReimbursementPickerMode } from "@/components/reimbursement/ReimbursementLinkPicker";
import { Button } from "@/components/ui/Button";
import { RowMenu } from "@/components/ui/RowMenu";
import { formatCurrency } from "@/components/analytics/parts";
import { EMPTY, ENTRY_TYPE, REIMBURSEMENTS, amountInEntriesWaiting } from "@/lib/glossary";
import Link from "next/link";
import {
  MATCH_LABELS,
  entryTitle,
  groupOwed,
  linksTotal,
  proposalFromSuggestion,
  settlesSummary,
  suggestionPeople,
  type ReimbursementOverview,
  type RepaymentProposal,
} from "@/lib/reimbursables";
import { AssignOwedBy } from "./AssignOwedBy";
import { RenamePerson } from "./RenamePerson";
import { OwedGroups, itemCount, shortDay, type OwedRow } from "./OwedGroups";
import { RepaymentMatcher } from "./RepaymentMatcher";
import { RepaymentProposalCard } from "./RepaymentProposalCard";

type MoneyIn = ReimbursementOverview["unused"][number];
type Notice = { text: string; undo?: () => Promise<void> };

const EPSILON = 0.005;
const card = "rounded-xl border border-stroke bg-white shadow-card dark:border-stroke-dark dark:bg-gray-dark";
const muted = "text-dark-5 dark:text-dark-6";
const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
const people = (count: number) => (count === 1 ? "1 person" : `${count} people`);
const payments = (count: number) => (count === 1 ? "1 payment" : `${count} payments`);

/**
 * The Reimbursements page: what is owed to you and the money in not yet
 * matched to it, with the matches Fortuna suggests first. Owed items are
 * grouped by who owes them (Owed by; Not assigned last); ticking items gives
 * a bulk bar that can mark them resolved or assign them to someone.
 * Wide screens put what is owed in the main column and the suggestions and
 * money in beside it; narrow ones stack summary, suggestions, people, money in.
 */
export function ReimbursementsClient({ initial }: { initial: ReimbursementOverview }) {
  const [data, setData] = useState(initial);
  const [picker, setPicker] = useState<{ id: string; title: string; mode: ReimbursementPickerMode } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The money in being matched in full. */
  const [matching, setMatching] = useState<string | null>(null);
  /** Suggestions set aside with Later, for this visit. */
  const [later, setLater] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** The owed items whose Owed by is being set. */
  const [assigning, setAssigning] = useState<OwedRow[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), notice.undo ? 15000 : 8000);
    return () => clearTimeout(timer);
  }, [notice]);

  const groups = useMemo(() => groupOwed(data.owed), [data.owed]);
  const named = groups.filter((group) => group.person).length;
  const oldest = data.owed.reduce<string | null>((min, row) => (!min || row.date < min ? row.date : min), null);
  const suggestions = data.unused
    .map((row) => ({ row, proposal: proposalFromSuggestion(row) }))
    .filter((item): item is { row: MoneyIn; proposal: RepaymentProposal } => !!item.proposal && !later.has(item.row.id));
  const picked = data.owed.filter((row) => selected.has(row.id));

  const reload = async () => {
    const next = await getOutstandingReimbursements();
    setData(next);
    setSelected((previous) => new Set(next.owed.filter((row) => previous.has(row.id)).map((row) => row.id)));
  };

  const work = async (task: () => Promise<Notice | null>, fallback: string) => {
    setBusy(true);
    try {
      const done = await task();
      await reload();
      setNotice(done);
    } catch (error) {
      setNotice({ text: errorText(error, fallback) });
    } finally {
      setBusy(false);
    }
  };

  const resolve = (ids: string[], resolved = true) =>
    void work(async () => {
      await resolveReimbursement(ids, resolved);
      if (!resolved) return { text: ids.length === 1 ? "Open again." : `${ids.length} open again.` };
      setSelected((previous) => new Set([...previous].filter((id) => !ids.includes(id))));
      return {
        text: ids.length === 1 ? "Marked resolved." : `Marked ${ids.length} resolved.`,
        undo: async () => {
          setNotice(null);
          resolve(ids, false);
        },
      };
    }, "Could not mark resolved");

  const select = (ids: string[], on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const showSuggestion = (id: string) => {
    setLater((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
    requestAnimationFrame(() => document.getElementById(`suggestion-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const reimbursedBy = (row: OwedRow) => setPicker({ id: row.id, title: entryTitle(row), mode: "reimbursements" });
  const outstandingOf = (rows: OwedRow[]) => formatCurrency(linksTotal(rows.map((row) => ({ amount: row.outstanding }))));

  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-5">
      <section className={`grid grid-cols-2 overflow-hidden ${card}`} aria-label="Summary">
        <Figure
          label={REIMBURSEMENTS.owed}
          value={formatCurrency(data.totals.owed)}
          detail={
            data.owed.length
              ? [itemCount(data.owed.length), named ? people(named) : "", oldest ? `oldest ${shortDay(oldest)}` : ""].filter(Boolean).join(" · ")
              : EMPTY.reimbursements
          }
        />
        <Figure
          label={REIMBURSEMENTS.unmatched}
          value={formatCurrency(data.totals.unused)}
          detail={data.unused.length ? payments(data.unused.length) : EMPTY.reimbursements}
          divided
        />
      </section>

      <div className="flex flex-col gap-5 xl:grid xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_460px]">
        {/* Owed to you: the main column. On narrow screens it sits between the suggestions and the money in. */}
        <section className="order-2 flex min-w-0 flex-col gap-3 xl:order-none" aria-labelledby="owed-heading">
          <Heading id="owed-heading" title={REIMBURSEMENTS.owed} figure={data.owed.length ? formatCurrency(data.totals.owed) : null} />
          {data.waiting?.count ? (
            // Owed items still in To review: left out of the lists and totals until reviewed.
            <Link href="/review" className={`-mt-2 self-start px-1 text-xs ${muted} hover:text-primary hover:underline`}>
              {amountInEntriesWaiting(formatCurrency(data.waiting.owed), data.waiting.count)}
            </Link>
          ) : null}
          {data.owed.length ? (
            <OwedGroups
              groups={groups}
              selected={selected}
              onSelect={select}
              onResolve={(ids) => resolve(ids)}
              onReimbursedBy={reimbursedBy}
              onAssign={setAssigning}
              onRename={setRenaming}
              onChanged={async (text) => {
                await reload();
                setNotice({ text });
              }}
            />
          ) : (
            <p className={`${card} p-4 text-sm ${muted}`}>{EMPTY.reimbursements}</p>
          )}

          {picked.length ? (
            <div className={`sticky bottom-4 z-10 flex flex-wrap items-center gap-2 p-3 ${card}`} role="toolbar" aria-label="Selected items">
              <p className="min-w-0 flex-1 text-sm text-dark dark:text-white">
                {picked.length} selected · <span className="figure">{outstandingOf(picked)}</span>
              </p>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAssigning(picked)}>
                {REIMBURSEMENTS.assign}
              </Button>
              {picked.length === 1 ? (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => reimbursedBy(picked[0])}>
                  {ENTRY_TYPE.reimbursedBy}
                </Button>
              ) : null}
              <Button size="sm" disabled={busy} onClick={() => resolve(picked.map((row) => row.id))}>
                Mark resolved
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setSelected(new Set())}>
                Clear selection
              </Button>
            </div>
          ) : null}

          {data.resolved.length ? (
            <details className={`${card} text-sm`}>
              <summary className="cursor-pointer px-4 py-3 text-dark dark:text-white">
                {REIMBURSEMENTS.resolved} ({data.resolved.length})
              </summary>
              <ul className="divide-y divide-stroke border-t border-stroke dark:divide-dark-3 dark:border-dark-3">
                {data.resolved.map((row) => (
                  <li key={row.id + (row.kind ?? "")} className="flex items-center gap-3 px-4 py-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-dark dark:text-white">{entryTitle(row)}</span>
                      <span className={`block text-xs ${muted}`}>
                        {shortDay(row.date)}
                        {row.kind === "rest" && row.restCategory
                          ? ` · the rest (${formatCurrency(row.outstanding ?? 0)}) is ${row.restCategory.name}`
                          : row.kind === "unused"
                            ? " · money in"
                            : ""}
                      </span>
                    </span>
                    <span className="figure shrink-0 text-dark dark:text-white">{formatCurrency(row.amount)}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() =>
                        row.kind === "rest"
                          ? void work(async () => {
                              await setReimbursementRemainder(row.id, null);
                              return { text: "The rest is unmatched money in again." };
                            }, "Could not undo")
                          : resolve([row.id], false)
                      }
                    >
                      Undo
                    </Button>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        {/* Beside it on wide screens; on narrow ones its two parts take their places above and below. */}
        <div className="contents xl:sticky xl:top-4 xl:flex xl:max-h-[calc(100vh-8rem)] xl:flex-col xl:gap-5 xl:overflow-y-auto">
          {suggestions.length ? (
            <section className="order-1 flex flex-col gap-3 xl:order-none" aria-labelledby="suggested-heading">
              <Heading id="suggested-heading" title={REIMBURSEMENTS.suggested} figure={String(suggestions.length)} />
              {suggestions.map(({ row, proposal }) => {
                const title = row.label || row.description;
                const names = suggestionPeople(proposal.links, data.owed);
                return (
                  <article key={row.id} id={`suggestion-${row.id}`} className={`scroll-mt-4 p-4 ${card}`}>
                    <MoneyInHeader
                      row={row}
                      figure={row.amountIn}
                      detail={row.amountIn - row.outstanding > EPSILON ? ` · ${formatCurrency(row.outstanding)} not yet matched` : ""}
                    />
                    <div className="mt-3">
                      <RepaymentProposalCard
                        bare
                        proposal={proposal}
                        title={title}
                        markReviewed={false}
                        summary={
                          <div className="flex flex-col gap-1">
                            <p className="flex flex-wrap items-center gap-2 text-sm text-dark dark:text-white">
                              <span className="font-medium">{settlesSummary(proposal.total ?? 0, proposal.links.length, formatCurrency)}</span>
                              <span className={`whitespace-nowrap rounded-full bg-gray-2 px-2 py-0.5 text-xs dark:bg-dark-3 ${muted}`}>
                                {MATCH_LABELS[proposal.match]}
                              </span>
                            </p>
                            {names.length ? <p className={`text-xs ${muted}`}>Owed by {names.join(", ")}</p> : null}
                          </div>
                        }
                        onLater={() => setLater((previous) => new Set(previous).add(row.id))}
                        onConfirmed={async (text) => {
                          await reload();
                          setNotice({ text });
                        }}
                        onError={(error) => setNotice({ text: errorText(error, "Could not save") })}
                      />
                    </div>
                  </article>
                );
              })}
            </section>
          ) : null}

          <section className="order-3 flex flex-col gap-3 xl:order-none" aria-labelledby="unmatched-heading">
            <Heading id="unmatched-heading" title={REIMBURSEMENTS.unmatched} figure={data.unused.length ? formatCurrency(data.totals.unused) : null} />
            {data.unused.length ? (
              <ul className={`divide-y divide-stroke dark:divide-dark-3 ${card}`}>
                {data.unused.map((row) => {
                  const title = row.label || row.description;
                  const suggested = !!row.suggestion?.links.length;
                  return (
                    <li key={row.id} className="flex flex-col gap-2 px-4 py-3">
                      <MoneyInHeader
                        row={row}
                        figure={row.outstanding}
                        detail={row.amountIn - row.outstanding > EPSILON ? ` · of ${formatCurrency(row.amountIn)}` : ""}
                        extra={
                          suggested ? (
                            <>
                              {" · "}
                              <button type="button" className="text-primary hover:underline" onClick={() => showSuggestion(row.id)}>
                                Suggested
                              </button>
                            </>
                          ) : null
                        }
                        menu={
                          <RowMenu
                            label={`Actions for ${title}`}
                            items={[{ label: row.links.length ? "Mark the rest resolved" : "Mark resolved", onSelect: () => resolve([row.id]) }]}
                          />
                        }
                      />
                      {row.links.length ? (
                        <p className={`pl-11 text-xs ${muted}`}>
                          Linked to {itemCount(row.links.length)} · {formatCurrency(linksTotal(row.links))}
                        </p>
                      ) : null}
                      {matching === row.id ? (
                        <RepaymentMatcher
                          transactionId={row.id}
                          onClose={() => setMatching(null)}
                          onDone={async (text) => {
                            setMatching(null);
                            await reload();
                            setNotice({ text });
                          }}
                        />
                      ) : (
                        <div className="flex flex-wrap gap-2 pl-11">
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setMatching(row.id)}>
                            Match…
                          </Button>
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setPicker({ id: row.id, title, mode: "expenses" })}>
                            Link expenses…
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className={`${card} p-4 text-sm ${muted}`}>{EMPTY.reimbursements}</p>
            )}
          </section>
        </div>
      </div>

      {notice ? (
        <div role="status" className={`fixed right-4 top-24 z-[70] flex max-w-sm items-start gap-3 p-3 text-sm text-dark dark:text-white ${card}`}>
          <p className="min-w-0 flex-1">{notice.text}</p>
          {notice.undo ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void notice.undo?.()}>
              Undo
            </Button>
          ) : null}
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)} className={`rounded p-1 hover:bg-gray-2 dark:hover:bg-dark-3 ${muted}`}>
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      {assigning ? (
        <AssignOwedBy
          ids={assigning.map((row) => row.id)}
          summary={
            assigning.length === 1
              ? `${entryTitle(assigning[0])} · ${outstandingOf(assigning)}`
              : `${itemCount(assigning.length)} · ${outstandingOf(assigning)}`
          }
          current={assigning.every((row) => row.owedBy && row.owedBy === assigning[0].owedBy) ? assigning[0].owedBy : null}
          onClose={() => setAssigning(null)}
          onDone={async (text) => {
            setAssigning(null);
            setSelected(new Set());
            await reload();
            setNotice({ text });
          }}
        />
      ) : null}

      {renaming ? (
        <RenamePerson
          person={renaming}
          onClose={() => setRenaming(null)}
          onDone={async (text) => {
            setRenaming(null);
            setSelected(new Set());
            await reload();
            setNotice({ text });
          }}
        />
      ) : null}

      {picker ? (
        <ReimbursementLinkPicker
          isOpen
          subject={{ transactionId: picker.id }}
          mode={picker.mode}
          subjectTitle={picker.title}
          onClose={() => setPicker(null)}
          onSaved={({ warnings }) => {
            setPicker(null);
            void work(async () => ({ text: ["Links saved.", ...warnings].join(" ") }), "Could not refresh");
          }}
        />
      ) : null}
    </div>
  );
}

function Figure({ label, value, detail, divided = false }: { label: string; value: string; detail: string; divided?: boolean }) {
  return (
    <div className={`min-w-0 p-4 sm:p-5 ${divided ? "border-l border-stroke dark:border-dark-3" : ""}`}>
      <p className={`label-caps ${muted}`}>{label}</p>
      <p className="figure mt-1 text-xl text-dark sm:text-figure dark:text-white">{value}</p>
      <p className={`mt-1 text-sm ${muted}`}>{detail}</p>
    </div>
  );
}

function Heading({ id, title, figure }: { id: string; title: string; figure: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-1">
      <h2 id={id} className="text-base font-semibold text-dark dark:text-white">
        {title}
      </h2>
      {figure ? <span className={`figure text-sm ${muted}`}>{figure}</span> : null}
    </div>
  );
}

/** A money in's line: icon, name, date and detail, the amount. */
function MoneyInHeader({ row, figure, detail, extra, menu }: { row: MoneyIn; figure: number; detail: string; extra?: ReactNode; menu?: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`flex size-8 shrink-0 items-center justify-center rounded-full bg-gray-2 dark:bg-dark-3 ${muted}`}>
        <ArrowDownLeft className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-dark dark:text-white" title={row.label || row.description}>
          {row.label || row.description}
        </p>
        <p className={`text-xs ${muted}`}>
          {shortDay(row.date)}
          {detail}
          {extra}
        </p>
      </div>
      <span className="figure shrink-0 text-base text-dark dark:text-white">{formatCurrency(figure)}</span>
      {menu}
    </div>
  );
}
