"use client";

import { ENTRY_TYPE, REVIEW, RULES, STATEMENT, entryCount } from "@/lib/glossary";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, GitBranch, Landmark, Search, SlidersHorizontal, X } from "lucide-react";
import { getAccounts } from "@/app/actions/accounts";
import {
  confirmReviewAccount,
  correctReviewEntries,
  getReviewQueue,
  mergeReviewAccount,
  setReviewEntriesStatus,
  undoReviewRule,
} from "@/app/actions/review";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CategorySelect } from "@/components/ui/CategorySelect";
import { Checkbox } from "@/components/ui/Checkbox";
import { DatePicker } from "@/components/ui/DatePicker";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { EntryTable, foreignAmountDetail, type EditableEntry } from "@/components/entries/EntryTable";
import { NewCategoryModal, withCategory } from "@/components/ui/NewCategoryModal";
import { howClassified, type AttentionItem, type DetailCell, type EntryDetailSlots } from "@/components/entries/EntryDetails";
import { EntryQuestionForm } from "@/components/entries/EntryQuestionForm";
import { classificationSummary, reviewAttention } from "@/lib/entryDetails";
import { EmptyText, Segmented, formatCurrency } from "@/components/analytics/parts";
import { autoCreatedFromDisplay, type Account } from "@/lib/accountTypes";
import {
  ENTRY_SOURCES,
  NEEDS_YOU_GROUP_REASONS,
  entrySourceLabel,
  isNeedsYouReason,
  needsYouReasons,
  reviewReasonCount,
  reviewReasonLabel,
  type EntrySource,
} from "@/lib/entrySource";
import {
  REVIEW_REASONS,
  ruleEffectText,
  ruleScopeText,
  suggestRuleMatch,
  type PublicRule,
  type ReviewEntry,
  type ReviewQueue,
  type ReviewQueueFilters,
  type ReviewReason,
} from "@/lib/reviewTypes";
import { PendingEdits } from "@/lib/pendingEdits";
import { cn } from "@/lib/utils";
import { RepaymentProposalCard } from "@/components/reimbursables/RepaymentProposalCard";
import { ReimbursableEditor } from "@/components/reimbursables/ReimbursableEditor";
import { Initial, PersonTag } from "@/components/reimbursables/OwedByField";
import { owedSummary } from "@/lib/reimbursables";
import { SplitButton, SplitOriginNote } from "@/components/transactions/SplitActions";
import { SPLIT, splitOriginOf } from "../../../shared/split";
import { clearTransactionsReimbursable, setTransactionsReimbursable } from "@/app/actions/reimbursables";

type Category = { id: string; name: string; color: string; icon?: string | null };

const PAGE = 50;
const fieldLabel = "text-xs font-semibold text-dark-5 dark:text-dark-6";

const toEntry = (row: ReviewEntry): EditableEntry => ({
  id: row.id,
  date: row.date,
  description: row.description,
  label: row.label,
  categoryId: row.category?.id ?? null,
  amountIn: row.amountIn,
  amountOut: row.amountOut,
  accountIdentifier: row.account,
  originalCurrency: row.originalCurrency,
  originalAmount: row.originalAmount,
  sgdAmountStatus: row.sgdAmountStatus,
  linkage: row.linkage ?? null,
  imageId: row.imageId,
  owedBy: row.reimbursable?.owedBy ?? null,
  attention: false,
});

/**
 * To review: what the assistant logged and Fortuna classified, waiting for a
 * look. The same queue twee works through (the shared review API). One list in
 * date order; the Needs you filter narrows it to the entries that need a
 * decision.
 */
export function ReviewClient({
  initialQueue,
  initialAccounts,
  categories: initialCategories,
}: {
  initialQueue: ReviewQueue;
  initialAccounts: Account[];
  categories: Category[];
}) {
  const router = useRouter();
  const [categories, setCategories] = useState(initialCategories);
  const addCategory = (category: Category) => setCategories((current) => withCategory(current, category));
  const [queue, setQueue] = useState(initialQueue);
  const [rows, setRows] = useState<ReviewEntry[]>(initialQueue.transactions);
  const [accounts, setAccounts] = useState(initialAccounts);
  const [filters, setFilters] = useState<ReviewQueueFilters>({ status: "to_review" });
  const [search, setSearch] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The entry whose Reimbursable editor is open.
  const [owingId, setOwingId] = useState<string | null>(null);
  const requestId = useRef(0);
  const [pendingEdits] = useState(() => new PendingEdits());

  const accountById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const autoCreated = accounts.filter((account) => account.autoCreated);

  const fail = (err: unknown, fallback: string) => setError(err instanceof Error ? err.message : fallback);

  /** Loads the list afresh, or its next page. */
  const load = async (next: ReviewQueueFilters, append = false) => {
    const request = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const result = await getReviewQueue({ ...next, limit: PAGE, offset: append ? rows.length : 0 });
      if (request !== requestId.current) return;
      setQueue(result);
      setRows((previous) => (append ? [...previous, ...result.transactions] : result.transactions));
      if (!append) setSelected(new Set());
    } catch (err) {
      if (request === requestId.current) fail(err, "Failed to load the queue");
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  };

  const changeFilters = (patch: Partial<ReviewQueueFilters>) => {
    const next = { ...filters, ...patch };
    setFilters(next);
    void load(next);
  };

  /** After a change: reload the queue and accounts, and the sidebar count. */
  const refresh = async () => {
    await load(filters);
    try {
      setAccounts(await getAccounts({ includeArchived: false }));
    } catch {}
    router.refresh();
  };

  const toggle = (id: string, on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const markReviewed = async (ids: string[]) => {
    setLoading(true);
    try {
      if (!(await pendingEdits.settle(ids))) {
        // The failed save has said why; say what that stopped.
        setError((reason) => `${reason ?? "A change wasn't saved"}${/[.!?]$/.test(reason ?? "") ? "" : "."} ${ids.length === 1 ? "The entry wasn't" : "The entries weren't"} marked reviewed.`);
        setLoading(false);
        return;
      }
      setError(null);
      await setReviewEntriesStatus(ids, "reviewed");
      setNotice(`${entryCount(ids.length)} ${REVIEW.markedReviewed.toLowerCase()}.`);
      await refresh();
    } catch (err) {
      fail(err, "Failed to mark reviewed");
      setLoading(false);
    }
  };

  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const entries = useMemo(() => rows.map(toEntry), [rows]);
  const selectedRows = rows.filter((row) => selected.has(row.id));
  const reasonFilter = filters.reasons ?? [];
  const needsYouOn = filters.group === "needs_you";

  const filtersActive = Boolean(
    search.trim() ||
      filters.account ||
      filters.entrySource ||
      filters.dateFrom ||
      filters.dateTo ||
      reasonFilter.length ||
      needsYouOn ||
      filters.status !== "to_review",
  );
  // The reasons that need a decision are the summary line; the routine ones
  // (the AI chose the category, no rule matched…) sit under More filters.
  const routineActive = reasonFilter.some((reason) => !isNeedsYouReason(reason));
  const moreActive = Boolean(filters.account || filters.entrySource || filters.dateFrom || filters.dateTo || routineActive);
  const countOf = (reason: string) => queue.reasons?.[reason as ReviewReason] ?? 0;
  const needsYouCount = queue.groups?.needs_you ?? 0;
  const summaryReasons = NEEDS_YOU_GROUP_REASONS.filter((reason) => countOf(reason) > 0 || reasonFilter.includes(reason));
  const routineChips = REVIEW_REASONS.filter((reason) => !isNeedsYouReason(reason) && (countOf(reason) > 0 || reasonFilter.includes(reason)));
  const toggleReason = (reason: ReviewReason) =>
    changeFilters({
      reasons: reasonFilter.includes(reason) ? reasonFilter.filter((item) => item !== reason) : [...reasonFilter, reason],
    });
  const reasonChip = (reason: ReviewReason) => {
    const active = reasonFilter.includes(reason);
    return (
      <button
        key={reason}
        type="button"
        aria-pressed={active}
        onClick={() => toggleReason(reason)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition",
          active
            ? "border-primary bg-primary text-white"
            : "border-stroke text-dark hover:border-primary dark:border-dark-3 dark:text-white",
        )}
      >
        {reviewReasonLabel(reason)}
        <span className={cn("tabular-nums text-xs", active ? "text-white/80" : "text-dark-5 dark:text-dark-6")}>{countOf(reason)}</span>
      </button>
    );
  };

  const onDone = async (message: string) => {
    setNotice(message);
    await refresh();
  };

  // Mark all reviewed covers the loaded entries waiting for review that the
  // search shows; with more to load (or hidden by the search), it says how many.
  const needle = search.trim().toLowerCase();
  const shownToReview = rows.filter(
    (row) => row.reviewStatus === "to_review" && (!needle || `${row.description} ${row.label ?? ""}`.toLowerCase().includes(needle)),
  );
  const coversAll = rows.length >= queue.total && shownToReview.length === rows.filter((row) => row.reviewStatus === "to_review").length;
  const showSummary = needsYouCount > 0 || needsYouOn || summaryReasons.length > 0;

  const newPress = () => pendingEdits.newPress();
  return (
    <div className="flex flex-col gap-5" onPointerDownCapture={newPress} onKeyDownCapture={newPress}>
      {error ? <div role="alert" className="rounded-lg bg-red/10 px-4 py-3 text-sm text-red">{error}</div> : null}
      {notice ? (
        <div className="flex items-center justify-between gap-3 rounded-lg bg-green/10 px-4 py-3 text-sm text-dark dark:text-white">
          <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-green" />{notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <X className="size-4" />
          </button>
        </div>
      ) : null}

      {autoCreated.length > 0 || queue.newRules?.length ? (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
          {autoCreated.length > 0 ? (
            <Card className="flex flex-col gap-1 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-dark dark:text-white">
                <Landmark className="size-4 text-primary" /> New accounts to confirm
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">{autoCreated.length}</span>
              </h3>
              <div className="divide-y divide-stroke dark:divide-stroke-dark">
                {autoCreated.map((account) => (
                  <AutoAccountRow
                    key={account.id}
                    account={account}
                    others={accounts.filter((other) => other.id !== account.id && !other.archived)}
                    onDone={onDone}
                    onError={(err) => fail(err, "Failed to update the account")}
                  />
                ))}
              </div>
            </Card>
          ) : null}
          {queue.newRules?.length ? (
            <Card className="flex flex-col gap-1 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-dark dark:text-white">
                <GitBranch className="size-4 text-primary" /> {RULES.newRules}
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">{queue.newRules.length}</span>
              </h3>
              <div className="divide-y divide-stroke dark:divide-stroke-dark">
                {queue.newRules.map((rule) => (
                  <NewRuleRow key={rule.id} rule={rule} onDone={onDone} onError={(err) => fail(err, "Failed to undo the rule")} />
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-dark-5 dark:text-dark-6" aria-hidden />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && search) {
                  event.preventDefault();
                  setSearch("");
                }
              }}
              placeholder="Search label or description"
              aria-label="Search label or description"
              className="h-11 w-full rounded-lg border border-stroke bg-white pl-9 pr-8 text-sm text-dark outline-none transition-colors placeholder:text-dark-5 focus:border-primary focus:ring-1 focus:ring-primary dark:border-dark-3 dark:bg-dark-2 dark:text-white dark:placeholder:text-dark-6"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-dark-5 hover:bg-gray-2 dark:text-dark-6 dark:hover:bg-dark-3"
              >
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          <Segmented
            options={[
              { value: "to_review", label: REVIEW.toReview },
              { value: "reviewed", label: REVIEW.reviewed },
              { value: "all", label: REVIEW.all },
            ]}
            value={(filters.status || "to_review") as "to_review" | "reviewed" | "all"}
            onChange={(status) => changeFilters({ status })}
          />
          <div className="flex flex-wrap items-center gap-3 sm:ml-auto">
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-primary"
            >
              <SlidersHorizontal className="size-4" /> More filters{moreActive ? " · on" : ""}
            </button>
            {filtersActive ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  changeFilters({
                    status: "to_review",
                    account: undefined,
                    entrySource: undefined,
                    dateFrom: undefined,
                    dateTo: undefined,
                    reasons: undefined,
                    group: undefined,
                  });
                }}
                className="inline-flex items-center gap-1 text-sm font-medium text-dark-5 hover:text-primary dark:text-dark-6"
              >
                <X className="size-4" /> Clear filters
              </button>
            ) : null}
            {shownToReview.length ? (
              <Button
                size="sm"
                variant="secondary"
                leftIcon={<Check className="size-4" />}
                disabled={loading}
                onClick={() => void markReviewed(shownToReview.map((row) => row.id))}
              >
                {coversAll ? REVIEW.markAllReviewed : `Mark ${shownToReview.length} reviewed`}
              </Button>
            ) : null}
          </div>
        </div>
        {showSummary ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
            <button
              type="button"
              aria-pressed={needsYouOn}
              onClick={() => changeFilters({ group: needsYouOn ? undefined : "needs_you" })}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium transition-colors",
                needsYouOn
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-stroke text-dark hover:border-primary dark:border-dark-3 dark:text-white",
              )}
            >
              {REVIEW.needsYou}
              <span className={cn("tabular-nums text-xs", needsYouOn ? "text-primary" : "text-dark-5 dark:text-dark-6")}>{needsYouCount}</span>
            </button>
            {summaryReasons.length ? (
              // Each reason carries the dot before it; the dot of a reason
              // that starts a line falls outside the box and is clipped.
              <div className="min-w-[16rem] flex-1 overflow-hidden">
                <div className="-ml-3 flex flex-wrap items-center gap-y-1">
                  {summaryReasons.map((reason) => {
                    const active = reasonFilter.includes(reason);
                    return (
                      <span key={reason} className="inline-flex items-center whitespace-nowrap">
                        <span aria-hidden className="w-3 text-center text-dark-5 dark:text-dark-6">·</span>
                        <button
                          type="button"
                          aria-pressed={active}
                          title={reviewReasonLabel(reason)}
                          onClick={() => toggleReason(reason)}
                          className={cn(
                            "rounded px-1 tabular-nums transition-colors",
                            active ? "bg-primary/10 font-medium text-primary" : "text-dark-5 hover:text-primary dark:text-dark-6 dark:hover:text-primary",
                          )}
                        >
                          {reviewReasonCount(reason, countOf(reason))}
                        </button>
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {moreOpen ? (
          <div className="flex flex-col gap-3 border-t border-stroke pt-3 dark:border-dark-3">
            {routineChips.length ? <div className="flex flex-wrap items-center gap-2">{routineChips.map(reasonChip)}</div> : null}
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-40">
                <Select
                  value={filters.entrySource?.[0] || ""}
                  options={[
                    { value: "", label: "Any source" },
                    ...ENTRY_SOURCES.map((source) => ({ value: source, label: entrySourceLabel(source) })),
                  ]}
                  onChange={(source) => changeFilters({ entrySource: source ? [source as EntrySource] : undefined })}
                  buttonClassName="w-full min-w-0"
                />
              </div>
              <div className="w-52">
                <Select
                  value={filters.account || ""}
                  options={[
                    { value: "", label: "All accounts" },
                    ...accounts.map((account) => ({ value: account.id, label: account.name, color: account.color })),
                  ]}
                  onChange={(account) => changeFilters({ account: account || undefined })}
                  buttonClassName="w-full min-w-0"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-40">
                  <DatePicker variant="field" value={filters.dateFrom || ""} onChange={(value) => changeFilters({ dateFrom: value || undefined })} />
                </div>
                <span className="text-sm text-dark-5 dark:text-dark-6">to</span>
                <div className="w-40">
                  <DatePicker variant="field" value={filters.dateTo || ""} onChange={(value) => changeFilters({ dateTo: value || undefined })} />
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </Card>

      <div className={cn("flex flex-col gap-3", loading && "opacity-60")}>
        {error && rows.length === 0 ? (
          <button type="button" className="self-start text-sm font-medium text-primary" onClick={() => void load(filters)}>Retry loading entries</button>
        ) : loading && rows.length === 0 ? (
          <EmptyText>Loading entries…</EmptyText>
        ) : rows.length === 0 ? (
          !filtersActive ? (
            <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-green/10 text-green">
                <CheckCircle2 className="size-7" />
              </span>
              <div>
                <h3 className="text-lg font-semibold text-dark dark:text-white">{REVIEW.allCaughtUp}</h3>
                <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">{REVIEW.nothingWaiting}.</p>
              </div>
            </Card>
          ) : (
            <Card><EmptyText>No entries match these filters.</EmptyText></Card>
          )
        ) : (
          <EntryTable
            key={rows.map((row) => row.id).join(",")}
            entries={entries}
            pendingEdits={pendingEdits}
            categories={categories}
            onCategoryCreated={addCategory}
            linkControls
            height="auto"
            search={search}
            onLinked={onDone}
            onError={(err) => fail(err, "Failed to save the change")}
            selection={{
              selected,
              onToggle: (id) => toggle(id, !selected.has(id)),
              onSelectAll: (ids) => setSelected((previous) => new Set([...previous, ...ids])),
              onDeselectAll: (ids) => setSelected((previous) => new Set([...previous].filter((id) => !ids.includes(id)))),
            }}
            defaultOpen={(entry) => Boolean(rowById.get(entry.id)?.reimbursementProposal)}
            renderActions={(entry) =>
              rowById.get(entry.id)?.reviewStatus === "to_review" ? (
                <Button size="sm" leftIcon={<Check className="size-4" />} disabled={loading} onClick={() => void markReviewed([entry.id])}>
                  {REVIEW.markReviewed}
                </Button>
              ) : null
            }
            renderBadges={(entry) => {
              const row = rowById.get(entry.id);
              return row ? <ReviewMeta row={row} account={row.accountId ? accountById.get(row.accountId) : undefined} /> : null;
            }}
            renderSlots={(entry) => {
              const row = rowById.get(entry.id);
              return row
                ? reviewSlots({
                    row,
                    disabled: loading,
                    owing: owingId === row.id,
                    onOwing: (open) => setOwingId(open ? row.id : null),
                    onMarkReviewed: () => void markReviewed([row.id]),
                    onLinked: onDone,
                    onError: (err) => fail(err, "Failed to save the change"),
                  })
                : null;
            }}
          />
        )}
        {rows.length > 0 && rows.length < queue.total ? (
          <button
            type="button"
            disabled={loading}
            onClick={() => void load(filters, true)}
            className="w-full rounded-lg border border-stroke bg-white py-2.5 text-sm font-medium text-primary hover:bg-gray-2 dark:border-stroke-dark dark:bg-gray-dark dark:hover:bg-dark-3"
          >
            Load more ({queue.total - rows.length} left)
          </button>
        ) : null}
      </div>

      {selectedRows.length > 0 ? (
        <BulkCorrection
          rows={selectedRows}
          categories={categories}
          onCategoryCreated={addCategory}
          accounts={accounts.filter((account) => !account.archived)}
          disabled={loading}
          onMarkReviewed={() => void markReviewed(selectedRows.map((row) => row.id))}
          onClear={() => setSelected(new Set())}
          onDone={onDone}
          onError={(err) => fail(err, "Failed to correct the entries")}
        />
      ) : null}
    </div>
  );
}

/**
 * A row's one meta line under its name: what needs a decision, as chips, then
 * quiet details (the card when the account is in question, a foreign charge,
 * who owes it). The routine reasons stay off the row.
 */
function ReviewMeta({ row, account }: { row: ReviewEntry; account?: Account }) {
  const reasons = row.reviewStatus === "to_review" ? needsYouReasons(row.reviewReasons) : [];
  const accountInQuestion = reasons.includes("new_account") || reasons.includes("unknown_account");
  const details = [
    // The row's stripe is the account's colour; name it only when there is none.
    account && !account.color ? account.name : null,
    accountInQuestion && row.card?.last4 ? `Card ·· ${row.card.last4}` : null,
    foreignAmountDetail(row),
    // Who owes it gets a chip of its own (below).
    row.reimbursable && !row.reimbursable.owedBy ? `Reimbursable ${formatCurrency(row.reimbursable.owed)}` : null,
    row.reimbursementResolvedAt ? "Resolved manually" : null,
  ].filter(Boolean);
  const chips = [...reasons.map(reviewReasonLabel), ...(row.reimbursementProposal ? ["Looks like a repayment"] : [])];
  const owedBy = row.reimbursable?.owedBy;
  if (!chips.length && !details.length && !owedBy) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-5 text-dark-5 dark:text-dark-6">
      {chips.map((chip) => (
        <span key={chip} className="rounded bg-primary/10 px-1.5 text-[11px] font-medium leading-[18px] text-primary">
          {chip}
        </span>
      ))}
      {owedBy && row.reimbursable ? <PersonTag name={owedBy} amount={formatCurrency(row.reimbursable.owed)} /> : null}
      {details.length ? <span className="tabular-nums">{details.join(" · ")}</span> : null}
    </span>
  );
}

/**
 * What an entry's open row adds (EntryDetails): the repayment to confirm, its
 * questions and what else needs a decision; its source, card, foreign amount
 * and time; Reimbursable… beside its type; how it was classified; and Mark
 * reviewed.
 */
function reviewSlots({
  row,
  disabled,
  owing,
  onOwing,
  onMarkReviewed,
  onLinked,
  onError,
}: {
  row: ReviewEntry;
  disabled: boolean;
  /** Its Reimbursable editor is open. */
  owing: boolean;
  onOwing: (open: boolean) => void;
  onMarkReviewed: () => void;
  onLinked: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}): EntryDetailSlots {
  const toReview = row.reviewStatus === "to_review";
  const canOwe = (row.amountOut ?? 0) > 0 && row.linkage?.type !== "internal";
  const attention: AttentionItem[] = [
    ...(row.reimbursementProposal
      ? [
          {
            key: "repayment",
            body: <RepaymentProposalCard bare proposal={row.reimbursementProposal} title={row.label || row.description} onConfirmed={onLinked} onError={onError} />,
          },
        ]
      : []),
    ...(row.questions ?? []).map((question) => ({
      key: question.id,
      body: <EntryQuestionForm transactionId={row.id} question={question} onAnswered={onLinked} onError={onError} />,
    })),
    ...(toReview ? reviewAttention(row.reviewReasons, row.questions) : []).map((item) => ({ key: item.reason, text: item.text })),
  ];
  const foreign = foreignAmountDetail(row);
  const splitOrigin = splitOriginOf(row);
  const details: DetailCell[] = [
    { key: "source", label: "Source", value: entrySourceLabel(row.entrySource), note: row.reconciled ? STATEMENT.reconciled : null },
    ...(foreign ? [{ key: "foreign", label: "Charged", value: foreign }] : []),
    ...(row.time ? [{ key: "time", label: "Time", value: row.time }] : []),
    ...(splitOrigin
      ? [{ key: "split", label: SPLIT.splitFrom, value: <SplitOriginNote partId={row.id} origin={splitOrigin} disabled={disabled} onDone={onLinked} onError={onError} /> }]
      : []),
  ];
  return {
    attention,
    details,
    accountNote: row.card?.last4 ? `Card ·· ${row.card.last4}` : null,
    typeActions: canOwe ? (
      <Button
        variant={owing ? "primary" : "secondary"}
        size="sm"
        aria-expanded={owing}
        disabled={disabled}
        leftIcon={row.reimbursable?.owedBy && !owing ? <Initial name={row.reimbursable.owedBy} /> : undefined}
        onClick={() => onOwing(!owing)}
      >
        {row.reimbursable ? owedSummary(row.reimbursable, formatCurrency) : ENTRY_TYPE.reimbursable}
      </Button>
    ) : null,
    typePanel:
      canOwe && owing ? (
        <div className="max-w-xl rounded-lg border border-stroke bg-white p-3 dark:border-dark-3 dark:bg-dark-2">
          <ReimbursableEditor
            current={row.reimbursable}
            amountOut={row.amountOut ?? undefined}
            onCancel={() => onOwing(false)}
            onSave={async (input) => {
              try {
                await setTransactionsReimbursable({ ids: [row.id], ...input });
                onOwing(false);
                await onLinked("Marked as owed to you.");
              } catch (err) {
                onError(err);
              }
            }}
            onClear={
              row.reimbursable
                ? async () => {
                    try {
                      await clearTransactionsReimbursable([row.id]);
                      onOwing(false);
                      await onLinked("No longer owed to you.");
                    } catch (err) {
                      onError(err);
                    }
                  }
                : undefined
            }
          />
        </div>
      ) : null,
    classification: howClassified({
      summary: classificationSummary({
        classification: row.classification,
        decision: row.decision,
        transactionType: row.transactionType,
        merchant: row.merchant,
        metadata: { userEdits: row.userEdits ?? null },
        category: row.category ? row.category.name : null,
      }),
      precedents: row.precedents,
      formatAmount: formatCurrency,
    }),
    // At phone width the card's own Mark reviewed does this. Split… reviews the parts.
    actions: (
      <>
        {toReview ? (
          <div className="hidden md:block">
            <Button size="sm" leftIcon={<Check className="size-4" />} disabled={disabled} onClick={onMarkReviewed}>
              Looks right, mark reviewed
            </Button>
          </div>
        ) : null}
        {splitOrigin ? null : <SplitButton transaction={row} markReviewed={toReview} disabled={disabled} onDone={onLinked} onError={onError} />}
      </>
    ),
  };
}

function BulkCorrection({
  rows,
  categories,
  onCategoryCreated,
  accounts,
  disabled,
  onMarkReviewed,
  onClear,
  onDone,
  onError,
}: {
  rows: ReviewEntry[];
  categories: Category[];
  onCategoryCreated: (category: Category) => void;
  accounts: Account[];
  disabled: boolean;
  onMarkReviewed: () => void;
  onClear: () => void;
  onDone: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [categoryId, setCategoryId] = useState("");
  const [newCategory, setNewCategory] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [label, setLabel] = useState("");
  const [makeRule, setMakeRule] = useState(false);
  const [matchValue, setMatchValue] = useState("");
  const [accountOnly, setAccountOnly] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reimbursable, setReimbursable] = useState(false);

  const descriptions = rows.map((row) => row.description);
  const suggestion = suggestRuleMatch(descriptions);
  const ruleMatch = matchValue || suggestion;
  const hasChange = Boolean(categoryId || accountId || label.trim());
  const ruleMissesRows =
    makeRule && ruleMatch.trim().length >= 2
      ? descriptions.filter((text) => !text.toLowerCase().includes(ruleMatch.trim().toLowerCase())).length
      : 0;
  const ruleReady = !makeRule || (ruleMatch.trim().length >= 2 && ruleMissesRows === 0 && Boolean(categoryId || label.trim()));

  const apply = async () => {
    setSaving(true);
    try {
      const result = await correctReviewEntries({
        ids: rows.map((row) => row.id),
        ...(categoryId ? { category: categoryId } : {}),
        ...(accountId ? { account: accountId } : {}),
        ...(label.trim() ? { label: label.trim() } : {}),
        markReviewed: true,
        ...(makeRule ? { createRule: { matchValue: ruleMatch.trim(), accountOnly } } : {}),
      });
      const count = result.transactions.length;
      await onDone(
        `${count === 1 ? "1 entry" : `${count} entries`} corrected and reviewed.${result.rule ? ` Rule “${result.rule.name}” saved.` : ""}`,
      );
      setCategoryId("");
      setAccountId("");
      setLabel("");
      setMakeRule(false);
      setMatchValue("");
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="sticky bottom-4 z-10 flex max-h-[80vh] flex-col gap-4 overflow-y-auto border border-primary/40 p-4 shadow-dropdown">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold text-dark dark:text-white">
          {rows.length === 1 ? "1 entry selected" : `${rows.length} entries selected`}
        </p>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" disabled={disabled || saving} onClick={onMarkReviewed}>
            {REVIEW.markReviewed}
          </Button>
          <Button variant="secondary" size="sm" disabled={disabled || saving} onClick={() => setReimbursable((open) => !open)}>
            Reimbursable…
          </Button>
          <button type="button" onClick={onClear} className="text-sm font-medium text-primary">
            Clear selection
          </button>
        </div>
      </div>
      {reimbursable ? (
        <div className="max-w-xl rounded-lg border border-stroke p-3 dark:border-dark-3">
          <ReimbursableEditor
            count={rows.length}
            amountOut={rows.length === 1 ? rows[0].amountOut ?? undefined : undefined}
            onCancel={() => setReimbursable(false)}
            onSave={async (input) => {
              const result = await setTransactionsReimbursable({ ids: rows.map((row) => row.id), ...input });
              setReimbursable(false);
              await onDone(
                `Marked reimbursable: ${formatCurrency(result.owed)} owed.${result.skipped.length ? ` ${result.skipped.length} skipped (money in or transfers).` : ""}`,
              );
            }}
          />
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Category</span>
          <CategorySelect
            value={categoryId}
            categories={categories}
            onChange={setCategoryId}
            onAddClick={() => setNewCategory(true)}
            emptyLabel="Keep as is"
            triggerProps={{ className: "py-2.5" }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Account</span>
          <Select
            value={accountId}
            options={[
              { value: "", label: "Keep as is" },
              ...accounts.map((account) => ({ value: account.id, label: account.name, color: account.color })),
            ]}
            onChange={setAccountId}
            buttonClassName="w-full min-w-0"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className={fieldLabel}>Label</span>
          <TextInput value={label} placeholder="Keep as is" onChange={(event) => setLabel(event.target.value)} />
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-lg border border-stroke p-3 dark:border-dark-3">
        <label className="flex items-center gap-2 text-sm text-dark dark:text-white">
          <Checkbox checked={makeRule} onChange={setMakeRule} aria-label="Make a rule from this correction" />
          Make a rule from this correction
        </label>
        {makeRule ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm text-dark-5 dark:text-dark-6">Descriptions containing</span>
              <div className="w-64">
                <TextInput value={ruleMatch} onChange={(event) => setMatchValue(event.target.value)} />
              </div>
              <label className="flex items-center gap-2 text-sm text-dark-5 dark:text-dark-6">
                <Checkbox checked={accountOnly} onChange={setAccountOnly} aria-label="Only for this account" />
                Only for this account
              </label>
            </div>
            {ruleMissesRows > 0 ? (
              <p className="text-xs text-red">
                {ruleMissesRows === 1 ? "1 selected description doesn't" : `${ruleMissesRows} selected descriptions don't`} contain it.
              </p>
            ) : !categoryId && !label.trim() ? (
              <p className="text-xs text-dark-5 dark:text-dark-6">A rule needs a category or label to set.</p>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="flex justify-end">
        <Button disabled={!hasChange || !ruleReady || saving || disabled} onClick={() => void apply()}>
          {saving ? "Saving…" : "Apply and mark reviewed"}
        </Button>
      </div>
      <NewCategoryModal
        isOpen={newCategory}
        onClose={() => setNewCategory(false)}
        onCreated={(category) => {
          onCategoryCreated(category);
          setCategoryId(category.id);
        }}
        onError={(message) => onError(new Error(message))}
      />
    </Card>
  );
}

function AutoAccountRow({
  account,
  others,
  onDone,
  onError,
}: {
  account: Account;
  others: Account[];
  onDone: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [name, setName] = useState(account.name);
  const [into, setInto] = useState("");
  const [saving, setSaving] = useState(false);

  const keep = async () => {
    setSaving(true);
    try {
      const trimmed = name.trim();
      await confirmReviewAccount(account.id, trimmed && trimmed !== account.name ? trimmed : undefined);
      await onDone(`Kept ${trimmed || account.name}.`);
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const merge = async () => {
    const target = others.find((other) => other.id === into);
    if (!target) return;
    const moving = account.transactionCount + (account.waitingCount ?? 0);
    if (!window.confirm(`Merge ${account.name} into ${target.name}? Its cards, identifiers and ${moving} transactions move to ${target.name}.`))
      return;
    setSaving(true);
    try {
      const result = await mergeReviewAccount(account.id, target.id);
      await onDone(`Merged into ${target.name}; ${result.transactionsMoved} transactions moved.`);
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 py-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: account.color }} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-dark dark:text-white">{account.name}</p>
          <p className="mt-0.5 truncate text-xs text-dark-5 dark:text-dark-6">
            {autoCreatedFromDisplay(account.autoCreatedFrom)} · {account.transactionCount === 1 ? "1 transaction" : `${account.transactionCount} transactions`}
            {account.waitingCount ? ` · ${account.waitingCount} ${REVIEW.waiting}` : ""}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-44">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} aria-label="Account name" />
        </div>
        <Button size="sm" disabled={saving} onClick={() => void keep()}>
          Keep
        </Button>
        {others.length > 0 ? (
          <>
            <div className="w-48">
              <Select
                value={into}
                options={[
                  { value: "", label: "Merge into…" },
                  ...others.map((other) => ({ value: other.id, label: other.name, color: other.color })),
                ]}
                onChange={setInto}
                buttonClassName="w-full min-w-0"
              />
            </div>
            <Button variant="secondary" size="sm" disabled={saving || !into} onClick={() => void merge()}>
              Merge
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** A rule the assistant made by itself since the last review, with Undo. */
function NewRuleRow({
  rule,
  onDone,
  onError,
}: {
  rule: PublicRule;
  onDone: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [saving, setSaving] = useState(false);
  const scope = ruleScopeText(rule);
  const examples = rule.exampleTransactionIds.length;

  const undo = async () => {
    setSaving(true);
    try {
      const result = await undoReviewRule(rule.id);
      await onDone(
        `Undid “${rule.name}”.${result.reopened ? ` ${result.reopened === 1 ? "1 entry is" : `${result.reopened} entries are`} back in the queue.` : ""}`,
      );
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-dark dark:text-white">{rule.name}</p>
        <p className="mt-0.5 text-xs text-dark-5 dark:text-dark-6">
          {rule.matchType === "always" ? "Every entry" : `Descriptions containing “${rule.matchValue}”`}
          {scope ? ` · ${scope}` : ""} → {ruleEffectText(rule)} · {examples === 1 ? "1 example" : `${examples} examples`}
        </p>
        {rule.reason ? <p className="mt-0.5 text-xs text-dark dark:text-white">{rule.reason}</p> : null}
      </div>
      <Button variant="secondary" size="sm" disabled={saving} onClick={() => void undo()}>
        Undo
      </Button>
    </div>
  );
}
