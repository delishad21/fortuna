"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, ChevronDown, GitBranch, HelpCircle, Landmark, SlidersHorizontal, X } from "lucide-react";
import { getAccounts } from "@/app/actions/accounts";
import {
  answerReviewQuestion,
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
import { TransactionAvatar } from "@/components/ui/CategoryIcon";
import { EntryTable, type EditableEntry } from "@/components/entries/EntryTable";
import { NewCategoryModal, withCategory } from "@/components/ui/NewCategoryModal";
import { EntrySourceBadge } from "@/components/transactions/EntrySourceBadge";
import { AssistantDecision } from "@/components/review/AssistantDecision";
import { EmptyText, Segmented, formatCurrency, formatDay } from "@/components/analytics/parts";
import { autoCreatedFromDisplay, type Account } from "@/lib/accountTypes";
import { ENTRY_SOURCES, classificationLabel, entrySourceLabel, reviewReasonLabel, type EntrySource } from "@/lib/entrySource";
import {
  REVIEW_REASONS,
  ruleEffectText,
  ruleScopeText,
  suggestRuleMatch,
  type EntryQuestion,
  type PublicRule,
  type ReviewEntry,
  type ReviewQueue,
  type ReviewQueueFilters,
  type ReviewReason,
} from "@/lib/reviewTypes";
import { cn } from "@/lib/utils";
import {
  SGD_ANSWER_SOURCES,
  formatOriginal,
  isAmountMissing,
  isEstimated,
  originalAmountText,
  parseSgdAmount,
  questionEstimate,
  type SgdAnswerSource,
} from "@/lib/foreignAmounts";
import { RepaymentProposalCard } from "@/components/reimbursables/RepaymentProposalCard";
import { ReimbursableEditor } from "@/components/reimbursables/ReimbursableEditor";
import { clearTransactionsReimbursable, setTransactionsReimbursable } from "@/app/actions/reimbursables";
import { describeShare } from "@/lib/reimbursables";

type Category = { id: string; name: string; color: string; icon?: string | null };

const PAGE = 50;
const fieldLabel = "text-xs font-semibold uppercase tracking-wide text-dark-5 dark:text-dark-6";

/**
 * To review: what the assistant logged and Fortuna classified, waiting for a
 * look. The same queue twee works through (the shared review API).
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const requestId = useRef(0);

  const accountById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const autoCreated = accounts.filter((account) => account.autoCreated);

  const fail = (err: unknown, fallback: string) => setError(err instanceof Error ? err.message : fallback);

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
    setError(null);
    setLoading(true);
    try {
      await setReviewEntriesStatus(ids, "reviewed");
      setNotice(`${ids.length === 1 ? "1 entry" : `${ids.length} entries`} marked reviewed.`);
      await refresh();
    } catch (err) {
      fail(err, "Failed to mark reviewed");
      setLoading(false);
    }
  };

  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const entries = useMemo<EditableEntry[]>(
    () =>
      rows.map((row) => ({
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
        attention: Boolean(row.questions?.length),
        details: {
          Source: entrySourceLabel(row.entrySource),
          ...(row.reviewReasons.length ? { Reasons: row.reviewReasons.map(reviewReasonLabel).join(", ") } : {}),
        },
      })),
    [rows],
  );
  const selectedRows = rows.filter((row) => selected.has(row.id));
  const reasonFilter = filters.reasons ?? [];

  const filtersActive = Boolean(filters.account || filters.entrySource || filters.dateFrom || filters.dateTo || reasonFilter.length || filters.status !== "to_review");
  const moreActive = Boolean(filters.account || filters.entrySource || filters.dateFrom || filters.dateTo);
  const title = filters.status === "reviewed" ? "reviewed" : filters.status === "all" ? "entries" : "waiting for review";
  const reasonChips = REVIEW_REASONS.filter((reason) => (queue.reasons?.[reason] ?? 0) > 0 || reasonFilter.includes(reason));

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
                    onDone={async (message) => {
                      setNotice(message);
                      await refresh();
                    }}
                    onError={(err) => fail(err, "Failed to update the account")}
                  />
                ))}
              </div>
            </Card>
          ) : null}
          {queue.newRules?.length ? (
            <Card className="flex flex-col gap-1 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-dark dark:text-white">
                <GitBranch className="size-4 text-primary" /> New rules from the assistant
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">{queue.newRules.length}</span>
              </h3>
              <div className="divide-y divide-stroke dark:divide-stroke-dark">
                {queue.newRules.map((rule) => (
                  <NewRuleRow
                    key={rule.id}
                    rule={rule}
                    onDone={async (message) => {
                      setNotice(message);
                      await refresh();
                    }}
                    onError={(err) => fail(err, "Failed to undo the rule")}
                  />
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-4xl font-bold tabular-nums text-dark dark:text-white">{queue.total}</p>
            <p className="mt-0.5 text-sm text-dark-5 dark:text-dark-6">{title}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              options={[
                { value: "to_review", label: "To review" },
                { value: "reviewed", label: "Reviewed" },
                { value: "all", label: "All" },
              ]}
              value={(filters.status || "to_review") as "to_review" | "reviewed" | "all"}
              onChange={(status) => changeFilters({ status })}
            />
            {filters.status !== "reviewed" && rows.some((row) => row.reviewStatus === "to_review" && !row.questions?.length) ? (
              <Button
                leftIcon={<Check className="size-4" />}
                disabled={loading}
                onClick={() => void markReviewed(rows.filter((row) => row.reviewStatus === "to_review" && !row.questions?.length).map((row) => row.id))}
              >
                Mark {rows.filter((row) => row.reviewStatus === "to_review" && !row.questions?.length).length === rows.length ? "all" : "the rest"} reviewed
              </Button>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {reasonChips.map((reason) => {
            const active = reasonFilter.includes(reason);
            return (
              <button
                key={reason}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  changeFilters({
                    reasons: active ? reasonFilter.filter((item) => item !== reason) : [...reasonFilter, reason],
                  })
                }
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition",
                  active
                    ? "border-primary bg-primary text-white"
                    : "border-stroke text-dark hover:border-primary dark:border-dark-3 dark:text-white",
                )}
              >
                {reviewReasonLabel(reason)}
                <span className={cn("tabular-nums text-xs", active ? "text-white/80" : "text-dark-5 dark:text-dark-6")}>{queue.reasons?.[reason] ?? 0}</span>
              </button>
            );
          })}
          <details className="group ml-auto">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-primary">
              <SlidersHorizontal className="size-4" /> More filters{moreActive ? " · on" : ""}
            </summary>
            <div className="mt-3 flex flex-wrap items-center gap-3">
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
          </details>
          {filtersActive ? (
            <button
              type="button"
              onClick={() => changeFilters({ status: "to_review", account: undefined, entrySource: undefined, dateFrom: undefined, dateTo: undefined, reasons: undefined })}
              className="inline-flex items-center gap-1 text-sm font-medium text-dark-5 hover:text-primary dark:text-dark-6"
            >
              <X className="size-4" /> Clear filters
            </button>
          ) : null}
        </div>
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
                <h3 className="text-lg font-semibold text-dark dark:text-white">All caught up</h3>
                <p className="mt-1 text-sm text-dark-5 dark:text-dark-6">Nothing waits for review.</p>
              </div>
            </Card>
          ) : (
            <Card><EmptyText>No entries match these filters.</EmptyText></Card>
          )
        ) : (
          <EntryTable
            key={rows.map((row) => row.id).join(",")}
            entries={entries}
            categories={categories}
            onCategoryCreated={addCategory}
            onError={(err) => fail(err, "Failed to save the change")}
            selection={{
              selected,
              onToggle: (id) => toggle(id, !selected.has(id)),
              onSelectAll: (ids) => setSelected((previous) => new Set([...previous, ...ids])),
              onDeselectAll: (ids) => setSelected((previous) => new Set([...previous].filter((id) => !ids.includes(id)))),
            }}
            defaultOpen={(entry) => Boolean(rowById.get(entry.id)?.questions?.length || rowById.get(entry.id)?.reimbursementProposal)}
            renderBadges={(entry) => {
              const row = rowById.get(entry.id);
              return row ? <ReviewBadges row={row} account={row.accountId ? accountById.get(row.accountId) : undefined} /> : null;
            }}
            renderDetails={(entry) => {
              const row = rowById.get(entry.id);
              return row ? (
                <ReviewDetails
                  row={row}
                  disabled={loading}
                  onMarkReviewed={() => void markReviewed([row.id])}
                  onLinked={async (message) => {
                    setNotice(message);
                    await refresh();
                  }}
                  onAnswered={refresh}
                  onError={(err) => fail(err, "Failed to save the change")}
                />
              ) : null;
            }}
          />
        )}
        {rows.length < queue.total ? (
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
          onDone={async (message) => {
            setNotice(message);
            await refresh();
          }}
          onError={(err) => fail(err, "Failed to correct the entries")}
        />
      ) : null}
    </div>
  );
}

/** What a row shows without opening: who the account is, who owes it, what it asks, why it is here. */
function ReviewBadges({ row, account }: { row: ReviewEntry; account?: Account }) {
  const decidedBy = row.classification?.decidedBy === "none" ? null : classificationLabel(row.classification);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-dark-5 dark:text-dark-6">
      {account ? (
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-full" style={{ backgroundColor: account.color }} />
          {account.name}
          {row.card?.last4 ? ` ·· ${row.card.last4}` : ""}
        </span>
      ) : null}
      <EntrySourceBadge entrySource={row.entrySource} reconciled={row.reconciled} />
      {row.reimbursable ? (
        <span className="rounded border border-primary/30 bg-primary/5 px-1.5 py-px text-[11px] text-primary">
          For {row.reimbursable.person || "someone"} · {describeShare(row.reimbursable.share)}
        </span>
      ) : null}
      {row.questions?.length ? (
        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">Needs your answer</span>
      ) : null}
      {row.reimbursementProposal ? (
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">Looks like a repayment</span>
      ) : null}
      {row.reviewReasons.map((reason) => (
        <span key={reason} className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {reviewReasonLabel(reason)}
        </span>
      ))}
      {decidedBy ? <span>Category: {decidedBy}</span> : null}
    </span>
  );
}

/** An entry's open row: its questions and repayment, who owes it, how it was decided, and the one action: Mark reviewed. */
function ReviewDetails({
  row,
  disabled,
  onMarkReviewed,
  onLinked,
  onAnswered,
  onError,
}: {
  row: ReviewEntry;
  disabled: boolean;
  onMarkReviewed: () => void;
  onLinked: (message: string) => Promise<void>;
  onAnswered: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [owing, setOwing] = useState(false);
  const hasDecision = Boolean(row.decision || row.classification || row.merchant || row.transactionType);
  const canOwe = (row.amountOut ?? 0) > 0;
  return (
    <div className="flex flex-col gap-3">
      {row.reimbursementProposal ? (
        <RepaymentProposalCard proposal={row.reimbursementProposal} onConfirmed={onLinked} onError={onError} />
      ) : null}
      {row.questions?.map((question) => (
        <QuestionPrompt key={question.id} transactionId={row.id} question={question} disabled={disabled} onAnswered={onAnswered} onError={onError} />
      ))}
      {canOwe ? (
        owing ? (
          <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
            <ReimbursableEditor
              current={row.reimbursable}
              amountOut={row.amountOut ?? undefined}
              onCancel={() => setOwing(false)}
              onSave={async (input) => {
                try {
                  await setTransactionsReimbursable({ ids: [row.id], ...input });
                  setOwing(false);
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
                        setOwing(false);
                        await onLinked("No longer owed to you.");
                      } catch (err) {
                        onError(err);
                      }
                    }
                  : undefined
              }
            />
          </div>
        ) : (
          <div>
            <Button variant="secondary" size="sm" onClick={() => setOwing(true)}>
              {row.reimbursable ? `Owed by ${row.reimbursable.person || "someone"}: change` : "Someone owes me for this"}
            </Button>
          </div>
        )
      ) : null}
      {hasDecision ? (
        <AssistantDecision
          classification={row.classification}
          decision={row.decision}
          transactionType={row.transactionType}
          merchant={row.merchant}
          precedents={row.precedents}
        />
      ) : null}
      {row.reviewStatus === "to_review" ? (
        <div>
          <Button size="sm" leftIcon={<Check className="size-4" />} disabled={disabled} onClick={onMarkReviewed}>
            {row.questions?.length ? "Mark reviewed without answering" : "Looks right, mark reviewed"}
          </Button>
        </div>
      ) : null}
    </div>
  );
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
            Mark reviewed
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
        <div className="rounded-lg border border-stroke p-3 dark:border-dark-3">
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
    if (!window.confirm(`Merge ${account.name} into ${target.name}? Its cards, identifiers and ${account.transactionCount} transactions move to ${target.name}.`))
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

/** One open question: a button per option, and a text field when a free answer is allowed. */
export function QuestionPrompt({
  transactionId,
  question,
  disabled,
  onAnswered,
  onError,
}: {
  transactionId: string;
  question: EntryQuestion;
  disabled: boolean;
  onAnswered: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [other, setOther] = useState("");
  const [saving, setSaving] = useState(false);

  if (question.field === "sgdAmount")
    return (
      <SgdAmountPrompt
        transactionId={transactionId}
        question={question}
        disabled={disabled}
        onAnswered={onAnswered}
        onError={onError}
      />
    );

  const answer = async (choice: { option: string } | { value: string }) => {
    setSaving(true);
    try {
      await answerReviewQuestion({ transactionId, questionId: question.id, ...choice });
      await onAnswered();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  const busy = disabled || saving;
  return (
    <div className="flex flex-col gap-2.5 rounded-lg bg-amber-500/10 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-dark dark:text-white">
        <HelpCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        {question.prompt}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {question.options.map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={busy}
            onClick={() => void answer({ option: option.id })}
            className="inline-flex items-center rounded-full border border-stroke bg-white px-3.5 py-1.5 text-sm font-medium text-dark transition hover:border-primary hover:text-primary disabled:opacity-60 dark:border-dark-3 dark:bg-dark-2 dark:text-white"
          >
            {option.label}
          </button>
        ))}
        {question.allowOther ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (other.trim()) void answer({ value: other.trim() });
            }}
          >
            <div className="w-44">
              <TextInput value={other} placeholder="Other" onChange={(event) => setOther(event.target.value)} aria-label="Other answer" />
            </div>
            <Button type="submit" variant="secondary" size="sm" disabled={busy || !other.trim()}>
              Answer
            </Button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

/**
 * "SGD amount?" on a foreign purchase: the amount field, prefilled with the
 * estimate, and who gave it (you, the bank's app, or a statement).
 */
function SgdAmountPrompt({
  transactionId,
  question,
  disabled,
  onAnswered,
  onError,
}: {
  transactionId: string;
  question: EntryQuestion;
  disabled: boolean;
  onAnswered: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const estimate = questionEstimate(question);
  const [value, setValue] = useState(estimate ? estimate.toFixed(2) : "");
  const [source, setSource] = useState<SgdAnswerSource>("user");
  const [saving, setSaving] = useState(false);
  const amount = parseSgdAmount(value);
  const context = question.context as { originalCurrency?: string; originalAmount?: number } | undefined;
  const original =
    context?.originalCurrency && context.originalAmount != null
      ? formatOriginal(context.originalCurrency, context.originalAmount)
      : null;

  const save = async () => {
    if (!amount) return;
    setSaving(true);
    try {
      await answerReviewQuestion({ transactionId, questionId: question.id, value: amount.toFixed(2), amountSource: source });
      await onAnswered();
    } catch (err) {
      onError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-2.5 rounded-lg bg-amber-500/10 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-dark dark:text-white">
        <HelpCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        {question.prompt}
        {original ? <span className="font-normal text-dark-5 dark:text-dark-6">{original} charged</span> : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-32">
          <TextInput
            value={value}
            size="sm"
            inputMode="decimal"
            placeholder="0.00"
            onChange={(event) => setValue(event.target.value)}
            aria-label="SGD amount"
          />
        </div>
        <div className="w-36">
          <Select
            value={source}
            size="sm"
            options={SGD_ANSWER_SOURCES}
            onChange={(value) => setSource(value as SgdAnswerSource)}
            buttonClassName="w-full min-w-0"
          />
        </div>
        <Button type="submit" variant="secondary" size="sm" disabled={disabled || saving || !amount}>
          Save
        </Button>
      </div>
      {estimate ? (
        <p className="text-xs text-dark-5 dark:text-dark-6">Prefilled with Fortuna&apos;s estimate from your own {context?.originalCurrency ?? ""} transactions.</p>
      ) : (
        <p className="text-xs text-dark-5 dark:text-dark-6">Nothing to estimate it from yet; it counts as nothing until it&apos;s filled in.</p>
      )}
    </form>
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
